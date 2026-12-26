/**
 * dsh-testpilot Web Client 全局样式表。
 */

export const STYLE_ID = 'testpilot-style'

export const CSS_TEXT = `
:root, body {
  /* 文本语义色（声明在 body 上以便继承 DSH 挂在 body / body[data-ds-dark-theme] 的 --dsw-alias-* 变量） */
  --tp-text-primary: var(--dsh-color-text, var(--dsw-alias-label-primary, #161616));
  --tp-text-secondary: var(--dsh-color-text-secondary, var(--dsw-alias-label-secondary, #70696b));
  --tp-text-tertiary: var(--dsw-alias-label-tertiary, #91888b);
  --tp-text-inverse: var(--dsw-alias-label-primary-foreground, #ffffff);
  --tp-link: #3451b2;

  /* 填充与背景层级 */
  --tp-fill-primary: #3b5bdb;
  --tp-fill-primary-hover: #3451b2;
  /* DSH 的主色按钮填充上白字对比度仅 3.12:1；带文字的主操作单独使用经 WCAG AA 验证的深橙填充。 */
  --tp-action-fill: #3451b2;
  --tp-action-fill-hover: #2a4193;
  --tp-fill-hover: var(--dsw-alias-interactive-bg-hover, rgba(6, 6, 6, 0.06));
  --tp-fill-active: var(--dsw-specific-sidebar-nav-item-active, #ebeef2);
  --tp-fill-subtle: #edf2ff;
  --tp-bg-base: var(--dsw-alias-bg-base, #ffffff);
  --tp-bg-layer-1: var(--dsw-alias-bg-layer-1, #f6f8fb);
  --tp-bg-layer-2: var(--dsw-alias-bg-layer-2, #ffffff);
  --tp-bg-layer-3: var(--dsw-alias-bg-layer-3, #ffffff);
  --tp-toast-bg: var(--dsw-alias-toast-bg, #353638);
  --tp-toast-text: var(--dsw-alias-toast-label, #ffffff);
  --tp-scrim: rgba(15, 17, 21, 0.30);

  /* 边框刻度 */
  --tp-border-1: var(--dsw-alias-border-l1, #e6eaf0);
  --tp-border-2: var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2, #d8dee8));
  --tp-border-3: var(--dsw-alias-border-l3, #c4ccd9);

  /* 状态色（文字 / 填充 / 边框分层，基于 color-mix 自适应亮暗主题） */
  --tp-success-text: var(--dsw-alias-state-success-primary, #047857);
  --tp-success-fill: color-mix(in srgb, var(--tp-success-text) 10%, var(--tp-bg-base));
  --tp-success-border: color-mix(in srgb, var(--tp-success-text) 28%, transparent);
  --tp-warning-text: var(--dsw-alias-state-warning-primary, #b45309);
  --tp-warning-fill: color-mix(in srgb, var(--tp-warning-text) 10%, var(--tp-bg-base));
  --tp-warning-border: color-mix(in srgb, var(--tp-warning-text) 28%, transparent);
  --tp-danger-text: var(--dsw-alias-state-error-primary, #dc2626);
  --tp-danger-fill: color-mix(in srgb, var(--tp-danger-text) 10%, var(--tp-bg-base));
  --tp-danger-border: color-mix(in srgb, var(--tp-danger-text) 28%, transparent);
  --tp-info-text: var(--dsw-alias-state-info-primary, #1d4ed8);
  --tp-info-fill: color-mix(in srgb, var(--tp-info-text) 10%, var(--tp-bg-base));
  --tp-info-border: color-mix(in srgb, var(--tp-info-text) 28%, transparent);
  --tp-purple-text: #7c3aed;
  --tp-purple-fill: color-mix(in srgb, var(--tp-purple-text) 10%, var(--tp-bg-base));
  --tp-purple-border: color-mix(in srgb, var(--tp-purple-text) 28%, transparent);

  /* 设备外壳与焦点环 */
  --tp-device-frame: #1c1d20;
  --tp-device-screen: #111214;
  --tp-focus-ring: 0 0 0 3px color-mix(in srgb, var(--tp-fill-primary) 18%, transparent);

  /* 字号阶（6 档，最小 12px） */
  --tp-fs-sm: 12px;
  --tp-fs-base: 13px;
  --tp-fs-md: 14px;
  --tp-fs-sub: 16px;
  --tp-fs-lg: 20px;
  --tp-fs-xl: 28px;

  /* 圆角（4 档） */
  --tp-radius-sm: 6px;
  --tp-radius-md: 8px;
  --tp-radius-lg: 12px;
  --tp-radius-pill: 999px;

  /* 阴影（3 档） */
  --tp-shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.05), 0 1px 3px rgba(15, 23, 42, 0.03);
  --tp-shadow-md: 0 8px 24px rgba(15, 23, 42, 0.08), 0 2px 6px rgba(15, 23, 42, 0.04);
  --tp-shadow-lg: 0 22px 56px rgba(15, 23, 42, 0.16), 0 8px 20px rgba(15, 23, 42, 0.06);

  /* 间距（4px 基数） */
  --tp-space-1: 4px;
  --tp-space-2: 8px;
  --tp-space-3: 12px;
  --tp-space-4: 16px;
  --tp-space-6: 24px;
  --tp-space-8: 32px;
}
body[data-ds-dark-theme] {
  /* 暗色模式下主按钮/开关圆点保持高对比白色前景，避免继承 DSH 浅色容器用的深色 foreground */
  --tp-text-inverse: #ffffff;
  --tp-link: #8ba3ff;
  --tp-fill-primary: #748ffc;
  --tp-fill-primary-hover: #91a7ff;
  --tp-action-fill: #3b5bdb;
  --tp-action-fill-hover: #4c6ef5;
  --tp-fill-subtle: color-mix(in srgb, #748ffc 18%, var(--tp-bg-layer-2));
  --tp-scrim: rgba(0, 0, 0, 0.62);
  --tp-focus-ring: 0 0 0 3px color-mix(in srgb, var(--tp-fill-primary) 32%, transparent);

  /* 暗底高可读语义状态色（DSH 暗色未定义 warning/info 时给出亮阶回退） */
  --tp-success-text: var(--dsw-alias-state-success-primary, #4ade80);
  --tp-success-fill: color-mix(in srgb, var(--tp-success-text) 16%, var(--tp-bg-layer-2));
  --tp-success-border: color-mix(in srgb, var(--tp-success-text) 36%, transparent);
  --tp-warning-text: var(--dsw-alias-state-warning-primary, #fbbf24);
  --tp-warning-fill: color-mix(in srgb, var(--tp-warning-text) 16%, var(--tp-bg-layer-2));
  --tp-warning-border: color-mix(in srgb, var(--tp-warning-text) 36%, transparent);
  --tp-danger-text: var(--dsw-alias-state-error-primary, #f87171);
  --tp-danger-fill: color-mix(in srgb, var(--tp-danger-text) 16%, var(--tp-bg-layer-2));
  --tp-danger-border: color-mix(in srgb, var(--tp-danger-text) 36%, transparent);
  --tp-info-text: var(--dsw-alias-state-info-primary, #60a5fa);
  --tp-info-fill: color-mix(in srgb, var(--tp-info-text) 16%, var(--tp-bg-layer-2));
  --tp-info-border: color-mix(in srgb, var(--tp-info-text) 36%, transparent);
  --tp-purple-text: #c084fc;
  --tp-purple-fill: color-mix(in srgb, var(--tp-purple-text) 16%, var(--tp-bg-layer-2));
  --tp-purple-border: color-mix(in srgb, var(--tp-purple-text) 36%, transparent);

  /* 暗色层级阴影加深，保证浮层/下拉/抽屉边界清晰 */
  --tp-shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.24);
  --tp-shadow-md: 0 8px 24px rgba(0, 0, 0, 0.46);
  --tp-shadow-lg: 0 20px 60px rgba(0, 0, 0, 0.64);
}
body[data-ds-dark-theme] .tp-tabs, body[data-ds-dark-theme] .tp-seg { background: color-mix(in srgb, var(--tp-bg-base) 75%, var(--tp-bg-layer-1)); border: .5px solid var(--tp-border-1); }
body[data-ds-dark-theme] .tp-tab-active, body[data-ds-dark-theme] .tp-seg-item-active { background: var(--tp-bg-layer-3); color: var(--tp-text-primary); box-shadow: var(--tp-shadow-sm); }
body[data-ds-dark-theme] .tp-table tbody tr:hover td { background: color-mix(in srgb, var(--tp-text-primary) 5%, transparent); }
body[data-ds-dark-theme] .tp-table-frame-actions .tp-table tbody tr:hover td:last-child, body[data-ds-dark-theme] .tp-content .tp-table tbody tr:hover td[data-tp-actions="1"] { background: color-mix(in srgb, var(--tp-text-primary) 5%, var(--tp-bg-layer-2)); }
body[data-ds-dark-theme] .tp-filter-bar-count { background: color-mix(in srgb, var(--tp-fill-primary) 18%, transparent); color: var(--tp-link); }
.tp-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.tp-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.tp-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }

.tp-card h3 { margin: 0 0 6px; font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-secondary); }
.tp-num { line-height: 1.15; font-size: var(--tp-fs-xl); font-weight: 700; color: var(--tp-text-primary); white-space: nowrap; font-variant-numeric: tabular-nums; letter-spacing: -0.025em; margin-top: 2px; }
.tp-dash-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.tp-progress-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.tp-progress-row { display: flex; flex-direction: column; gap: 6px; }
.tp-progress-label { display: flex; justify-content: space-between; gap: 12px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-progress { overflow: hidden; height: 6px; border-radius: var(--tp-radius-pill); background: color-mix(in srgb, var(--tp-text-primary) 8%, transparent); }
.tp-progress-fill { height: 100%; border-radius: var(--tp-radius-pill); background: var(--tp-fill-primary); }
.tp-trend-chart { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px 4px; }
.tp-sev-list { display: flex; flex-direction: column; gap: 12px; padding: 14px 18px; }
.tp-sev-row { display: flex; align-items: center; gap: 14px; }
.tp-sev-name { width: 48px; white-space: nowrap; flex: 0 0 auto; font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-text-primary); }
.tp-sev-bar { flex: 1; overflow: hidden; height: 8px; border-radius: var(--tp-radius-pill); background: color-mix(in srgb, var(--tp-text-primary) 7%, transparent); }
.tp-sev-bar > div { height: 100%; border-radius: var(--tp-radius-pill); transition: width .2s ease; }
.tp-sev-num { min-width: 72px; padding-left: 4px; flex: 0 0 auto; text-align: right; font-variant-numeric: tabular-nums; font-size: var(--tp-fs-sm); font-weight: 500; color: var(--tp-text-secondary); white-space: nowrap; }
.tp-doc-editor { display: flex; flex-direction: column; gap: 10px; }
pre.tp-doc-editor { display: block; margin: 0; max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; font-family: inherit; font-size: var(--tp-fs-base); line-height: 1.65; color: var(--tp-text-primary); }
pre.tp-mono.tp-doc-editor { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); }
.tp-doc-editor textarea { min-height: 340px; font-family: inherit; }

.tp-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 16px; border-bottom: .5px solid var(--tp-border-1); flex-wrap: wrap; row-gap: 8px; border-top-left-radius: inherit; border-top-right-radius: inherit; }
.tp-panel-head h3 { margin: 0; font-size: var(--tp-fs-md); font-weight: 600; color: var(--tp-text-primary); white-space: nowrap; }
.tp-table { width: 100%; border-collapse: collapse; font-size: var(--tp-fs-base); }
.tp-table th { text-align: center; white-space: nowrap; height: 40px; padding: 0 14px; font-size: var(--tp-fs-sm); font-weight: 650; color: var(--tp-text-primary); background: color-mix(in srgb, var(--tp-fill-primary) 3%, var(--tp-bg-layer-1)); border-bottom: 1px solid var(--tp-border-2); }
.tp-table td { padding: 10px 16px; color: var(--tp-text-primary); border-bottom: .5px solid var(--tp-border-1); vertical-align: middle; line-height: 1.55; }
.tp-table tr:last-child td { border-bottom: 0; }
.tp-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
/* DSH 的全局表格 code 规则优先级更高，明确守住 TestPilot 最小 12px 的字号基线。 */
.tp-content code.tp-mono { font-size: var(--tp-fs-sm) !important; }

.tp-badge-draft { border-color: var(--tp-warning-border); background: color-mix(in srgb, var(--tp-warning-text) 14%, transparent); color: color-mix(in srgb, var(--tp-warning-text) 72%, var(--tp-text-primary)); }
.tp-badge-confirmed { border-color: var(--tp-success-border); background: color-mix(in srgb, var(--tp-success-text) 14%, transparent); color: color-mix(in srgb, var(--tp-success-text) 66%, var(--tp-text-primary)); }
.tp-badge-deprecated { border-color: var(--tp-border-2); background: color-mix(in srgb, var(--tp-text-primary) 7%, transparent); color: var(--tp-text-secondary); }
.tp-btn { appearance: none; height: 34px; padding: 0 13px; box-sizing: border-box; border: .5px solid var(--tp-border-3); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-3); color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-base); font-weight: 500; line-height: 1; white-space: nowrap; cursor: pointer; box-shadow: var(--tp-shadow-sm); display: inline-flex; align-items: center; justify-content: center; gap: 6px; transition: background .13s ease, border-color .13s ease, color .13s ease, box-shadow .13s ease, transform .08s ease; }
.tp-btn:hover:not(:disabled) { background: var(--tp-fill-hover); border-color: var(--tp-border-3); box-shadow: var(--tp-shadow-sm); }
.tp-btn:active:not(:disabled) { background: var(--tp-fill-active); transform: translateY(0.5px); }
.tp-btn-primary { background: var(--tp-action-fill); color: var(--tp-text-inverse); border-color: transparent; box-shadow: var(--tp-shadow-sm); }
.tp-btn-primary:hover:not(:disabled) { background: var(--tp-action-fill-hover); box-shadow: var(--tp-shadow-sm); }
.tp-btn-primary:active:not(:disabled) { background: var(--tp-action-fill-hover); transform: translateY(0.5px); }
.tp-btn:disabled { opacity: 1; cursor: not-allowed; color: var(--tp-text-secondary); background: var(--tp-bg-layer-1); border-color: var(--tp-border-2); box-shadow: none; }
.tp-btn-primary:disabled { opacity: 1; background: var(--tp-bg-layer-1); color: var(--tp-text-secondary); box-shadow: none; }
.tp-form { display: flex; flex-direction: column; gap: 10px; background: var(--tp-bg-layer-1); border-top: .5px solid var(--tp-border-2); padding: 16px 18px; border-radius: var(--tp-radius-lg); }
.tp-field { display: flex; flex-direction: column; gap: 6px; }
.tp-field label { font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-primary); }


.tp-row { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
.tp-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 16px; text-align: center; color: var(--tp-text-tertiary); font-size: var(--tp-fs-base); }
.tp-error { border: .5px solid color-mix(in srgb, var(--tp-danger-text) 35%, transparent); background: color-mix(in srgb, var(--tp-danger-text) 7%, transparent); color: var(--tp-danger-text); padding: 8px 12px; border-radius: var(--tp-radius-lg); font-size: var(--tp-fs-base); }
.tp-hint { color: var(--tp-text-secondary); font-size: var(--tp-fs-base); line-height: 1.65; overflow-wrap: anywhere; word-break: break-word; }


.tp-subnav { display: flex; flex-direction: column; overflow: auto; flex: 0 0 208px; width: 208px; border-right: .5px solid var(--tp-border-2); background: var(--tp-bg-base); gap: 4px !important; padding: 12px 10px 16px !important; }
.tp-subnav-group { display: flex; flex-direction: column; gap: 1px !important; margin-bottom: 6px !important; }
.tp-subnav-title { width: 100%; border: 0; background: transparent; border-radius: var(--tp-radius-md); display: flex; align-items: center; justify-content: space-between; gap: 6px; cursor: pointer; font: inherit; text-align: left; transition: background .12s ease; font-size: var(--tp-fs-sm); font-weight: 600; letter-spacing: 0.02em; color: var(--tp-text-tertiary); padding: 5px 8px; }
.tp-subnav-eyebrow { font-weight: 700; font-size: var(--tp-fs-sm); letter-spacing: .14em; color: var(--tp-text-tertiary); }
.tp-subnav-item { appearance: none; border: 0; background: transparent; text-align: left; line-height: 1.2; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; height: 31px; border-radius: var(--tp-radius-md); display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: var(--tp-fs-base); font-weight: 400; color: var(--tp-text-secondary); padding: 0 10px 0 16px; transition: background .12s ease, color .12s ease, box-shadow .12s ease; }
.tp-subnav-item:hover { background: color-mix(in srgb, var(--tp-text-primary) 5%, transparent); color: var(--tp-text-primary); }
.tp-subnav-item-active { background: color-mix(in srgb, var(--tp-fill-primary) 9%, var(--tp-bg-base)); font-weight: 500; color: var(--tp-text-primary); box-shadow: inset 2.5px 0 0 var(--tp-fill-primary); }

.tp-content-head { display: flex; justify-content: space-between; gap: 16px; margin: 0 0 14px; align-items: flex-start; }


.tp-placeholder { text-align: center; border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); padding: 48px 20px; color: var(--tp-text-tertiary); font-size: var(--tp-fs-base); }
.tp-filter-bar { display: flex; align-items: center; padding: 12px 16px; background: var(--tp-bg-layer-1); border-bottom: .5px solid var(--tp-border-1); gap: 8px; flex-wrap: wrap; }
.tp-defect-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 12px 16px; border-bottom: .5px solid var(--tp-border-1); }
.tp-defect-toolbar > .tp-filter-bar { flex: 1 1 560px; min-width: 0; padding: 0; border-bottom: 0; background: transparent; }
.tp-defect-toolbar .tp-seg-item { padding: 0 8px; }
.tp-defect-toolbar .tp-filter-bar .tp-select { flex: 0 0 auto; width: 112px; min-width: 112px; }
.tp-defect-toolbar-actions { display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-left: auto; }


.tp-filter-search { flex: 1 1 220px; min-width: 160px; }
.tp-filter-bar .tp-select { max-width: 180px; }
.tp-table-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; row-gap: 6px; }

.tp-badge-failed { border-color: var(--tp-danger-border); background: color-mix(in srgb, var(--tp-danger-text) 12%, transparent); color: var(--tp-danger-text); }
.tp-drawer-mask { inset: 0; z-index: 1200; display: flex; justify-content: flex-end; background: var(--tp-scrim); position: fixed !important; top: 0 !important; right: 0 !important; bottom: 0 !important; left: 0 !important; height: 100vh !important; width: 100vw !important; align-items: stretch !important; backdrop-filter: blur(2px); }
.tp-drawer-mask-dismissible { cursor: pointer; }
.tp-drawer { box-sizing: border-box; width: clamp(420px, var(--tp-content-w, 480px), 560px); max-width: 100vw; display: flex; flex-direction: column; background: var(--tp-bg-layer-2); border-left: .5px solid var(--tp-border-2); box-shadow: var(--tp-shadow-lg); height: 100% !important; max-height: 100vh !important; overflow: hidden !important; border-radius: 0 !important; cursor: default; animation: tpDrawerIn .18s cubic-bezier(.16,1,.3,1); }
.tp-drawer-wide { width: clamp(560px, var(--tp-content-w, 680px), 760px); }
.tp-drawer-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 22px; border-bottom: .5px solid var(--tp-border-1); flex: 0 0 auto; }
.tp-drawer-title { margin: 0; font-size: var(--tp-fs-md); font-weight: 600; line-height: 22px; color: var(--tp-text-primary); }
.tp-drawer-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.tp-drawer-body { overflow: auto; display: flex; flex-direction: column; gap: 14px; flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 18px 22px 28px; }
.tp-drawer-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 14px 22px; border-top: .5px solid var(--tp-border-1); background: var(--tp-bg-layer-2); }
.tp-form-2col { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 12px 16px; align-items: start; }
.tp-form-2col-full { grid-column: 1 / -1; }
.tp-drawer-section { display: flex; flex-direction: column; gap: 8px; background: var(--tp-bg-base); border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); padding: 14px 16px; }
.tp-drawer-section h4 { margin: 0; font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-secondary); }
.tp-kv { display: grid; grid-template-columns: 88px minmax(0,1fr); gap: 6px 10px; margin: 0; font-size: var(--tp-fs-sm); align-items: start; }
.tp-kv dt { color: var(--tp-text-secondary); }
.tp-kv dd { margin: 0; word-break: break-word; }
.tp-content .tp-kv code { display: inline-block; justify-self: start; width: fit-content; max-width: 100%; padding: 2px 6px; border-radius: var(--tp-radius-sm); background: var(--tp-fill-hover); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tp-code { margin: 0; padding: 8px 10px; border: 1px solid var(--tp-border-1); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); line-height: 1.5; color: var(--tp-text-secondary); overflow: auto; max-height: 220px; white-space: pre-wrap; word-break: break-all; }
.tp-break { word-break: break-word; }
.tp-pass { color: var(--tp-success-text); font-weight: 600; }
.tp-fail { color: var(--tp-danger-text); font-weight: 600; }
.tp-drawer .tp-table { font-size: var(--tp-fs-sm); }
.tp-drawer .tp-table th, .tp-drawer .tp-table td { padding: 6px 8px; }
.tp-drawer .tp-empty { padding: 14px 8px; }
.tp-exec-box { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: var(--tp-radius-lg); border: .5px solid transparent; transition: background .18s ease, border-color .18s ease, box-shadow .18s ease; }
.tp-exec-running { background: color-mix(in srgb, var(--tp-fill-primary) 6%, transparent); border-color: color-mix(in srgb, var(--tp-fill-primary) 24%, transparent); }
.tp-exec-passed { background: color-mix(in srgb, var(--tp-success-text) 5%, transparent); border-color: color-mix(in srgb, var(--tp-success-text) 22%, transparent); }
.tp-exec-failed { background: color-mix(in srgb, var(--tp-danger-text) 5%, transparent); border-color: color-mix(in srgb, var(--tp-danger-text) 22%, transparent); }
.tp-exec-flash { animation: tp-flash 2s ease-out; }
.tp-analysis-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tp-analysis-panel { border: 1px solid color-mix(in srgb, var(--tp-fill-primary) 24%, var(--tp-border-2)); border-radius: var(--tp-radius-lg); background: color-mix(in srgb, var(--tp-fill-primary) 4%, var(--tp-bg-layer-2)); padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
.tp-analysis-title { font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-fill-primary); }
.tp-analysis-cause { display: flex; align-items: center; gap: 6px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-cause { padding: 1px 8px; border-radius: var(--tp-radius-pill); background: var(--tp-border-1); color: var(--tp-text-secondary); font-weight: 600; }
.tp-cause-case { background: color-mix(in srgb, var(--tp-warning-text) 14%, transparent); color: color-mix(in srgb, var(--tp-warning-text) 82%, var(--tp-text-primary)); }
.tp-cause-env { background: color-mix(in srgb, var(--tp-info-text) 14%, transparent); color: color-mix(in srgb, var(--tp-info-text) 82%, var(--tp-text-primary)); }
.tp-cause-product { background: color-mix(in srgb, var(--tp-danger-text) 14%, transparent); color: color-mix(in srgb, var(--tp-danger-text) 82%, var(--tp-text-primary)); }
.tp-analysis-summary { margin: 0; font-size: var(--tp-fs-sm); line-height: 1.7; color: var(--tp-text-primary); }
.tp-analysis-block { display: flex; flex-direction: column; gap: 4px; }
.tp-analysis-block h5 { margin: 0; font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-text-secondary); }
.tp-analysis-text { margin: 0; font-size: var(--tp-fs-sm); line-height: 1.7; color: var(--tp-text-secondary); white-space: pre-wrap; word-break: break-word; }
.tp-analysis-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: var(--tp-fs-sm); line-height: 1.6; color: var(--tp-text-secondary); }
.tp-analysis-muted { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); line-height: 1.7; padding: 12px 16px 16px; }
.tp-analysis-foot { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); border-top: 1px dashed var(--tp-border-2); padding-top: 8px; }
.tp-defect-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-defect-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-danger-text); }

.tp-defect-status-open { background: color-mix(in srgb, var(--tp-warning-text) 14%, transparent); color: color-mix(in srgb, var(--tp-warning-text) 84%, var(--tp-text-primary)); border-color: color-mix(in srgb, var(--tp-warning-text) 30%, transparent); }
.tp-defect-status-in_progress { background: color-mix(in srgb, var(--tp-fill-primary) 12%, transparent); color: var(--tp-fill-primary); border-color: color-mix(in srgb, var(--tp-fill-primary) 28%, transparent); }
.tp-defect-status-resolved { background: color-mix(in srgb, var(--tp-success-text) 13%, transparent); color: color-mix(in srgb, var(--tp-success-text) 84%, var(--tp-text-primary)); border-color: color-mix(in srgb, var(--tp-success-text) 28%, transparent); }
.tp-defect-status-closed { background: color-mix(in srgb, var(--tp-text-secondary) 11%, transparent); color: var(--tp-text-secondary); border-color: var(--tp-border-2); }
.tp-defect-title { margin: 0; font-size: var(--tp-fs-sm); line-height: 1.6; color: var(--tp-text-primary); }
.tp-defect-fields { display: grid; grid-template-columns: max-content minmax(0,1fr); gap: 5px 10px; margin: 0; font-size: var(--tp-fs-sm); align-items: start; }
.tp-defect-fields dt { color: var(--tp-text-secondary); white-space: nowrap; }
.tp-defect-fields dd { margin: 0; word-break: break-word; }
.tp-defect-steps { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; font-size: var(--tp-fs-sm); line-height: 1.6; color: var(--tp-text-secondary); }
.tp-defect-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-defect-meta { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-defect-row-badge { appearance: none; margin-left: 6px; padding: 1px 7px; border: 1px solid color-mix(in srgb, var(--tp-danger-text) 30%, transparent); border-radius: var(--tp-radius-pill); background: color-mix(in srgb, var(--tp-danger-text) 12%, transparent); color: color-mix(in srgb, var(--tp-danger-text) 84%, var(--tp-text-primary)); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); line-height: 1.6; cursor: pointer; }
.tp-defect-row-badge:hover { background: color-mix(in srgb, var(--tp-danger-text) 20%, transparent); }

.tp-sev-blocker { background: color-mix(in srgb, var(--tp-danger-text) 14%, transparent); color: color-mix(in srgb, var(--tp-danger-text) 86%, var(--tp-text-primary)); border-color: color-mix(in srgb, var(--tp-danger-text) 30%, transparent); }
.tp-sev-critical { background: color-mix(in srgb, var(--tp-warning-text) 14%, transparent); color: color-mix(in srgb, var(--tp-warning-text) 86%, var(--tp-text-primary)); border-color: color-mix(in srgb, var(--tp-warning-text) 30%, transparent); }
.tp-sev-normal { background: color-mix(in srgb, var(--tp-info-text) 12%, transparent); color: color-mix(in srgb, var(--tp-info-text) 86%, var(--tp-text-primary)); border-color: color-mix(in srgb, var(--tp-info-text) 28%, transparent); }
.tp-sev-minor { background: color-mix(in srgb, var(--tp-text-secondary) 11%, transparent); color: var(--tp-text-secondary); border-color: var(--tp-border-2); }
.tp-btn-sm { height: 28px; padding: 0 10px; font-size: var(--tp-fs-sm); line-height: 18px; border-radius: var(--tp-radius-md); }
.tp-chart-grid { display: grid; grid-template-columns: minmax(0,1.45fr) minmax(260px,1fr); gap: 12px; }
.tp-chart-body { padding: 14px 16px 12px; display: flex; flex-direction: column; gap: 10px; }
.tp-legend { display: flex; align-items: center; gap: 16px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-legend-item { display: inline-flex; align-items: center; gap: 5px; }
.tp-legend-dot { width: 8px; height: 8px; border-radius: var(--tp-radius-sm); display: inline-block; }
.tp-legend-dot-pass { background: var(--tp-success-text); }
.tp-legend-dot-fail { background: var(--tp-danger-text); }
.tp-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 12px; border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); }
.tp-toolbar-info { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tp-toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-gap-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-check-list { display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow: auto; border: 1px solid var(--tp-border-1); border-radius: var(--tp-radius-md); padding: 10px 12px; }
.tp-check-item { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); display: flex; align-items: center; gap: 6px; }

.tp-pill-green { background: color-mix(in srgb, var(--tp-success-text) 13%, transparent); color: color-mix(in srgb, var(--tp-success-text) 84%, var(--tp-text-primary)); border-color: color-mix(in srgb, var(--tp-success-text) 28%, transparent); }
.tp-pill-amber { background: color-mix(in srgb, var(--tp-warning-text) 14%, transparent); color: color-mix(in srgb, var(--tp-warning-text) 84%, var(--tp-text-primary)); border-color: color-mix(in srgb, var(--tp-warning-text) 30%, transparent); }
.tp-pill-red { background: color-mix(in srgb, var(--tp-danger-text) 13%, transparent); color: color-mix(in srgb, var(--tp-danger-text) 84%, var(--tp-text-primary)); border-color: color-mix(in srgb, var(--tp-danger-text) 28%, transparent); }
.tp-pill-gray { background: color-mix(in srgb, var(--tp-text-secondary) 11%, transparent); color: var(--tp-text-secondary); border-color: var(--tp-border-2); }
.tp-success { padding: 8px 12px; font-size: var(--tp-fs-sm); background: color-mix(in srgb, var(--tp-success-text) 10%, transparent); color: color-mix(in srgb, var(--tp-success-text) 70%, var(--tp-text-primary)); border: .5px solid color-mix(in srgb, var(--tp-success-text) 32%, transparent); border-radius: var(--tp-radius-lg); }
.tp-legend-dot-idle { background: var(--tp-border-2); }
.tp-bars { display: flex; align-items: stretch; gap: 8px; padding: 4px 2px 0; }
.tp-bar-col { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.tp-bar-total { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); line-height: 1; height: 12px; }
.tp-bar-track { height: 130px; width: 100%; max-width: 44px; display: flex; align-items: flex-end; border-radius: var(--tp-radius-sm); background: color-mix(in srgb, var(--tp-text-primary) 3.5%, transparent); padding: 2px; box-sizing: border-box; }
.tp-bar-stack { width: 100%; display: flex; flex-direction: column-reverse; min-height: 2px; border-radius: var(--tp-radius-sm); overflow: hidden; }
.tp-bar-pass { background: var(--tp-success-text); }
.tp-bar-fail { background: var(--tp-danger-text); }
.tp-bar-label { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); white-space: nowrap; }
.tp-donut-body { display: flex; align-items: center; gap: 18px; padding: 18px 16px; flex-wrap: wrap; }
.tp-donut-legend { display: flex; flex-direction: column; gap: 8px; font-size: var(--tp-fs-sm); }
.tp-drawer-flow { width: clamp(520px, var(--tp-content-w, 600px), 700px); }
.tp-flow { display: flex; flex-direction: column; }
.tp-flow-item { display: flex; gap: 10px; }
.tp-flow-rail { flex: 0 0 28px; display: flex; flex-direction: column; align-items: center; }
.tp-flow-node { flex: 0 0 auto; width: 26px; height: 26px; border-radius: var(--tp-radius-pill); display: flex; align-items: center; justify-content: center; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); font-weight: 600; background: var(--tp-fill-subtle); color: var(--tp-fill-primary); border: 1px solid var(--tp-border-3); }
.tp-flow-node-pass { background: var(--tp-success-fill); color: var(--tp-success-text); border-color: var(--tp-success-border); }
.tp-flow-node-fail { background: var(--tp-danger-fill); color: var(--tp-danger-text); border-color: var(--tp-danger-border); }
.tp-flow-connector { width: 1px; flex: 1 1 auto; min-height: 10px; background: var(--tp-border-2); display: flex; justify-content: center; align-items: center; height: 18px; color: var(--tp-text-tertiary); font-size: var(--tp-fs-sm); user-select: none; }
.tp-flow-body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; padding-bottom: 12px; }
.tp-flow-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-flow-title { font-size: var(--tp-fs-sm); font-weight: 600; }
.tp-flow-meta { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-flow-toggle { appearance: none; border: 0; background: transparent; padding: 0; font-size: var(--tp-fs-sm); color: var(--tp-fill-primary); cursor: pointer; }
.tp-flow-detail { display: flex; flex-direction: column; gap: 8px; padding: 8px 10px; border: 1px dashed var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); }
.tp-flow-actions { display: flex; gap: 4px; margin-left: auto; }
.tp-flow-actions .tp-btn { padding: 2px 8px; }
.tp-step-editor { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--tp-border-1); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); }
.tp-step-editor-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-step-grid { display: grid; grid-template-columns: minmax(0,1.3fr) minmax(0,1fr); gap: 8px; }
.tp-run-summary { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.tp-run-total { font-size: var(--tp-fs-lg); font-weight: 600; }
.tp-workbench-top { flex: 0 0 auto; display: flex; border-bottom: .5px solid var(--tp-border-2); min-height: 52px; align-items: center !important; -webkit-app-region: drag; padding: 9px 20px; gap: 12px; background: color-mix(in srgb, var(--tp-bg-base) 92%, var(--tp-bg-layer-1)); backdrop-filter: blur(12px); }
.tp-topnav { display: flex; min-width: 0; align-items: center; background: color-mix(in srgb, var(--tp-text-primary) 4.5%, transparent); flex-wrap: nowrap !important; overflow-x: auto; scrollbar-width: none; max-width: 100%; gap: 3px; padding: 3px; border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-1); }
.tp-topnav-item { appearance: none; background: transparent; cursor: pointer; border: 0; font-weight: 500; line-height: 20px; color: var(--tp-text-secondary); white-space: nowrap; flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 11px !important; border-radius: var(--tp-radius-md); font-size: var(--tp-fs-base) !important; transition: background .12s ease, color .12s ease, box-shadow .12s ease; }
.tp-topnav-item:hover { color: var(--tp-text-primary); background: color-mix(in srgb, var(--tp-text-primary) 5%, transparent); }
.tp-topnav-item-active { color: var(--tp-text-primary); background: var(--tp-bg-layer-3); font-weight: 600; box-shadow: var(--tp-shadow-sm); }
.tp-switch { appearance: none; position: relative; flex: 0 0 auto; width: 36px; height: 20px; padding: 2px; border: 0; border-radius: var(--tp-radius-pill); background: var(--tp-border-3); cursor: pointer; transition: background .12s ease; }
.tp-switch-on { border-color: var(--tp-fill-primary); background: var(--tp-fill-primary); }
.tp-switch:disabled { opacity: .4; cursor: not-allowed; }
.tp-switch-thumb { box-shadow: var(--tp-shadow-sm); position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: var(--tp-radius-pill); background: var(--tp-text-inverse); transition: left .12s ease; }
.tp-switch-on .tp-switch-thumb { left: 18px; }
.tp-api-name { font-size: var(--tp-fs-base); font-weight: 500; }
.tp-api-meta { display: flex; align-items: center; gap: 8px; margin-top: 3px; flex-wrap: wrap; row-gap: 2px; justify-content: flex-start; }
.tp-link { appearance: none; border: 0; background: transparent; padding: 2px 0; cursor: pointer; color: var(--tp-link); font-size: var(--tp-fs-base); border-radius: var(--tp-radius-sm); }
.tp-link:hover { text-decoration: underline; }
.tp-link:disabled { color: var(--tp-text-secondary); cursor: not-allowed; text-decoration: none; }
.tp-method { display: inline-block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); font-weight: 700; letter-spacing: .04em; padding: 1px 6px; border-radius: var(--tp-radius-sm); border: 1px solid transparent; }
.tp-method-get { background: color-mix(in srgb, var(--tp-success-text) 13%, transparent); color: color-mix(in srgb, var(--tp-success-text) 86%, var(--tp-text-primary)); border: 1px solid color-mix(in srgb, var(--tp-success-text) 30%, transparent); }
.tp-method-post { background: color-mix(in srgb, var(--tp-info-text) 13%, transparent); color: color-mix(in srgb, var(--tp-info-text) 86%, var(--tp-text-primary)); border: 1px solid color-mix(in srgb, var(--tp-info-text) 30%, transparent); }
.tp-method-put { background: color-mix(in srgb, var(--tp-warning-text) 13%, transparent); color: color-mix(in srgb, var(--tp-warning-text) 86%, var(--tp-text-primary)); border: 1px solid color-mix(in srgb, var(--tp-warning-text) 30%, transparent); }
.tp-method-patch { background: color-mix(in srgb, var(--tp-purple-text) 13%, transparent); color: color-mix(in srgb, var(--tp-purple-text) 86%, var(--tp-text-primary)); border: 1px solid color-mix(in srgb, var(--tp-purple-text) 30%, transparent); }
.tp-method-delete { background: color-mix(in srgb, var(--tp-danger-text) 13%, transparent); color: color-mix(in srgb, var(--tp-danger-text) 86%, var(--tp-text-primary)); border: 1px solid color-mix(in srgb, var(--tp-danger-text) 30%, transparent); }
.tp-method-other { background: color-mix(in srgb, var(--tp-text-secondary) 11%, transparent); color: var(--tp-text-secondary); border: 1px solid var(--tp-border-2); }
.tp-inline-debug { margin: 0; padding: 12px 14px; border: 1px dashed var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); display: flex; flex-direction: column; gap: 10px; }
.tp-deps-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.tp-deps-kpi-warn { border-color: var(--tp-warning-border); background: var(--tp-warning-fill); }
.tp-deps-kpi-warn .tp-num { color: var(--tp-warning-text); }
.tp-deps-kpi-warn h3 { color: var(--tp-text-primary); }
.tp-deps-loading { color: var(--tp-text-tertiary); font-size: var(--tp-fs-sm); }
.tp-deps-error-body { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 16px; }
.tp-deps-toolbar { border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); }
.tp-deps-layout { display: grid; grid-template-columns: 270px minmax(0,1fr); gap: 12px; align-items: start; }
.tp-deps-catalog { position: sticky; top: 0; overflow: hidden; }
.tp-deps-catalog-filter { padding: 10px 12px; border-bottom: 1px solid var(--tp-border-1); background: var(--tp-bg-layer-1); }
.tp-deps-catalog-select { width: 100%; }
.tp-deps-catalog-list { display: flex; flex-direction: column; max-height: 600px; overflow: auto; }
.tp-deps-catalog-item { appearance: none; border: 0; border-bottom: 1px solid var(--tp-border-1); background: var(--tp-bg-base); text-align: left; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; cursor: pointer; font: inherit; color: inherit; }
.tp-deps-catalog-item:last-child { border-bottom: 0; }
.tp-deps-catalog-item:hover { background: var(--tp-bg-layer-1); }
.tp-deps-catalog-item-active { background: var(--tp-fill-subtle); }
.tp-deps-catalog-line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.tp-deps-catalog-path { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); color: var(--tp-text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-deps-catalog-name { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-deps-catalog-meta { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-deps-catalog-muted { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-deps-main { min-width: 0; }
.tp-deps-tabs { display: flex; align-items: center; border-bottom: .5px solid var(--tp-border-1); background: transparent; gap: 4px; padding: 6px 12px; flex-wrap: nowrap; }
.tp-deps-graph { position: relative; height: 520px; overflow: hidden; background-color: var(--tp-bg-layer-1); background-image: radial-gradient(var(--tp-border-2) 1px, transparent 1px); background-size: 18px 18px; cursor: grab; user-select: none; touch-action: none; }
.tp-deps-graph-dragging { cursor: grabbing; }
.tp-deps-graph-svg { display: block; width: 100%; height: 100%; }
.tp-deps-node { cursor: pointer; }
.tp-deps-node-active .tp-deps-node-card { stroke: var(--tp-fill-primary); stroke-width: 2; }
.tp-deps-node:focus { outline: none; }
.tp-deps-node:focus-visible .tp-deps-node-card { stroke: var(--tp-fill-primary); stroke-width: 2; stroke-dasharray: 4 3; }
.tp-deps-graph-toolbar { position: absolute; top: 10px; left: 12px; display: flex; gap: 4px; z-index: 1; }
.tp-deps-graph-toolbar .tp-btn { padding: 3px 8px; height: 26px; font-size: var(--tp-fs-sm); background: color-mix(in srgb, var(--tp-bg-layer-2) 92%, transparent); backdrop-filter: blur(6px); }
.tp-deps-legend { position: absolute; left: 12px; bottom: 10px; z-index: 1; display: flex; align-items: center; gap: 10px; padding: 4px 10px; border-radius: var(--tp-radius-md); background: color-mix(in srgb, var(--tp-bg-layer-2) 92%, transparent); backdrop-filter: blur(6px); border: .5px solid var(--tp-border-2); }
.tp-deps-legend-item { display: flex; align-items: center; gap: 4px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-deps-legend-dot { display: inline-flex; align-items: center; justify-content: center; min-width: 34px; height: 15px; padding: 0 4px; border-radius: var(--tp-radius-sm); font-size: var(--tp-fs-sm); font-weight: 700; }
.tp-deps-graph-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 0 24px; color: var(--tp-text-tertiary); font-size: var(--tp-fs-sm); pointer-events: none; }
.tp-deps-graph-count { position: absolute; right: 12px; bottom: 10px; padding: 3px 9px; border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: color-mix(in srgb, var(--tp-bg-layer-2) 92%, transparent); backdrop-filter: blur(6px); color: var(--tp-text-secondary); font-size: var(--tp-fs-sm); pointer-events: none; }
.tp-deps-flow { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; }
.tp-deps-flow-group { border: 1px solid var(--tp-border-1); border-radius: var(--tp-radius-md); overflow: hidden; }
.tp-deps-flow-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 9px 12px; background: var(--tp-bg-layer-1); border-bottom: 1px solid var(--tp-border-1); }
.tp-deps-flow-name { min-width: 0; font-size: var(--tp-fs-sm); font-weight: 600; overflow-wrap: anywhere; }
.tp-deps-flow-count { margin-left: auto; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-deps-flow-rows { display: flex; flex-direction: column; }
.tp-deps-flow-row { display: grid; grid-template-columns: minmax(110px,1fr) 20px minmax(0,1.6fr) auto minmax(90px,1fr); align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--tp-border-1); font-size: var(--tp-fs-sm); }
.tp-deps-flow-row:last-child { border-bottom: 0; }
.tp-deps-flow-row .tp-mono { overflow-wrap: anywhere; }
.tp-deps-flow-target { display: flex; align-items: center; gap: 6px; min-width: 0; }
.tp-deps-flow-target .tp-mono { overflow-wrap: anywhere; }
.tp-deps-arrow { text-align: center; color: var(--tp-text-tertiary); }
.tp-deps-param-in { display: inline-block; padding: 1px 6px; border-radius: var(--tp-radius-sm); border: 1px solid var(--tp-border-2); background: var(--tp-fill-subtle); color: var(--tp-text-secondary); font-size: var(--tp-fs-sm); font-weight: 600; }
.tp-deps-param-in-path { background: var(--tp-fill-subtle); border-color: var(--tp-border-3); color: var(--tp-fill-primary); }
.tp-deps-param-in-query { background: var(--tp-success-fill); border-color: var(--tp-success-border); color: var(--tp-success-text); }
.tp-deps-param-in-header { background: var(--tp-warning-fill); border-color: var(--tp-warning-border); color: var(--tp-warning-text); }
.tp-deps-param-in-body { background: var(--tp-purple-fill); border-color: var(--tp-purple-border); color: var(--tp-purple-text); }
.tp-deps-node-ref { display: flex; align-items: center; gap: 6px; min-width: 0; }
.tp-deps-node-ref .tp-mono { white-space: nowrap; }
.tp-deps-basis { max-width: 280px; color: var(--tp-text-secondary); overflow-wrap: anywhere; }
.tp-deps-table-wrap { overflow-x: auto; }
.tp-deps-table-wrap .tp-table { min-width: 860px; font-size: var(--tp-fs-sm); }
.tp-deps-table-wrap .tp-table th, .tp-deps-table-wrap .tp-table td { padding: 7px 8px; white-space: nowrap; }
.tp-deps-table-wrap .tp-badge { white-space: nowrap; }
.tp-deps-table-wrap .tp-table td.tp-deps-basis { min-width: 170px; white-space: normal; overflow-wrap: anywhere; }
.tp-web-list { display: flex; flex-direction: column; }
.tp-web-row { display: flex; flex-direction: column; gap: 8px; padding: 13px 16px; border-bottom: 1px solid var(--tp-border-1); }
.tp-web-row:last-child { border-bottom: 0; }
.tp-web-row-top { display: flex; align-items: flex-start; gap: 16px; }
.tp-web-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.tp-web-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-web-name { font-size: var(--tp-fs-base); font-weight: 600; }
.tp-web-desc { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); line-height: 1.6; overflow-wrap: anywhere; }
.tp-web-meta { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-web-editor { width: 100%; min-height: 380px; box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); line-height: 1.6; padding: 10px 12px; border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); color: var(--tp-text-primary); resize: vertical; }
.tp-web-editor:focus { outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-shadow-sm); }
.tp-web-editor-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.tp-check { display: flex; align-items: center; gap: 6px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-check input { margin: 0; }
.tp-evidence-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
.tp-evidence-item { border: 1px solid var(--tp-border-1); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); overflow: hidden; display: flex; flex-direction: column; }
.tp-evidence-img { display: block; width: 100%; height: auto; background: var(--tp-bg-base); }
.tp-evidence-caption { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); border-top: 1px solid var(--tp-border-1); }
.tp-badge-queued { border-color: var(--tp-border-2); background: color-mix(in srgb, var(--tp-text-primary) 7%, transparent); color: var(--tp-text-secondary); }
.tp-badge-running { border-color: var(--tp-info-border); background: color-mix(in srgb, var(--tp-fill-primary) 14%, transparent); color: color-mix(in srgb, var(--tp-fill-primary) 78%, var(--tp-text-primary)); }
.tp-badge-canceled { border-color: var(--tp-border-2); background: color-mix(in srgb, var(--tp-text-primary) 7%, transparent); color: var(--tp-text-tertiary); }
.tp-btn-danger { background: var(--tp-bg-layer-3); color: var(--tp-danger-text); border-color: color-mix(in srgb, var(--tp-danger-text) 38%, transparent); box-shadow: var(--tp-shadow-sm); }
.tp-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--tp-danger-text) 8%, transparent); border-color: color-mix(in srgb, var(--tp-danger-text) 52%, transparent); box-shadow: var(--tp-shadow-sm); }
.tp-table-actions .tp-btn-danger { color: var(--tp-danger-text); }
.tp-run-live { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; }
.tp-run-live-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 10px; border: 1px solid var(--tp-border-1); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); }
.tp-run-live-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-run-live-name { flex: 1 1 auto; min-width: 120px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-run-live-time { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-run-live-notice { margin: 0 16px 12px; font-size: var(--tp-fs-sm); color: var(--tp-text-primary); background: var(--tp-info-fill); border: .5px solid var(--tp-info-border); border-radius: var(--tp-radius-md); padding: 9px 12px; line-height: 1.55; }
.tp-run-poll-note { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }

.tp-nowrap { white-space: nowrap; }
.tp-clamp-2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.tp-clamp-3 { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.tp-exp-card { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); transition: border-color .15s ease; }
.tp-exp-card:hover { border-color: var(--tp-border-3); }
.tp-exp-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.tp-exp-card-title { min-width: 0; flex: 1 1 180px; word-break: break-word; font-size: var(--tp-fs-md); font-weight: 600; color: var(--tp-text-primary); background: transparent; border: 0; padding: 0; text-align: left; cursor: pointer; font: inherit; line-height: 1.45; }
.tp-exp-card-title:hover { color: var(--tp-fill-primary); }
.tp-btn:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: 1px; box-shadow: var(--tp-shadow-sm); }
.tp-btn-primary:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: 1px; box-shadow: var(--tp-shadow-sm); }
.tp-file-btn { position: relative; overflow: hidden; cursor: pointer; }
.tp-table .tp-btn, .tp-drawer .tp-table .tp-btn { height: 28px; padding: 0 10px; font-size: var(--tp-fs-sm); border-radius: var(--tp-radius-md); margin: 0; }
.tp-table-actions .tp-btn {
  padding: 3px 9px;
  height: 28px; padding: 0 10px; font-size: var(--tp-fs-sm); border-radius: var(--tp-radius-md); margin: 0;
}

.tp-toolbar input, .tp-toolbar select { height: 34px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-3); background: var(--tp-bg-layer-1); color: var(--tp-text-primary); font-size: var(--tp-fs-base); line-height: 1.5; padding: 0 11px; transition: border-color .14s ease, box-shadow .14s ease, background .14s ease; }
.tp-input {
  font: inherit; font-size: var(--tp-fs-sm); padding: 7px 9px; border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-base); color: inherit;
  height: 34px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-3); background: var(--tp-bg-layer-1); color: var(--tp-text-primary); font-size: var(--tp-fs-base); line-height: 1.5; padding: 0 11px; transition: border-color .14s ease, box-shadow .14s ease, background .14s ease;
}
.tp-select {
  font: inherit; font-size: var(--tp-fs-sm); padding: 7px 9px; border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-base); color: inherit;
  height: 34px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-3); background: var(--tp-bg-layer-1); color: var(--tp-text-primary); font-size: var(--tp-fs-base); line-height: 1.5; padding: 0 11px; transition: border-color .14s ease, box-shadow .14s ease, background .14s ease;
}
.tp-field input {
  font: inherit; font-size: var(--tp-fs-sm); padding: 7px 9px; border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-base); color: inherit;
  height: 34px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-3); background: var(--tp-bg-layer-1); color: var(--tp-text-primary); font-size: var(--tp-fs-base); line-height: 1.5; padding: 0 11px; transition: border-color .14s ease, box-shadow .14s ease, background .14s ease;
}
.tp-field select {
  font: inherit; font-size: var(--tp-fs-sm); padding: 7px 9px; border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-base); color: inherit;
  height: 34px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-3); background: var(--tp-bg-layer-1); color: var(--tp-text-primary); font-size: var(--tp-fs-base); line-height: 1.5; padding: 0 11px; transition: border-color .14s ease, box-shadow .14s ease, background .14s ease;
}

.tp-input.tp-textarea { height: auto; min-height: 88px; padding: 9px 11px; line-height: 1.65; }
.tp-field textarea {
  font: inherit; font-size: var(--tp-fs-sm); padding: 7px 9px; border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-base); color: inherit;
  min-height: 64px; resize: vertical;
  height: 34px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-3); background: var(--tp-bg-layer-1); color: var(--tp-text-primary); font-size: var(--tp-fs-base); line-height: 1.5; padding: 0 11px; transition: border-color .14s ease, box-shadow .14s ease, background .14s ease;
  height: auto; min-height: 88px; padding: 9px 11px; line-height: 1.65;
}

.tp-input:hover:not(:disabled), .tp-select:hover:not(:disabled), .tp-field input:hover:not(:disabled), .tp-field select:hover:not(:disabled), .tp-field textarea:hover:not(:disabled), .tp-toolbar input:hover:not(:disabled), .tp-toolbar select:hover:not(:disabled) { border-color: color-mix(in srgb, var(--tp-border-3) 75%, var(--tp-text-secondary)); }
.tp-toolbar input:focus, .tp-toolbar select:focus { outline: none; border-color: var(--tp-fill-primary); background: var(--tp-bg-base); box-shadow: var(--tp-focus-ring); }
.tp-input::placeholder, .tp-field input::placeholder, .tp-field textarea::placeholder { color: var(--tp-text-tertiary); }
.tp-table tbody tr:last-child td { border-bottom: 0; }
.tp-table tbody tr:hover td { background: color-mix(in srgb, var(--tp-text-primary) 3%, transparent); }
.tp-badge {
  font-size: var(--tp-fs-sm); padding: 1px 8px; border-radius: var(--tp-radius-pill); border: 1px solid transparent; display: inline-flex;
  display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px; border-radius: var(--tp-radius-pill); border: .5px solid transparent; font-size: var(--tp-fs-sm); font-weight: 500; line-height: 1; white-space: nowrap;
}
.tp-pill {
  display: inline-block; font-size: var(--tp-fs-sm); font-weight: 600; padding: 1px 8px; border-radius: var(--tp-radius-pill); border: 1px solid transparent;
  display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px; border-radius: var(--tp-radius-pill); border: .5px solid transparent; font-size: var(--tp-fs-sm); font-weight: 500; line-height: 1; white-space: nowrap;
}
.tp-sev {
  font-size: var(--tp-fs-sm); padding: 1px 8px; border-radius: var(--tp-radius-pill); border: 1px solid transparent; white-space: nowrap;
  display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px; border-radius: var(--tp-radius-pill); border: .5px solid transparent; font-size: var(--tp-fs-sm); font-weight: 500; line-height: 1; white-space: nowrap;
}
.tp-defect-status {
  font-size: var(--tp-fs-sm); padding: 1px 8px; border-radius: var(--tp-radius-pill); border: 1px solid transparent;
  display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px; border-radius: var(--tp-radius-pill); border: .5px solid transparent; font-size: var(--tp-fs-sm); font-weight: 500; line-height: 1; white-space: nowrap;
}

.tp-tag { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: var(--tp-radius-pill); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-1); color: var(--tp-text-secondary); font-size: var(--tp-fs-sm); }
.tp-modal-mask { position: fixed; inset: 0; z-index: 1300; background: var(--tp-scrim); backdrop-filter: blur(2px); display: flex; align-items: center; justify-content: center; padding: min(24px, 4vw); }
.tp-modal { overflow: hidden; background: var(--tp-bg-layer-2); border: .5px solid var(--tp-border-2); padding: 0; gap: 0; animation: tpModalIn .14s cubic-bezier(.16,1,.3,1); display: flex; flex-direction: column; width: min(560px, calc(100vw - 24px), var(--tp-content-w, 560px)); max-height: calc(100vh - 32px); border-radius: var(--tp-radius-lg); box-shadow: var(--tp-shadow-lg); }
.tp-modal-title { margin: 0; font-size: var(--tp-fs-md); font-weight: 600; line-height: 22px; color: var(--tp-text-primary); }
.tp-modal-desc { margin: 6px 0 0; font-size: var(--tp-fs-base); color: var(--tp-text-secondary); line-height: 1.6; }
.tp-modal .tp-field, .tp-modal .tp-form > label, .tp-modal .tp-form .tp-row > label { min-width: 0; }
.tp-modal input:not([type="checkbox"]):not([type="radio"]), .tp-modal select, .tp-modal textarea { max-width: 100%; box-sizing: border-box; }
.tp-modal-foot { flex: 0 0 auto; display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 14px 22px; border-top: .5px solid var(--tp-border-1); background: var(--tp-bg-layer-2); }
.tp-apk-drop-mask { position: fixed; inset: 0; z-index: 1800; background: var(--tp-scrim); backdrop-filter: blur(3px); display: flex; align-items: center; justify-content: center; padding: 24px; pointer-events: none; }
.tp-apk-drop-card { width: min(440px,100%); background: var(--tp-bg-layer-2); border: 2px dashed var(--tp-fill-primary); border-radius: var(--tp-radius-lg); padding: 28px 24px; text-align: center; box-shadow: var(--tp-shadow-sm); display: flex; flex-direction: column; gap: 8px; align-items: center; }
.tp-apk-drop-card.tp-apk-drop-reject { border-color: var(--tp-danger-text); }
.tp-apk-drop-title { font-size: var(--tp-fs-md); font-weight: 600; color: var(--tp-text-primary); }
.tp-apk-drop-desc { font-size: var(--tp-fs-base); color: var(--tp-text-secondary); line-height: 1.6; }
.tp-empty-icon { color: var(--tp-text-tertiary); opacity: .9; line-height: 0; }



.tp-empty-title {
  font-size: var(--tp-fs-md); font-weight: 500; color: var(--tp-text-tertiary);
  display: block;
}
.tp-empty-desc {
  font-size: var(--tp-fs-base); color: var(--tp-text-tertiary); line-height: 1.7; max-width: 460px;
  display: block;
}
.tp-empty-action {
  margin-top: 6px;
  display: block;
}

.tp-positive-state { display: flex; align-items: center; gap: 8px; padding: 14px 4px; }
.tp-planned-links { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.tp-quick-links { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.tp-select-wrap { position: relative; display: inline-flex; min-width: 132px; max-width: 100%; }
.tp-field > .tp-select-wrap, .tp-form > label > .tp-select-wrap { width: 100%; }
.tp-select-trigger { width: 100%; height: 34px; padding: 0 10px 0 11px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-3); background: var(--tp-bg-layer-3); color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-base); line-height: 1; display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; text-align: left; transition: border-color .13s ease, background .13s ease, box-shadow .13s ease; box-sizing: border-box; }
.tp-select-trigger:hover:not(:disabled) { border-color: color-mix(in srgb, var(--tp-border-3) 75%, var(--tp-text-secondary)); background: var(--tp-fill-hover); }
.tp-select-trigger:focus-visible, .tp-select-trigger[aria-expanded="true"] { border-color: var(--tp-fill-primary); box-shadow: var(--tp-focus-ring); outline: none; }
.tp-select-trigger:disabled { opacity: 1; color: var(--tp-text-secondary); background: var(--tp-bg-layer-1); cursor: not-allowed; }
.tp-select-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
.tp-select-chevron { flex: 0 0 auto; color: var(--tp-text-secondary); transition: transform .14s ease; }
.tp-select-trigger[aria-expanded="true"] .tp-select-chevron { transform: rotate(180deg); }
.tp-select-menu { position: absolute; top: calc(100% + 6px); left: 0; min-width: 100%; width: max-content; max-width: 340px; max-height: 280px; overflow-y: auto; z-index: 1050; padding: 5px; border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-lg); display: flex; flex-direction: column; gap: 2px; box-sizing: border-box; }
.tp-select-menu-up { top: auto; bottom: calc(100% + 6px); }
.tp-select-search { position: sticky; top: 0; z-index: 1; padding: 2px 2px 6px; background: inherit; }
.tp-select-search-input { width: 100%; height: 32px; box-sizing: border-box; font-size: var(--tp-fs-base); }
.tp-select-empty { padding: 10px 8px; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); text-align: center; }
.tp-select-group { padding: 7px 10px 3px; font-size: var(--tp-fs-sm); font-weight: 500; color: var(--tp-text-secondary); letter-spacing: .02em; }
.tp-select-option { width: 100%; border: 0; border-radius: var(--tp-radius-md); padding: 7px 10px; background: transparent; color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-base); line-height: 1.4; display: flex; align-items: center; justify-content: space-between; gap: 10px; text-align: left; cursor: pointer; transition: background .1s ease; }
.tp-select-option:hover:not(:disabled) { background: var(--tp-fill-hover); }
.tp-select-option-active { background: color-mix(in srgb, var(--tp-fill-primary) 10%, transparent); font-weight: 500; }
.tp-select-option:disabled { opacity: 1; color: var(--tp-text-secondary); cursor: not-allowed; }
.tp-select-check { flex: 0 0 auto; color: var(--tp-fill-primary); }
.tp-exp-badge { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: var(--tp-radius-pill); font-size: var(--tp-fs-sm); font-weight: 450; line-height: 1; letter-spacing: .01em; flex: 0 0 auto; border: .5px solid color-mix(in srgb, var(--tp-warning-text) 22%, transparent); background: color-mix(in srgb, var(--tp-warning-text) 8%, transparent); color: color-mix(in srgb, var(--tp-warning-text) 68%, var(--tp-text-secondary)); }
.tp-subnav-title:hover { background: var(--tp-fill-hover); }
.tp-subnav-title-chevron { flex: 0 0 auto; color: var(--tp-text-secondary); transition: transform .14s ease; }
.tp-subnav-title-collapsed .tp-subnav-title-chevron { transform: rotate(-90deg); }
.tp-subnav-item-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-tree-wrap { width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box; overflow-x: hidden; }
.tp-tree-wrap .tp-input { width: 100%; max-width: 100%; box-sizing: border-box; }
.tp-tree-card { width: 100%; box-sizing: border-box; border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-2); overflow: hidden; }
.tp-topnav::-webkit-scrollbar { display: none; }
.tp-workbench-top-inset { padding-left: var(--tp-traffic-inset) !important; }
.tp-workbench-top-left { container-type: inline-size; container-name: tp-top; display: flex; align-items: center; min-width: 0; flex: 1; gap: 10px; }
.tp-tree-parent { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; border-bottom: .5px solid var(--tp-border-1); }
.tp-tree-parent:last-child { border-bottom: 0; }
.tp-tree-parent-btn { display: flex; align-items: center; gap: 8px; border: 0; background: transparent; padding: 0; cursor: pointer; color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-md); font-weight: 600; flex: 1; text-align: left; min-width: 0; }
.tp-tree-parent-meta { font-size: var(--tp-fs-sm); font-weight: 400; color: var(--tp-text-tertiary); }
.tp-tree-children { background: var(--tp-bg-layer-1); padding: 4px 14px 8px 34px; display: flex; flex-direction: column; gap: 2px; border-bottom: .5px solid var(--tp-border-1); }
.tp-tree-child { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 0; font-size: var(--tp-fs-base); color: var(--tp-text-secondary); }

.tp-section-heading { display: flex; align-items: center; gap: 8px; font-size: var(--tp-fs-md); font-weight: 600; letter-spacing: -0.01em; line-height: 1.35; margin: 16px 0 4px; color: var(--tp-text-primary); }
.tp-btn-icon { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; }
.tp-workbench-top-right { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
.tp-subnav-toggle { width: 30px; height: 30px; padding: 0; border-radius: var(--tp-radius-md); border: .5px solid transparent; background: transparent; color: var(--tp-text-secondary); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex: 0 0 auto; transition: background .12s ease, color .12s ease, border-color .12s ease; }
.tp-subnav-toggle:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-subnav-toggle:focus-visible { outline: none; box-shadow: var(--tp-focus-ring); }
.tp-workbench-top button, .tp-workbench-top a, .tp-workbench-top nav, .tp-workbench-top input, .tp-workbench-top select, .tp-workbench-top .tp-workspace-select { -webkit-app-region: no-drag; }
.tp-workbench-top-tight .tp-topnav-item:not(.tp-topnav-item-active) .tp-topnav-label { display: none; }
.tp-workbench-top-tight .tp-topnav-item:not(.tp-topnav-item-active) { padding: 0 9px !important; }
.tp-workbench-top-tight .tp-topnav-item-active { background: var(--tp-bg-layer-2); border: .5px solid var(--tp-border-2); }
.tp-subnav-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 4px 8px 8px; min-height: 30px; margin-bottom: 4px; border-bottom: .5px solid var(--tp-border-1); }
.tp-subnav-head-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--tp-fs-base); font-weight: 650; letter-spacing: 0.01em; color: var(--tp-text-primary); }
.tp-workspace-select .tp-select-wrap { min-width: 156px; max-width: 220px; }
.tp-workspace-select .tp-select-trigger { height: 32px; border-radius: var(--tp-radius-md); font-size: var(--tp-fs-base); }
.tp-help-link { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: var(--tp-radius-md); color: var(--tp-text-secondary); text-decoration: none; flex: none; transition: background .12s ease, color .12s ease; }
.tp-copy-link { appearance: none; border: 0; background: transparent; padding: 0; cursor: pointer; }
.tp-help-link:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-help-link:focus-visible { outline: none; box-shadow: var(--tp-focus-ring); }
.tp-workbench-top-compact .tp-help-link { width: 44px; height: 44px; border-radius: var(--tp-radius-lg); }
.tp-workspace-select .tp-select-menu { right: 0; left: auto; max-width: 280px; }
.tp-ws-row { position: relative; display: flex; align-items: center; }
.tp-ws-row .tp-select-option { flex: 1; min-width: 0; }
.tp-ws-remove { position: absolute; right: 6px; width: 22px; height: 22px; border: 0; border-radius: var(--tp-radius-md); background: transparent; color: var(--tp-text-tertiary); display: none; align-items: center; justify-content: center; cursor: pointer; }
.tp-ws-row:hover .tp-ws-remove, .tp-ws-remove:focus-visible { display: inline-flex; }
.tp-ws-remove:hover { background: var(--tp-fill-hover); color: var(--tp-danger-text); }
.tp-ws-stale { cursor: default; opacity: .6; }
.tp-ws-stale-tag { flex: 0 0 auto; margin-right: 24px; font-size: var(--tp-fs-sm); color: var(--tp-danger-text); }
.tp-ws-registry { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.tp-ws-registry-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.tp-ws-registry-title { font-size: var(--tp-fs-md); font-weight: 500; color: var(--tp-text-primary); }
.tp-ws-registry-row { display: flex; align-items: center; gap: 10px; padding: 8px 4px; border-top: .5px solid var(--tp-border-2); }
.tp-ws-registry-row > .tp-ws-picker-text { flex: 1; }
.tp-ws-registry-row-stale { opacity: .7; }
.tp-ws-divider { height: .5px; margin: 4px 2px; background: var(--tp-border-2); }
.tp-ws-add { justify-content: flex-start; color: var(--tp-fill-primary); }
.tp-ws-picker { display: flex; flex-direction: column; gap: 10px; }
.tp-ws-picker-list { max-height: 300px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
.tp-ws-picker-item { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: var(--tp-radius-md); cursor: pointer; transition: background .12s ease; }
.tp-ws-picker-item:hover { background: var(--tp-fill-hover); }
.tp-ws-picker-item > input[type="checkbox"] { width: 16px; height: 16px; flex: 0 0 auto; accent-color: var(--tp-fill-primary); }
.tp-ws-picker-text { display: flex; flex-direction: column; min-width: 0; }
.tp-ws-picker-title { font-size: var(--tp-fs-base); color: var(--tp-text-primary); }
.tp-ws-picker-path { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-table .tp-select-wrap { max-width: 220px; }
.tp-switch:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: 2px; }
.tp-seg { display: inline-flex; gap: 2px; align-items: center; padding: 2px; border-radius: var(--tp-radius-lg); background: color-mix(in srgb, var(--tp-text-primary) 5%, var(--tp-bg-base)); width: max-content; }
.tp-tab, .tp-seg-item { height: 36px; padding: 0 12px; border: 0; border-radius: var(--tp-radius-lg); background: transparent; color: var(--tp-text-secondary); font-size: var(--tp-fs-md); font-weight: 500; line-height: 1; cursor: pointer; }
.tp-tab:hover, .tp-seg-item:hover { color: var(--tp-text-primary); }
.tp-tab-active { background: var(--tp-bg-base); color: var(--tp-fill-primary); box-shadow: var(--tp-shadow-sm); }
.tp-seg-item-active {
  background: var(--tp-bg-base); color: var(--tp-fill-primary); box-shadow: var(--tp-shadow-sm);
  font-weight: 500;
}

.tp-kpis-5 { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.tp-table td:last-child { white-space: nowrap; }
.tp-table td .tp-row { flex-wrap: nowrap; }
[data-tp-cards="1"] .tp-table td .tp-row { flex-wrap: wrap; }
.tp-table td.tp-mono { white-space: nowrap; }
.tp-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.tp-table td.tp-col-name { min-width: 180px; max-width: 200px; }
.tp-table td.tp-col-title { max-width: none; }
.tp-table td.tp-table-actions { display: table-cell; vertical-align: middle; white-space: nowrap; flex-wrap: nowrap; row-gap: 6px; }
.tp-table td.tp-table-actions > * + * { margin-left: 6px; }
.tp-table th.tp-nowrap, .tp-table td.tp-nowrap { white-space: nowrap; width: 1%; }
.tp-table td.tp-col-method { max-width: 240px; }
.tp-table td.tp-col-method .tp-mono { display: inline-block; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: middle; }
.tp-content .tp-table th, .tp-content .tp-table td { padding: 10px 12px; }
.tp-table-fixed { table-layout: fixed; width: 100%; }
.tp-content:not([data-tp-w="xs"]) .tp-table.tp-db-connections tbody tr { height: 56px; }
.tp-content:not([data-tp-w="xs"]) .tp-table.tp-functional-cases .tp-row-title-text { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; overflow-wrap: anywhere; }
.tp-env-table { table-layout: fixed; }
.tp-env-name-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.tp-env-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-env-id { flex: 0 0 auto; }
.tp-content .tp-table .tp-table-actions .tp-btn { padding: 0 8px; }
.tp-content .tp-table .tp-table-actions { gap: 4px; }
.tp-planned { display: flex; flex-direction: column; gap: 14px; padding: 24px; }
.tp-planned-head { display: flex; align-items: center; gap: 10px; }
.tp-planned-kicker { font-size: var(--tp-fs-base); color: var(--tp-text-tertiary); }
.tp-planned-reason { margin: 0; font-size: var(--tp-fs-base); line-height: 1.8; color: var(--tp-text-secondary); }
.tp-planned-now { border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); padding: 14px 16px; }
.tp-planned-now strong { display: block; font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-secondary); margin-bottom: 6px; }
.tp-planned-now ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
.tp-planned-now li { font-size: var(--tp-fs-base); line-height: 1.7; color: var(--tp-text-primary); }
.tp-row-actions { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; }
.tp-row-actions-more { position: relative; display: inline-flex; }
.tp-row-actions-more-btn-open { background: var(--tp-fill-hover); }
.tp-table tbody > tr > td.tp-row-actions-host-open { z-index: 6 !important; }
.tp-row-actions-menu { position: absolute; top: calc(100% + 4px); right: 0; z-index: 950; min-width: 172px; padding: 4px; border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-1); background: var(--dsw-alias-bg-overlay,var(--tp-bg-base)); box-shadow: var(--tp-shadow-lg); display: flex; flex-direction: column; gap: 2px; overflow-y: auto; }
.tp-row-actions-item { display: flex; align-items: center; width: 100%; min-height: 30px; padding: 5px 9px; border: 0; border-radius: var(--tp-radius-md); background: transparent; color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-base); text-align: left; white-space: nowrap; cursor: pointer; transition: background .1s ease, color .1s ease; }
.tp-row-actions-menu-up { top: auto; bottom: calc(100% + 4px); }
.tp-row-actions-item:hover { background: var(--tp-fill-hover); }
.tp-row-actions-item:disabled { color: var(--tp-text-secondary); opacity: 1; cursor: not-allowed; }
.tp-row-actions-item-danger { color: var(--tp-danger-text); }
.tp-row-actions-item-danger:hover { background: color-mix(in srgb, var(--tp-danger-text) 8%, transparent); }
.tp-toolbar-spread { flex-wrap: nowrap; }
.tp-toolbar-spread > .tp-toolbar-info { flex: 1 1 auto; min-width: 0; flex-wrap: nowrap; }
.tp-toolbar-spread > .tp-toolbar-info .tp-search-wrap-grow, .tp-toolbar-spread > .tp-toolbar-info > .tp-input.tp-filter-search { flex: 1 1 240px; max-width: 360px; min-width: 140px; }
.tp-toolbar-spread > .tp-toolbar-info > .tp-select-wrap, .tp-toolbar-spread > .tp-toolbar-info > .tp-select { flex: 0 0 auto; }
.tp-toolbar-spread > .tp-btn { flex: 0 0 auto; }
.tp-content[data-tp-w="xs"] .tp-toolbar-spread { flex-wrap: wrap; }
.tp-content[data-tp-w="xs"] .tp-toolbar-spread > .tp-toolbar-info { flex: 1 1 100%; flex-wrap: wrap; gap: 8px; }
.tp-content[data-tp-w="xs"] .tp-toolbar-spread > .tp-toolbar-info .tp-search-wrap-grow, .tp-content[data-tp-w="xs"] .tp-toolbar-spread > .tp-toolbar-info > .tp-input.tp-filter-search { flex: 1 1 90px; min-width: 90px; max-width: none; }
.tp-content[data-tp-w="xs"] .tp-toolbar-spread > .tp-btn { margin-left: auto; }
.tp-form > label { display: flex; flex-direction: column; gap: 6px; font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-primary); }
.tp-form > label > input:not(.tp-input):not([type="checkbox"]):not([type="radio"]), .tp-form > label > select:not(.tp-select) { width: 100%; box-sizing: border-box; font: inherit; font-size: var(--tp-fs-base); font-weight: 400; color: var(--tp-text-primary); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-3); border-radius: var(--tp-radius-lg); padding: 0 12px; height: 34px; outline: none; transition: border-color .15s ease; }
.tp-form > label > textarea {
  width: 100%; box-sizing: border-box; font: inherit; font-size: var(--tp-fs-base); font-weight: 400; color: var(--tp-text-primary); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-3); border-radius: var(--tp-radius-lg); padding: 0 12px; height: 34px; outline: none; transition: border-color .15s ease;
  height: auto; min-height: 140px; padding: 9px 12px; line-height: 1.65; resize: vertical; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);
}

.tp-form > label > input:focus, .tp-form > label > select:focus, .tp-form > label > textarea:focus { border-color: var(--tp-fill-primary); }
.tp-form > label > input::placeholder, .tp-form > label > textarea::placeholder { color: var(--tp-text-tertiary); }
.tp-form .tp-row > label { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-primary); }
.tp-form .tp-row > label > input:not(.tp-input):not([type="checkbox"]):not([type="radio"]), .tp-form .tp-row > label > select:not(.tp-select) { width: 100%; box-sizing: border-box; font: inherit; font-size: var(--tp-fs-base); font-weight: 400; color: var(--tp-text-primary); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-3); border-radius: var(--tp-radius-lg); padding: 0 12px; height: 34px; outline: none; }
.tp-form .tp-row > label > textarea {
  width: 100%; box-sizing: border-box; font: inherit; font-size: var(--tp-fs-base); font-weight: 400; color: var(--tp-text-primary); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-3); border-radius: var(--tp-radius-lg); padding: 0 12px; height: 34px; outline: none;
  height: auto; min-height: 120px; padding: 9px 12px; line-height: 1.65; resize: vertical;
}

.tp-field > input:not(.tp-input):not([type="checkbox"]):not([type="radio"]), .tp-field > select:not(.tp-select), .tp-drawer label > input:not(.tp-input):not([type="checkbox"]):not([type="radio"]), .tp-drawer label > select:not(.tp-select) { width: 100%; box-sizing: border-box; font: inherit; font-size: var(--tp-fs-base); font-weight: 400; color: var(--tp-text-primary); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-3); border-radius: var(--tp-radius-lg); padding: 0 12px; height: 34px; outline: none; transition: border-color .15s ease; }
.tp-field > textarea {
  width: 100%; box-sizing: border-box; font: inherit; font-size: var(--tp-fs-base); font-weight: 400; color: var(--tp-text-primary); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-3); border-radius: var(--tp-radius-lg); padding: 0 12px; height: 34px; outline: none; transition: border-color .15s ease;
  height: auto; min-height: 120px; padding: 9px 12px; line-height: 1.65; resize: vertical; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);
}
.tp-drawer label > textarea {
  width: 100%; box-sizing: border-box; font: inherit; font-size: var(--tp-fs-base); font-weight: 400; color: var(--tp-text-primary); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-3); border-radius: var(--tp-radius-lg); padding: 0 12px; height: 34px; outline: none; transition: border-color .15s ease;
  height: auto; min-height: 120px; padding: 9px 12px; line-height: 1.65; resize: vertical; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);
}

.tp-field > input:focus, .tp-field > select:focus, .tp-field > textarea:focus, .tp-drawer label > input:focus, .tp-drawer label > select:focus, .tp-drawer label > textarea:focus { border-color: var(--tp-fill-primary); }
.tp-drawer label { display: block; margin: 12px 0 6px; font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-primary); }
.tp-drawer label > input[type="checkbox"], .tp-drawer label > input[type="radio"] { width: 16px; height: 16px; margin-right: 6px; accent-color: var(--tp-fill-primary); }
.tp-form input:focus, .tp-form select:focus, .tp-form textarea:focus, .tp-drawer input:focus, .tp-drawer select:focus, .tp-drawer textarea:focus { outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-focus-ring); }
.tp-input:focus {
  outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-shadow-sm);
  outline: none; border-color: var(--tp-fill-primary); background: var(--tp-bg-base); box-shadow: var(--tp-focus-ring);
  outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-focus-ring);
}
.tp-select:focus {
  outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-shadow-sm);
  outline: none; border-color: var(--tp-fill-primary); background: var(--tp-bg-base); box-shadow: var(--tp-focus-ring);
  outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-focus-ring);
}
.tp-field input:focus {
  outline: none; border-color: var(--tp-fill-primary); background: var(--tp-bg-base); box-shadow: var(--tp-focus-ring);
  outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-focus-ring);
}
.tp-field textarea:focus {
  outline: none; border-color: var(--tp-fill-primary); background: var(--tp-bg-base); box-shadow: var(--tp-focus-ring);
  outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-focus-ring);
}
.tp-field select:focus {
  outline: none; border-color: var(--tp-fill-primary); background: var(--tp-bg-base); box-shadow: var(--tp-focus-ring);
  outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-focus-ring);
}

.tp-page-head { margin: 0; flex-wrap: wrap; row-gap: 10px; }
.tp-page-head-text { min-width: 0; flex: 1 1 240px; }
.tp-page-actions { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; flex-wrap: wrap; max-width: 100%; }
.tp-page-actions .tp-seg { flex: 0 0 auto; }
.tp-followup-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.tp-kanban-group { display: flex; flex-direction: column; gap: 6px; padding: 12px 16px 4px; }
.tp-kanban-group:last-child { padding-bottom: 16px; }
.tp-kanban-group-title { font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-text-tertiary); letter-spacing: 0.02em; }
.tp-kanban { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 12px; }
.tp-kanban-col { display: flex; flex-direction: column; gap: 8px; min-width: 0; background: var(--tp-bg-layer-1); border: 0.5px solid var(--tp-border-1); border-radius: var(--tp-radius-lg); padding: 10px; }
.tp-kanban-col-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 2px 6px; border-bottom: 0.5px solid var(--tp-border-1); }
.tp-kanban-col-title { display: flex; align-items: center; gap: 6px; font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-primary); }
.tp-kanban-count { min-width: 20px; height: 20px; padding: 0 6px; border-radius: var(--tp-radius-pill); background: var(--tp-bg-layer-2); border: .5px solid var(--tp-border-1); color: var(--tp-text-secondary); font-size: var(--tp-fs-sm); font-variant-numeric: tabular-nums; display: inline-flex; align-items: center; justify-content: center; }
.tp-kanban-cards { display: flex; flex-direction: column; gap: 8px; min-height: 44px; }
.tp-kanban-card { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: var(--tp-radius-lg); cursor: pointer; border: 0.5px solid var(--tp-border-2); background: var(--tp-bg-base); transition: border-color .15s ease, box-shadow .15s ease; }
.tp-kanban-card:hover { border-color: var(--tp-border-3); box-shadow: var(--tp-shadow-sm); }
.tp-kanban-card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.tp-kanban-card-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-kanban-title { font-size: var(--tp-fs-base); line-height: 18px; color: var(--tp-text-primary); cursor: pointer; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.tp-kanban-title:hover { color: var(--tp-link); }
.tp-kanban-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-kanban-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.tp-kanban-empty { padding: 14px 8px; text-align: center; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); border: 1px dashed var(--tp-border-2); border-radius: var(--tp-radius-lg); }
.tp-trace-summary { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 10px; }
.tp-trace-docs { max-width: 220px; color: var(--tp-text-secondary); font-size: var(--tp-fs-sm); }
.tp-trace-bar { display: flex; align-items: center; gap: 8px; min-width: 150px; }
.tp-trace-bar-track { flex: 1 1 auto; height: 6px; border-radius: var(--tp-radius-pill); background: color-mix(in srgb, var(--tp-text-primary) 8%, transparent); overflow: hidden; }
.tp-trace-bar-fill { height: 100%; border-radius: var(--tp-radius-pill); background: var(--tp-fill-primary); }
.tp-trace-unattributed { background: var(--tp-bg-layer-1); }
.tp-content::-webkit-scrollbar { width: 10px; height: 10px; }
.tp-content::-webkit-scrollbar-thumb { background: var(--dsw-alias-scrollbar-bg-l1,var(--tp-text-secondary)); border-radius: var(--tp-radius-pill); border: 3px solid transparent; background-clip: content-box; }
.tp-content::-webkit-scrollbar-track { background: transparent; }
.tp-module {
  display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--tp-text-primary); font-size: var(--tp-fs-md); line-height: 22px;
  color: var(--tp-text-primary); font-size: var(--tp-fs-base); -webkit-font-smoothing: antialiased;
  min-width: 0; max-width: 100%; box-sizing: border-box;
}
.tp-module-body {
  display: flex; flex: 1 1 auto; min-height: 0; overflow: hidden;
  min-width: 0; max-width: 100%; box-sizing: border-box;
  background: color-mix(in srgb, var(--tp-fill-primary) 1.8%, var(--tp-bg-layer-1));
}
.tp-content {
  flex: 1 1 auto; min-width: 0; overflow: auto; max-width: 1280px; margin: 0 auto; width: 100%; padding: 22px 28px 76px; box-sizing: border-box; overflow-y: auto; overflow-x: hidden;
  min-width: 0; max-width: 100%; box-sizing: border-box;
}
.tp-stack {
  display: flex; flex-direction: column; gap: 12px;
  min-width: 0; max-width: 100%; box-sizing: border-box;
}

.tp-table-scroll { width: 100%; max-width: 100%; overflow-x: auto; overflow-y: visible; -webkit-overflow-scrolling: touch; }
.tp-table-scroll::-webkit-scrollbar { height: 8px; }
.tp-table-scroll::-webkit-scrollbar-thumb { background: var(--dsw-alias-scrollbar-bg-l1,var(--tp-text-secondary)); border-radius: var(--tp-radius-pill); }
.tp-table-scroll > .tp-table { width: 100%; min-width: 760px; }
.tp-table-scroll > .tp-table.tp-table-fixed { table-layout: auto; min-width: 820px; }
.tp-table-scroll > .tp-table.tp-table-fixed.tp-table-cols-fixed { table-layout: fixed; min-width: 820px; }
.tp-drawer .tp-table-scroll > .tp-table { min-width: 100%; }
.tp-content .tp-table-scroll { max-height: calc(100vh - 240px); overflow-y: auto; }
.tp-content .tp-table-scroll.tp-table-scroll-actions-open { overflow: visible; }
.tp-table-scroll-actions-open { position: relative; z-index: 20; }
.tp-content .tp-table thead th { position: sticky; top: 0; z-index: 3; background: var(--tp-bg-layer-1); }
.tp-content .tp-table [data-tp-actions="1"] { position: sticky; right: 0; z-index: 2; background: var(--tp-bg-layer-2); background-clip: padding-box; box-shadow: inset 1px 0 0 var(--tp-border-1), -6px 0 10px -8px rgba(0, 0, 0, 0.14); }
.tp-content .tp-table thead th[data-tp-actions="1"] { z-index: 4; background: var(--tp-bg-layer-1); }
.tp-content .tp-table tbody tr:hover td[data-tp-actions="1"] { background: color-mix(in srgb, var(--tp-text-primary) 3%, var(--tp-bg-layer-2)); }
.tp-content .tp-table-frame[data-tp-cards="1"] [data-tp-actions="1"] { position: static; box-shadow: none; }
.tp-pager { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px 14px; padding: 12px 16px; border-top: 1px solid var(--tp-border-1); background: color-mix(in srgb, var(--tp-fill-primary) 1.5%, var(--tp-bg-layer-1)); border-radius: 0 0 var(--tp-radius-lg) var(--tp-radius-lg); font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); line-height: 28px; }
.tp-pager > * { display: inline-flex; align-items: center; height: 28px; }
.tp-pager-total { margin-right: auto; color: var(--tp-text-secondary); font-weight: 500; font-variant-numeric: tabular-nums; }
.tp-pager-nav { display: inline-flex; align-items: center; gap: 4px; }
.tp-pager-btn { min-width: 28px; height: 28px; padding: 0 8px; border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-2); color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-sm); line-height: 1; cursor: pointer; transition: background .12s ease, border-color .12s ease, color .12s ease; }
.tp-pager-btn:hover:not(:disabled):not(.tp-pager-btn-active) { background: var(--tp-fill-hover); border-color: var(--tp-fill-primary); color: var(--tp-fill-primary); }
.tp-pager-btn:disabled { opacity: 1; color: var(--tp-text-secondary); background: var(--tp-bg-layer-1); cursor: not-allowed; }
.tp-pager-btn-active { background: var(--tp-action-fill); border-color: var(--tp-action-fill); color: var(--tp-text-inverse); font-weight: 600; cursor: default; }
.tp-pager-ellipsis { min-width: 20px; text-align: center; color: var(--tp-text-tertiary); user-select: none; }
.tp-pager-size { height: 28px; padding: 0 6px; border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-2); color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-sm); }
.tp-pager-size-select { min-width: 104px; width: 104px; }
.tp-pager-size-select .tp-select-trigger { justify-content: space-between; height: 28px; padding: 0 8px 0 10px; font-size: var(--tp-fs-sm); border-radius: var(--tp-radius-md); }
.tp-pager-jump { display: inline-flex; align-items: center; gap: 6px; margin: 0; color: var(--tp-text-secondary); }
.tp-pager-jump input { width: 52px; height: 28px; padding: 0 6px; text-align: center; border: 1px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-2); color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-sm); }
.tp-pager-jump input:focus, .tp-pager-size:focus { outline: none; border-color: var(--tp-fill-primary); box-shadow: var(--tp-focus-ring); }
.tp-nav-ico { flex: 0 0 auto; opacity: .78; }
.tp-topnav-item-active .tp-nav-ico, .tp-subnav-item-active .tp-nav-ico { opacity: 1; color: var(--tp-fill-primary); }
.tp-subnav-parent-link { width: 100%; border: 0; background: transparent; padding: 7px 10px; border-radius: var(--tp-radius-md); margin-bottom: 4px; display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; font: inherit; font-size: var(--tp-fs-base); font-weight: 600; color: var(--tp-text-primary); text-align: left; transition: background .12s ease, color .12s ease, box-shadow .12s ease; }
.tp-subnav-parent-link:hover { background: var(--tp-fill-hover); }
.tp-subnav-parent-link-active { background: color-mix(in srgb, var(--tp-fill-primary) 9%, var(--tp-bg-base)); color: var(--tp-text-primary); box-shadow: inset 2.5px 0 0 var(--tp-fill-primary); }
.tp-subnav-item-main { display: inline-flex; align-items: center; gap: 7px; min-width: 0; overflow: hidden; }
.tp-core-pill { display: inline-flex; align-items: center; height: 18px; padding: 0 7px; border-radius: var(--tp-radius-pill); font-size: var(--tp-fs-sm); font-weight: 500; background: color-mix(in srgb, var(--tp-fill-primary) 12%, transparent); color: var(--tp-fill-primary); }
.tp-search-wrap { position: relative; display: inline-flex; align-items: center; min-width: 0; }
.tp-search-wrap-grow { flex: 1 1 220px; min-width: 160px; }
.tp-search-ico { position: absolute; left: 11px; color: var(--tp-text-tertiary); pointer-events: none; z-index: 1; }
.tp-search-input { padding-left: 32px !important; width: 100%; box-sizing: border-box; height: 34px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-3); background: var(--tp-bg-layer-1); font-size: var(--tp-fs-base); color: var(--tp-text-primary); }
.tp-info-tip { position: relative; display: inline-flex; align-items: center; vertical-align: middle; margin-left: 5px; outline: none; }
.tp-info-tip-btn { width: 18px; height: 18px; border-radius: var(--tp-radius-pill); display: inline-flex; align-items: center; justify-content: center; background: transparent; color: var(--tp-text-tertiary); cursor: help; transition: color .12s ease; }
.tp-info-tip:hover .tp-info-tip-btn, .tp-info-tip:focus-within .tp-info-tip-btn { background: transparent; color: var(--tp-text-primary); }
.tp-info-tip-pop { position: fixed; left: 0; top: 0; z-index: 1400; width: max-content; max-width: min(340px, calc(100vw - 24px)); padding: 9px 13px; border-radius: var(--tp-radius-md); background: var(--tp-toast-bg); color: var(--tp-toast-text); font-size: var(--tp-fs-sm); font-weight: 400; line-height: 1.6; white-space: pre-line; text-align: left; box-shadow: var(--tp-shadow-md); pointer-events: none; opacity: 0; transform: translateY(-2px); transition: opacity .14s ease, transform .14s ease; }
.tp-info-tip:hover .tp-info-tip-pop, .tp-info-tip:focus-within .tp-info-tip-pop { opacity: 1; transform: translateY(0); }
.tp-qs-trigger { position: relative; display: inline-flex; justify-content: flex-start; flex: 0 0 auto; }
.tp-qs-trigger-btn { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-pill); background: var(--tp-bg-layer-2); color: var(--tp-text-secondary); font: inherit; font-size: var(--tp-fs-sm); font-weight: 500; cursor: pointer; transition: border-color .13s ease, color .13s ease, background .13s ease; }
.tp-qs-trigger-btn:hover, .tp-qs-trigger-open .tp-qs-trigger-btn { border-color: var(--tp-fill-primary); color: var(--tp-fill-primary); background: color-mix(in srgb, var(--tp-fill-primary) 6%, var(--tp-bg-layer-2)); }
.tp-qs-trigger-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--tp-fill-primary); }
.tp-qs-trigger-caret { font-size: 10px; opacity: .7; }
.tp-qs-pop { position: absolute; z-index: 60; top: calc(100% + 6px); left: 0; width: min(460px, calc(100vw - 32px)); border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-md); }
.tp-qs-pop[hidden] { display: none; }
.tp-qs-pop::before { content: ''; position: absolute; left: 0; right: 0; top: -8px; height: 8px; }
.tp-qs-pop-sub { padding: 12px 16px 4px; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-qs-pop-list { list-style: none; margin: 0; padding: 8px 16px 14px; display: flex; flex-direction: column; gap: 12px; max-height: min(60vh, 460px); overflow: auto; }
.tp-qs-pop-item { display: flex; gap: 10px; align-items: flex-start; }
.tp-qs-pop-body { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4px; }
.tp-qs-pop-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-qs-badge-first { border-color: color-mix(in srgb, var(--tp-fill-primary) 45%, transparent); background: color-mix(in srgb, var(--tp-fill-primary) 12%, transparent); color: var(--tp-fill-primary); }
.tp-qs-box { border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-sm); padding: 20px 24px; display: flex; flex-direction: column; gap: 18px; margin-bottom: 16px; }
.tp-qs-box-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.tp-qs-box-head > div { flex: 1 1 auto; min-width: 0; }
.tp-qs-box-title { margin: 0; font-size: var(--tp-fs-md); font-weight: 600; color: var(--tp-text-primary); }
.tp-qs-box-sub { margin: 4px 0 0; font-size: var(--tp-fs-base); color: var(--tp-text-tertiary); }
.tp-qs-box-toggle { flex: 0 0 auto; white-space: nowrap; border: 0; background: transparent; cursor: pointer; font: inherit; font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-fill-primary); padding: 2px 6px; border-radius: var(--tp-radius-sm); }
.tp-qs-box-toggle:hover { background: color-mix(in srgb, var(--tp-fill-primary) 8%, transparent); }
.tp-qs-steps-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 20px; }
.tp-qs-steps-grid-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.tp-qs-step-item { display: flex; align-items: stretch; justify-content: space-between; gap: 10px; min-width: 0; padding: 14px 16px; border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-1); transition: border-color .15s ease, background .15s ease, box-shadow .15s ease; }
.tp-qs-step-item:hover { border-color: var(--tp-border-3); box-shadow: var(--tp-shadow-sm); }
.tp-qs-step-main { display: flex; align-items: stretch; gap: 12px; min-width: 0; flex: 1; }
.tp-qs-step-badge { width: 24px; height: 24px; border-radius: var(--tp-radius-pill); flex: 0 0 auto; margin-top: 1px; border: 1px solid var(--tp-border-3); background: var(--tp-bg-base); color: var(--tp-text-secondary); font-size: var(--tp-fs-sm); font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
.tp-qs-step-item-first .tp-qs-step-badge { border-color: color-mix(in srgb, var(--tp-fill-primary) 45%, transparent); background: color-mix(in srgb, var(--tp-fill-primary) 12%, transparent); color: var(--tp-fill-primary); }
.tp-qs-step-body { display: flex; flex-direction: column; gap: 6px; min-width: 0; flex: 1; height: 100%; }
.tp-qs-step-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.tp-qs-step-title { font-size: var(--tp-fs-md); font-weight: 600; color: var(--tp-text-primary); line-height: 1.4; }
.tp-qs-step-desc { font-size: var(--tp-fs-base); color: var(--tp-text-secondary); line-height: 1.55; }
.tp-qs-step-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: auto; padding-top: 8px; }
.tp-qs-step-link { display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-base); cursor: pointer; font: inherit; font-size: var(--tp-fs-sm); font-weight: 500; color: var(--tp-text-primary); transition: border-color .13s ease, background .13s ease, color .13s ease; }
.tp-qs-step-link:hover { border-color: var(--tp-fill-primary); color: var(--tp-fill-primary); background: color-mix(in srgb, var(--tp-fill-primary) 5%, var(--tp-bg-base)); }
.tp-qs-step-link:disabled { opacity: 1; color: var(--tp-text-secondary); background: var(--tp-bg-layer-1); cursor: not-allowed; }
.tp-qs-step-status { flex: 0 0 auto; padding: 1px 8px; border-radius: var(--tp-radius-pill); background: color-mix(in srgb, var(--tp-text-primary) 5%, var(--tp-bg-base)); border: .5px solid var(--tp-border-1); font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); line-height: 1.45; white-space: nowrap; }
.tp-qs-aux { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-qs-aux-label { font-weight: 600; color: var(--tp-text-secondary); }
.tp-qs-aux-link { border: 0; background: transparent; padding: 2px 6px; border-radius: var(--tp-radius-sm); cursor: pointer; font: inherit; font-size: var(--tp-fs-sm); font-weight: 500; color: var(--tp-link); transition: background .12s ease; }
.tp-qs-aux-link:hover { background: color-mix(in srgb, var(--tp-fill-primary) 9%, transparent); }
.tp-alert-bar { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; padding: 12px 16px; border-radius: var(--tp-radius-lg); border: 1px solid color-mix(in srgb, var(--tp-danger-text) 28%, transparent); background: color-mix(in srgb, var(--tp-danger-text) 6%, var(--tp-bg-base)); color: color-mix(in srgb, var(--tp-danger-text) 85%, var(--tp-text-secondary)); font-size: var(--tp-fs-base); line-height: 1.55; }
.tp-alert-main { display: flex; align-items: center; gap: 9px; min-width: 0; flex: 1 1 240px; }
.tp-alert-ico { flex: 0 0 auto; }
.tp-alert-text { word-break: break-word; }
.tp-error-detail { flex: 1 1 100%; min-width: 0; font-size: var(--tp-fs-sm); }
.tp-error-detail > summary { width: fit-content; cursor: pointer; font-weight: 500; }
.tp-error-detail-text { margin: 6px 0 0; padding: 8px 10px; max-height: 180px; overflow: auto; white-space: pre-wrap; word-break: break-word; border-radius: var(--tp-radius-md); background: color-mix(in srgb, var(--tp-danger-text) 5%, var(--tp-bg-base)); color: var(--tp-text-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); line-height: 1.5; }
.tp-alert-jump { flex: 0 0 auto; height: 30px; padding: 0 12px; border-radius: var(--tp-radius-md); cursor: pointer; font: inherit; font-size: var(--tp-fs-base); font-weight: 500; border: 1px solid color-mix(in srgb, var(--tp-danger-text) 34%, transparent); background: var(--tp-bg-base); color: var(--tp-danger-text); transition: background .12s ease, border-color .12s ease; }
.tp-alert-jump:hover { background: color-mix(in srgb, var(--tp-danger-text) 9%, var(--tp-bg-base)); }
.tp-input-err { border-color: var(--tp-danger-text) !important; background: color-mix(in srgb, var(--tp-danger-text) 3%, var(--tp-bg-layer-1)) !important; }
.tp-field-err { font-size: var(--tp-fs-sm); color: var(--tp-danger-text); margin-top: 3px; line-height: 1.4; }
.tp-field-warn { font-size: var(--tp-fs-sm); color: var(--tp-warning-text); margin-top: 3px; line-height: 1.4; }
.tp-rules-editor { display: flex; flex-direction: column; gap: 8px; }
.tp-rules-head { display: flex; flex-direction: column; gap: 3px; }
.tp-rules-subhead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tp-rule-list { display: flex; flex-direction: column; gap: 8px; }
.tp-rule-item { border: .5px solid var(--tp-border-1); border-radius: var(--tp-radius-lg); padding: 10px 12px; background: var(--tp-bg-layer-1); }
.tp-rule-grid { display: grid; grid-template-columns: 140px minmax(130px,1.25fr) minmax(110px,1fr) minmax(110px,1fr) auto; gap: 8px; align-items: end; }
.tp-rule-grid-extract { grid-template-columns: minmax(120px,160px) 140px minmax(180px,1fr) auto; }
.tp-rule-item .tp-field label { font-size: var(--tp-fs-sm); }
.tp-modal-wide { width: min(640px, calc(100vw - 48px)); }
.tp-modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 22px 14px; border-bottom: .5px solid var(--tp-border-1); flex: 0 0 auto; }
.tp-modal-body { flex: 1 1 auto; overflow-y: auto; min-height: 0; padding: 16px 22px; display: flex; flex-direction: column; gap: 12px; }
.tp-dialog-close { width: 32px; height: 32px; border-radius: var(--tp-radius-md); border: 0; background: transparent; cursor: pointer; flex: 0 0 auto; display: inline-grid; place-items: center; color: var(--tp-text-secondary); transition: background .12s ease, color .12s ease; }
.tp-dialog-close:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-dialog-close:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: 1px; }
.tp-db-kind-group { display: flex; gap: 8px; flex-wrap: wrap; }
.tp-db-kind-btn { height: 34px; padding: 0 14px; border-radius: var(--tp-radius-lg); font: inherit; font-size: var(--tp-fs-base); font-weight: 500; cursor: pointer; border: 1px solid var(--tp-border-3); background: var(--tp-bg-base); color: var(--tp-text-secondary); display: inline-flex; align-items: center; gap: 6px; transition: border-color .12s ease, color .12s ease, background .12s ease; }
.tp-db-kind-btn-active { border-color: var(--tp-fill-primary); background: color-mix(in srgb, var(--tp-fill-primary) 8%, var(--tp-bg-base)); color: var(--tp-fill-primary); }
.tp-db-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.tp-db-pass-wrap { position: relative; display: flex; align-items: center; }
.tp-db-pass-wrap input { width: 100%; padding-right: 52px; box-sizing: border-box; }
.tp-db-pass-toggle { position: absolute; right: 8px; border: 0; background: transparent; cursor: pointer; font-size: var(--tp-fs-sm); color: var(--tp-fill-primary); padding: 2px 6px; border-radius: var(--tp-radius-sm); }
.tp-db-explorer { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 16px; align-items: start; }
.tp-db-tree-card { border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-2); padding: 12px; display: flex; flex-direction: column; gap: 10px; max-height: 640px; overflow: hidden; }
.tp-db-tree-list { overflow: auto; display: flex; flex-direction: column; gap: 2px; min-height: 120px; }
.tp-db-tree-item { width: 100%; border: 0; background: transparent; padding: 7px 10px; border-radius: var(--tp-radius-md); text-align: left; cursor: pointer; font: inherit; font-size: var(--tp-fs-base); color: var(--tp-text-secondary); display: flex; align-items: center; gap: 8px; transition: background .12s ease, color .12s ease; }
.tp-db-tree-item:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-db-tree-item > .tp-ellipsis { flex: 1 1 auto; }
.tp-db-tree-item-active { background: color-mix(in srgb, var(--tp-fill-primary) 10%, transparent); color: var(--tp-fill-primary); font-weight: 500; }
.tp-sql-editor-wrap { display: grid; grid-template-columns: 40px minmax(0, 1fr); border: .5px solid var(--tp-border-3); border-radius: var(--tp-radius-md); overflow: hidden; background: var(--tp-bg-layer-1); transition: border-color .14s ease, box-shadow .14s ease; }
.tp-sql-editor-wrap:focus-within { border-color: var(--tp-fill-primary); box-shadow: var(--tp-focus-ring); }
.tp-sql-gutter { padding: 10px 8px; text-align: right; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size: var(--tp-fs-sm); line-height: 1.65; color: var(--tp-text-tertiary); white-space: pre; background: var(--tp-bg-layer-1); border-right: .5px solid var(--tp-border-1); user-select: none; }
.tp-sql-textarea { border: 0 !important; border-radius: 0 !important; box-shadow: none !important; min-height: 170px; width: 100%; box-sizing: border-box; padding: 10px 12px; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size: var(--tp-fs-base); line-height: 1.65; resize: vertical; background: transparent; color: inherit; outline: none; }
.tp-method-pill { display: inline-flex; align-items: center; justify-content: center; padding: 1px 6px; border-radius: var(--tp-radius-sm); font-size: var(--tp-fs-sm); font-weight: 700; letter-spacing: .03em; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); line-height: 1.5; white-space: nowrap; }
.tp-method-fix { background: color-mix(in srgb, var(--tp-purple-text) 13%, transparent); color: color-mix(in srgb, var(--tp-purple-text) 86%, var(--tp-text-primary)); border: 1px solid color-mix(in srgb, var(--tp-purple-text) 30%, transparent); }
.tp-method-wait { background: color-mix(in srgb, var(--tp-text-secondary) 11%, transparent); color: var(--tp-text-secondary); border: 1px solid var(--tp-border-2); }
.tp-flow-chain { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
.tp-flow-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: var(--tp-radius-sm); background: var(--tp-bg-layer-1); border: 1px solid var(--tp-border-1); font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); max-width: 220px; }
.tp-flow-chip-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-flow-arrow { color: var(--tp-text-tertiary); font-size: var(--tp-fs-sm); }
.tp-fixture-card { border: 1px dashed color-mix(in srgb, var(--tp-text-secondary) 42%, var(--tp-border-2)); background: color-mix(in srgb, var(--tp-text-secondary) 6%, var(--tp-bg-layer-2)); border-radius: var(--tp-radius-lg); padding: 10px 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tp-flow-line-clickable { cursor: pointer; border-radius: var(--tp-radius-md); padding: 4px 6px; margin: -4px -6px; transition: background .12s ease; }
.tp-flow-line-clickable:hover { background: var(--tp-fill-hover); }
.tp-step-detail-tabs { display: flex; align-items: center; gap: 6px; border-bottom: .5px solid var(--tp-border-1); padding-bottom: 8px; margin-bottom: 10px; }
.tp-step-detail-tab { border: .5px solid transparent; background: transparent; color: var(--tp-text-secondary); padding: 4px 10px; border-radius: var(--tp-radius-md); font: inherit; font-size: var(--tp-fs-sm); font-weight: 500; cursor: pointer; }
.tp-step-detail-tab:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-step-detail-tab-active { background: var(--tp-bg-layer-2); border-color: var(--tp-border-2); color: var(--tp-text-primary); font-weight: 600; }
.tp-step-http-panel { display: flex; flex-direction: column; gap: 8px; }
.tp-step-url-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 10px; border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-1); font-size: var(--tp-fs-base); }
.tp-step-subhead { font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-text-secondary); }
.tp-step-subhead-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 2px; }
.tp-step-kv-table th, .tp-step-kv-table td { padding: 5px 8px !important; font-size: var(--tp-fs-sm) !important; }
.tp-step-pre { max-height: 320px; overflow: auto; margin: 0; font-size: var(--tp-fs-sm); line-height: 1.55; }
.tp-page-actions > .tp-select, .tp-page-actions > .tp-select-wrap { max-width: 100%; }
.tp-tabs {
  display: inline-flex; gap: 2px; align-items: center; padding: 2px; border-radius: var(--tp-radius-lg); background: color-mix(in srgb, var(--tp-text-primary) 5%, var(--tp-bg-base)); width: max-content;
  max-width: 100%; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none;
}

.tp-tabs::-webkit-scrollbar { height: 0; }
.tp-drawer-body > .tp-tabs { flex: 0 0 auto; align-self: stretch; width: auto; max-width: none; position: sticky; top: -18px; z-index: 5; padding-top: 18px; padding-bottom: 10px; background: var(--tp-bg-layer-2); }
.tp-drawer-body > .tp-tabs > .tp-tab, .tp-drawer-body > .tp-tabs > .tp-seg-item { flex: 0 0 auto; white-space: nowrap; }
.tp-content[data-tp-w="md"] .tp-deps-layout { grid-template-columns: 230px minmax(0,1fr); }
.tp-content[data-tp-w="md"] .tp-deps-catalog { position: static; }
.tp-content[data-tp-w="md"] .tp-qs-steps-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 18px; }
.tp-content[data-tp-w="md"] .tp-qs-steps-grid-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 18px; }
.tp-content[data-tp-w="md"] .tp-grid:has(> .tp-card > .tp-num) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.tp-content[data-tp-w="md"] .tp-kpis-5 { grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); }
.tp-content[data-tp-w="md"] .tp-kanban { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.tp-content[data-tp-w="md"] .tp-trace-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.tp-table-scroll > .tp-table.tp-db-result-table { min-width: 0; width: 100%; }
.tp-table.tp-db-result-table td { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-content[data-tp-w="md"] .tp-db-explorer { grid-template-columns: 188px minmax(0, 1fr); gap: 12px; }
.tp-content[data-tp-w="md"] .tp-chart-grid { grid-template-columns: 1fr; }
.tp-content[data-tp-w="md"] .tp-step-grid { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-page-actions { width: 100%; justify-content: flex-start; }
.tp-content[data-tp-w="xs"] .tp-deps-layout { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-deps-catalog { position: static; }
.tp-content[data-tp-w="xs"] .tp-deps-catalog-list { max-height: 240px; }
.tp-content[data-tp-w="xs"] .tp-deps-flow-row { grid-template-columns: 1fr; gap: 6px; }
.tp-content[data-tp-w="xs"] .tp-deps-graph { height: 420px; }
.tp-content[data-tp-w="xs"] .tp-qs-steps-grid, .tp-content[data-tp-w="xs"] .tp-qs-steps-grid-3 { grid-template-columns: 1fr; gap: 14px; }
.tp-content[data-tp-w="xs"] .tp-kpis, .tp-content[data-tp-w="xs"] .tp-kpis-5, .tp-content[data-tp-w="xs"] .tp-grid:has(> .tp-card > .tp-num) { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 10px; }
.tp-content[data-tp-w="xs"] .tp-kpis > .tp-card, .tp-content[data-tp-w="xs"] .tp-kpis-5 > .tp-card, .tp-content[data-tp-w="xs"] .tp-grid:has(> .tp-card > .tp-num) > .tp-card { padding: 10px 12px; min-width: 0; overflow: hidden; }
.tp-content[data-tp-w="xs"] .tp-kpis .tp-num, .tp-content[data-tp-w="xs"] .tp-kpis-5 .tp-num, .tp-content[data-tp-w="xs"] .tp-grid:has(> .tp-card > .tp-num) .tp-num { font-size: var(--tp-fs-lg); margin-top: 4px; white-space: nowrap; }
.tp-content[data-tp-w="xs"] .tp-kpis .tp-hint, .tp-content[data-tp-w="xs"] .tp-kpis-5 .tp-hint, .tp-content[data-tp-w="xs"] .tp-grid:has(> .tp-card > .tp-num) .tp-hint { font-size: var(--tp-fs-sm); line-height: 1.35; }
.tp-content[data-tp-w="xs"] .tp-kanban { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-trace-summary { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-rule-grid, .tp-content[data-tp-w="xs"] .tp-rule-grid-extract { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-db-explorer { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-db-form-grid { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-chart-grid, .tp-content[data-tp-w="xs"] .tp-step-grid, .tp-content[data-tp-w="xs"] .tp-dash-grid { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-kv { grid-template-columns: 74px minmax(0, 1fr); }
.tp-content[data-tp-w="xs"] .tp-table-scroll > .tp-table { min-width: 680px; }
.tp-content[data-tp-w="xs"] .tp-table-scroll > .tp-table.tp-table-fixed { min-width: 720px; }
.tp-subnav-rail { flex: 0 0 auto; padding-top: 10px; width: auto; min-width: 52px; padding: 10px 6px 14px !important; gap: 6px !important; align-items: center; overflow: visible; }
.tp-subnav-rail .tp-subnav-rail-btn { display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 32px; padding: 0; border: 0; border-radius: var(--tp-radius-md); background: transparent; color: var(--tp-text-secondary); cursor: pointer; }
.tp-subnav-rail .tp-subnav-rail-btn:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-subnav-rail .tp-subnav-rail-btn:focus-visible, .tp-subnav-rail .tp-subnav-rail-item:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: 1px; }
.tp-subnav-rail-group { display: flex; flex-direction: column; align-items: center; gap: 4px; width: 100%; padding-bottom: 6px; border-bottom: 1px solid var(--tp-border-1); }
.tp-subnav-rail-group:last-of-type { border-bottom: 0; padding-bottom: 0; }
.tp-subnav-rail-item { display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 38px; padding: 0; border: 0; border-radius: var(--tp-radius-md); background: transparent; color: var(--tp-text-secondary); cursor: pointer; transition: background .12s ease, color .12s ease; }
.tp-subnav-rail-item:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-subnav-rail-item.tp-subnav-item-active { background: var(--tp-fill-active); color: var(--tp-text-primary); }
.tp-subnav-rail-item .tp-nav-ico { width: 17px; height: 17px; }
.tp-table-frame { position: relative; max-width: 100%; }

.tp-table-scroll .tp-table thead th:first-child {
  position: sticky; left: 0; z-index: 1; box-shadow: inset -1px 0 0 var(--tp-border-1);
  z-index: 2; background: var(--tp-bg-layer-1);
}

.tp-table-scroll .tp-table tbody td:first-child {
  position: sticky; left: 0; z-index: 1; box-shadow: inset -1px 0 0 var(--tp-border-1);
  background: var(--tp-bg-layer-2);
}

.tp-table-scroll .tp-table tbody tr:hover td:first-child { background: color-mix(in srgb, var(--tp-text-primary) 3%, var(--tp-bg-layer-2)); }
.tp-table-cols-toggle { display: none; align-items: center; gap: 4px; margin-top: 6px; padding: 2px 8px; border-radius: var(--tp-radius-sm); border: .5px solid var(--tp-border-1); background: transparent; color: var(--tp-text-secondary); font: inherit; font-size: var(--tp-fs-sm); cursor: pointer; }
.tp-table-cols-toggle:hover { color: var(--tp-text-primary); background: var(--tp-fill-hover); }
.tp-table-cols-toggle-wrap { display: none; align-items: center; gap: 4px; margin-top: 6px; }
.tp-table-frame-foldable .tp-table-cols-toggle-wrap { display: inline-flex; }
.tp-table-cols-toggle-wrap .tp-table-cols-toggle { margin-top: 0; }
.tp-table-frame-foldable .tp-table-cols-toggle { display: inline-flex; }
.tp-table-frame-foldable:not(.tp-table-cols-all) .tp-table [data-tp-optional] { display: none; }
.tp-table th[data-tp-col-compact="1"], .tp-table td[data-tp-col-compact="1"] { width: 1%; white-space: nowrap; }
.tp-table[data-tp-declared="1"] th[data-tp-col-compact="1"], .tp-table[data-tp-declared="1"] td[data-tp-col-compact="1"] { width: auto; }
.tp-table th[data-tp-col-align="center"], .tp-table td[data-tp-col-align="center"] { text-align: center; }
.tp-table th[data-tp-col-align="right"], .tp-table td[data-tp-col-align="right"] { text-align: right; font-variant-numeric: tabular-nums; }
.tp-table-frame-actions .tp-table tbody td:last-child { position: sticky; right: 0; z-index: 2; background: var(--tp-bg-layer-2); background-clip: padding-box; box-shadow: inset 1px 0 0 var(--tp-border-1), -6px 0 10px -8px rgba(0, 0, 0, 0.14); }
.tp-table-frame-actions .tp-table thead th:last-child {
  position: sticky; right: 0; z-index: 2; background: var(--tp-bg-layer-2); box-shadow: inset 1px 0 0 var(--tp-border-1);
  z-index: 3; background: var(--tp-bg-layer-1);
}

.tp-table-frame-actions .tp-table tbody tr:hover td:last-child { background: color-mix(in srgb, var(--tp-text-primary) 3%, var(--tp-bg-layer-2)); }
.tp-filter-bar-head { display: none; align-items: center; justify-content: space-between; gap: 8px; width: 100%; }
.tp-filter-bar-body { display: contents; }
.tp-filter-bar-toggle { display: none; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-sm); cursor: pointer; transition: background .12s ease, border-color .12s ease; }
.tp-filter-bar-toggle:hover { background: var(--tp-fill-hover); border-color: var(--tp-border-3); }
.tp-filter-bar-caret { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-filter-bar-meta { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; flex: 0 0 auto; }
.tp-filter-bar-count { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: var(--tp-radius-pill); background: color-mix(in srgb, var(--tp-fill-primary) 11%, transparent); color: var(--tp-fill-primary); font-size: var(--tp-fs-sm); font-weight: 500; white-space: nowrap; }
.tp-filter-bar-reset { appearance: none; border: 0; background: transparent; padding: 4px 8px; border-radius: var(--tp-radius-sm); color: var(--tp-text-secondary); font: inherit; font-size: var(--tp-fs-sm); cursor: pointer; white-space: nowrap; transition: background .12s ease, color .12s ease; }
.tp-filter-bar-reset:hover { background: var(--tp-fill-hover); color: var(--tp-fill-primary); }
.tp-filter-bar-compact .tp-filter-bar-head { display: flex; }
.tp-filter-bar-compact .tp-filter-bar-toggle { display: inline-flex; }
.tp-filter-bar-compact .tp-filter-bar-body { display: none; width: 100%; flex-wrap: wrap; gap: 8px; align-items: center; }
.tp-filter-bar-compact.tp-filter-bar-open .tp-filter-bar-body { display: flex; }
.tp-filter-bar-compact .tp-filter-bar-body .tp-filter-bar-meta { display: none; }
.tp-filter-bar-compact .tp-filter-bar-body .tp-select { flex: 1 1 150px; max-width: none; }
.tp-content .tp-hint { min-width: 0; overflow-wrap: anywhere; }
.tp-content .tp-field { min-width: 0; }
.tp-content .tp-input { min-width: 0; }
.tp-content[data-tp-w="xs"] .tp-empty { padding: 24px 16px; gap: 6px; }
.tp-analysis-layout { display: grid; grid-template-columns: 260px minmax(0,1fr); gap: 16px; align-items: start; }
.tp-content[data-tp-w="xs"] .tp-analysis-layout { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-modal .tp-grid, .tp-content[data-tp-w="xs"] .tp-drawer .tp-grid, .tp-content[data-tp-w="xs"] .tp-modal .tp-db-form-grid, .tp-content[data-tp-w="xs"] .tp-drawer .tp-db-form-grid, .tp-content[data-tp-w="xs"] .tp-modal .tp-dash-grid, .tp-content[data-tp-w="xs"] .tp-drawer .tp-dash-grid { grid-template-columns: 1fr; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] { max-width: none; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] .tp-table-scroll { max-height: none; overflow: visible; padding: 0; background: none; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table { display: block; min-width: 0 !important; width: 100%; border: 0; border-collapse: separate; border-spacing: 0; background: none; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table thead { display: none; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody { display: flex; flex-direction: column; gap: 6px; background: none; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 6px; padding: 8px 10px; border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-2); }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr::after { content: ''; order: 0; flex: 0 0 100%; height: 0; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr:hover { background: var(--tp-bg-layer-2); }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td { position: static !important; display: block; width: auto !important; max-width: 100% !important; min-width: 0; padding: 0 !important; border: 0 !important; box-shadow: none !important; background: transparent !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; font-size: var(--tp-fs-base); line-height: 1.32; color: var(--tp-text-primary); }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table [data-tp-optional], .tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table td[data-tp-narrow="hidden"] { display: none !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] .tp-table-cols-toggle { display: none !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="check"] { order: -3; flex: 0 0 auto; padding-top: 1px !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-narrow="primary"] { order: -2; flex: 1 1 120px !important; min-width: 0; font-weight: 500; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-narrow="primary"] > .tp-row-title-wrap { display: block; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-narrow="primary"] > .tp-row-title-wrap > :first-child { min-width: 0; max-width: 100%; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-narrow="primary"] > .tp-row-title-wrap > :not(:first-child) { display: none !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-narrow="primary"] .tp-row-title-btn { display: flex; width: 100%; min-width: 0; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-narrow="primary"] .tp-row-title-text { display: block; flex: 1 1 auto; min-width: 0; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-narrow="primary"].tp-col-name { display: flex !important; align-items: center; gap: 6px; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td.tp-col-name > .tp-api-name { flex: 1 1 auto; min-width: 0; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td.tp-col-name .tp-api-meta { display: flex !important; flex: 0 0 auto; flex-wrap: nowrap; align-items: center; gap: 0; margin: 0; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td.tp-col-name .tp-api-source { display: none !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td.tp-col-name .tp-api-last-run { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-narrow="badge"] { order: -1; flex: 0 0 auto; overflow: visible !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-narrow="secondary"] { order: 1; flex: 0 1 auto; max-width: 48% !important; font-size: var(--tp-fs-sm) !important; color: var(--tp-text-secondary) !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-col-compact="1"] { flex: 0 0 auto; max-width: 100% !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-label]::before { display: none; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-xs-label]::before { display: inline; content: attr(data-tp-xs-label) " "; color: var(--tp-text-tertiary); }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] { order: 99; flex: 0 0 auto; margin-left: auto; display: flex !important; flex-wrap: nowrap; align-items: center; height: 32px; max-height: 32px; gap: 8px; overflow: visible !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] .tp-row-actions { width: auto; flex-wrap: nowrap; gap: 8px; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] .tp-row-actions-direct { display: none !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] .tp-row-actions-more-mobile-only { display: inline-flex; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] .tp-row-actions-menu .tp-row-actions-mobile-only { display: flex; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] .tp-row-actions-menu { min-width: 180px; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] .tp-btn, .tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] button, .tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] a[role="button"], .tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"] a.tp-btn { min-height: 44px; min-width: 44px; height: 44px; padding: 0 10px; flex: 0 0 auto; justify-content: center; white-space: nowrap; }
.tp-workbench-top-compact { align-items: center !important; gap: 6px !important; padding: 8px 10px !important; }
.tp-workbench-top-compact .tp-workbench-top-left { gap: 4px; }
.tp-workbench-top-compact .tp-workbench-top-right { gap: 4px; }
.tp-mobile-nav-sep { flex: 0 0 auto; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); user-select: none; }
.tp-mobile-nav-btn { min-width: 0; height: 40px; padding: 0 8px; border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-base); line-height: 1.2; display: inline-flex; align-items: center; justify-content: flex-start; gap: 4px; cursor: pointer; box-sizing: border-box; transition: background .12s ease, border-color .12s ease; }
.tp-mobile-module-picker { flex: 0 1 auto; max-width: 52%; font-weight: 600; background: var(--tp-bg-layer-1); }
.tp-mobile-page-picker { flex: 1 1 0; min-width: 72px; }
.tp-mobile-nav-btn:hover { background: var(--tp-fill-hover); border-color: var(--tp-border-3); }
.tp-mobile-nav-btn:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: 1px; }
.tp-mobile-nav-btn .tp-nav-ico { flex: 0 0 auto; width: 14px; height: 14px; }
.tp-mobile-nav-btn-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
.tp-mobile-nav-caret { flex: 0 0 auto; width: 11px; height: 11px; color: var(--tp-text-secondary); }
.tp-workspace-select .tp-select-trigger-icon { width: 38px; height: 40px !important; padding: 0 !important; justify-content: center; border-radius: var(--tp-radius-lg); }
.tp-workspace-select .tp-select-trigger-icon:hover { background: var(--tp-fill-hover); }
.tp-workbench-top-compact .tp-workspace-select .tp-select-wrap { min-width: 38px; max-width: 38px; }
.tp-mobile-nav-list { display: flex; flex-direction: column; gap: 2px; max-height: min(52vh, 420px); overflow-y: auto; }
.tp-mobile-nav-group { display: flex; flex-direction: column; gap: 2px; }
.tp-mobile-nav-group + .tp-mobile-nav-group { margin-top: 6px; }
.tp-mobile-nav-group-title { padding: 8px 10px 4px; font-size: var(--tp-fs-sm); font-weight: 600; letter-spacing: .02em; color: var(--tp-text-tertiary); }
.tp-mobile-nav-option { width: 100%; min-height: 44px; padding: 6px 10px; border: 0; border-radius: var(--tp-radius-lg); background: transparent; color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-base); line-height: 1.35; display: flex; align-items: center; justify-content: space-between; gap: 10px; text-align: left; cursor: pointer; transition: background .1s ease; }
.tp-mobile-nav-option:hover { background: var(--tp-fill-hover); }
.tp-mobile-nav-option:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: -1px; }
.tp-mobile-nav-option-active { background: color-mix(in srgb, var(--tp-fill-primary) 10%, transparent); font-weight: 600; }
.tp-mobile-nav-option-main { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.tp-mobile-nav-option-main .tp-nav-ico { flex: 0 0 auto; width: 16px; height: 16px; }
.tp-mobile-nav-option-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-mobile-nav-option .tp-exp-badge { flex: 0 0 auto; }
.tp-mobile-nav-check { flex: 0 0 auto; color: var(--tp-fill-primary); }
.tp-summary { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-2); }
.tp-summary-good { border-color: color-mix(in srgb, var(--tp-success-text) 30%, transparent); background: color-mix(in srgb, var(--tp-success-text) 4%, var(--tp-bg-layer-2)); }
.tp-summary-warn { border-color: color-mix(in srgb, var(--dsw-alias-state-warning-primary,var(--tp-warning-text)) 30%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warning-primary,var(--tp-warning-text)) 4%, var(--tp-bg-layer-2)); }
.tp-summary-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.tp-summary-heading { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.tp-summary-title { display: inline-flex; align-items: center; gap: 6px; font-size: var(--tp-fs-base); font-weight: 600; color: var(--tp-text-primary); }
.tp-summary-sub { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); overflow-wrap: anywhere; }
.tp-summary-metrics { display: flex; flex-wrap: wrap; gap: 8px; }
.tp-summary-metric { flex: 1 1 110px; min-width: 96px; display: flex; flex-direction: column; justify-content: center; gap: 1px; padding: 8px 10px; border: .5px solid transparent; border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); text-align: left; box-sizing: border-box; }
button.tp-summary-metric { font: inherit; color: inherit; background: var(--tp-bg-layer-1); border: .5px solid transparent; box-shadow: none; appearance: none; cursor: pointer; transition: border-color .15s ease, background-color .15s ease, box-shadow .15s ease; }
button.tp-summary-metric:hover:not(:disabled) { border-color: var(--tp-border-2); background: var(--tp-fill-hover); }
button.tp-summary-metric:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: 1px; }
button.tp-summary-metric:disabled { cursor: default; background: var(--tp-bg-layer-1); }
.tp-summary-metric-active { border-color: var(--tp-fill-primary) !important; }
.tp-summary-metric-value-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; }
.tp-summary-metric-badge { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); font-weight: 500; }
.tp-filter-chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: var(--tp-radius-pill); border: .5px solid color-mix(in srgb, var(--tp-fill-primary) 35%, transparent); background: color-mix(in srgb, var(--tp-fill-primary) 10%, var(--tp-bg-layer-1)); color: var(--tp-fill-primary); font-size: var(--tp-fs-sm); white-space: nowrap; }
.tp-filter-chip-close { border: 0; background: transparent; color: inherit; padding: 0 2px; font-size: var(--tp-fs-base); line-height: 1; cursor: pointer; border-radius: var(--tp-radius-sm); }
.tp-filter-chip-close:hover { background: color-mix(in srgb, var(--tp-fill-primary) 16%, transparent); }
.tp-summary-metrics-compact .tp-summary-metric { flex: 0 1 auto; min-width: 64px; padding: 5px 8px; }
.tp-summary-metric-value { font-size: var(--tp-fs-lg); font-weight: 600; line-height: 1.15; color: var(--tp-text-primary); font-variant-numeric: tabular-nums; }
.tp-summary-metric-label { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-summary-metric-hint { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-summary-metric-good .tp-summary-metric-value { color: var(--tp-success-text); }
.tp-summary-metric-warn .tp-summary-metric-value { color: var(--dsw-alias-state-warning-primary,var(--tp-warning-text)); }
.tp-summary-metric-bad .tp-summary-metric-value { color: var(--tp-danger-text); }
.tp-summary-metric-muted .tp-summary-metric-value { color: var(--tp-text-secondary); }
.tp-summary-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-summary-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.tp-summary-row { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: .5px solid var(--tp-border-1); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); }
.tp-summary-row-head { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.tp-summary-row-title { font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-primary); overflow-wrap: anywhere; }
.tp-check-inline { display: inline-flex; align-items: center; gap: 6px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); white-space: nowrap; cursor: pointer; }
.tp-check-inline input { margin: 0; }
.tp-major-heading {
  font-size: var(--tp-fs-lg); font-weight: 600; line-height: 1.35; color: var(--tp-text-primary); margin: 0; display: flex; align-items: center; gap: 8px;
  font-size: var(--tp-fs-lg); font-weight: 650; letter-spacing: -0.02em; line-height: 1.3;
}
.tp-content-title {
  margin: 0; font-size: var(--tp-fs-lg); font-weight: 500; line-height: 1.3; color: var(--tp-text-primary);
  font-size: var(--tp-fs-lg); font-weight: 650; letter-spacing: -0.02em; line-height: 1.3;
}

.tp-subnav .tp-exp-badge { height: 15px; padding: 0 5px; font-size: var(--tp-fs-sm); font-weight: 450; opacity: .72; background: color-mix(in srgb, var(--tp-text-secondary) 8%, transparent); color: var(--tp-text-tertiary); border: .5px solid color-mix(in srgb, var(--tp-border-2) 75%, transparent); }
.tp-card {
  border-radius: var(--tp-radius-lg); border: 1px solid var(--tp-border-1); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-sm); padding: 16px 18px; min-width: 0; position: relative; overflow: hidden;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.tp-card-accent-brand { border-top: 2px solid var(--tp-fill-primary); }
.tp-card-accent-success { border-top: 2px solid var(--tp-success-text); }
.tp-card-accent-warning { border-top: 2px solid var(--tp-warning-text); }
.tp-card-accent-danger { border-top: 2px solid var(--tp-danger-text); }
.tp-card-accent-info { border-top: 2px solid var(--tp-info-text); }
.tp-panel {
  border-radius: var(--tp-radius-lg); border: 1px solid var(--tp-border-1); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-sm); overflow: visible;
  min-width: 0; max-width: 100%; box-sizing: border-box;
  transition: border-color .15s ease, box-shadow .15s ease;
}

.tp-card:hover { border-color: color-mix(in srgb, var(--tp-border-3) 70%, var(--tp-fill-primary)); box-shadow: var(--tp-shadow-md); }
.tp-table tbody tr { transition: background .1s ease; }
.tp-select-option-focused { background: var(--tp-fill-hover); }
.tp-select-wrap.tp-select { border: 0 !important; padding: 0 !important; height: auto !important; background: transparent !important; box-shadow: none !important; }
.tp-workbench-top .tp-btn-sm { height: 32px; padding: 0 12px; }
.tp-skeleton-wrap { padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.tp-skeleton-bar { height: 12px; border-radius: var(--tp-radius-sm); background: linear-gradient(90deg, var(--tp-bg-layer-1) 25%, color-mix(in srgb, var(--tp-border-1) 75%, var(--tp-bg-layer-1)) 50%, var(--tp-bg-layer-1) 75%); background-size: 200% 100%; animation: tp-shimmer 1.4s ease infinite; }
.tp-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
.tp-toast-host { position: fixed; right: 20px; bottom: 20px; z-index: 9999; display: flex; flex-direction: column; gap: 8px; pointer-events: none; max-width: min(360px, calc(100vw - 32px)); }
.tp-toast-item { pointer-events: auto; display: flex; align-items: center; gap: 9px; padding: 10px 13px; border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); color: var(--tp-text-primary); box-shadow: var(--tp-shadow-md); font-size: var(--tp-fs-base); line-height: 1.45; animation: tpToastIn .16s cubic-bezier(.16,1,.3,1); }
.tp-toast-item-success { border-color: var(--tp-success-border); }
.tp-toast-item-error { border-color: var(--tp-danger-border); }
.tp-toast-dot { width: 7px; height: 7px; border-radius: var(--tp-radius-pill); flex: 0 0 auto; background: var(--tp-fill-primary); }
.tp-toast-item-success .tp-toast-dot { background: var(--tp-success-text); }
.tp-toast-item-error .tp-toast-dot { background: var(--tp-danger-text); }
.tp-toast-text { flex: 1 1 auto; min-width: 0; word-break: break-word; }
.tp-toast-close { border: 0; background: transparent; color: var(--tp-text-tertiary); cursor: pointer; font-size: var(--tp-fs-md); line-height: 1; padding: 2px 4px; border-radius: var(--tp-radius-sm); transition: background .1s ease, color .1s ease; }
.tp-toast-close:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-action-menu-wrap { position: relative; display: inline-flex; }
.tp-action-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 60; min-width: 180px; padding: 4px; border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-md); display: flex; flex-direction: column; gap: 2px; }
.tp-action-menu-up { top: auto; bottom: calc(100% + 4px); }
.tp-batch-bar { position: sticky; top: 0; z-index: 20; min-height: 44px; padding: 6px 12px; margin-bottom: 8px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-1); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-batch-count { font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-text-primary); margin-right: 4px; }
.tp-batch-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex: 1 1 auto; min-width: 0; }
.tp-th-sort { appearance: none; border: 0; background: transparent; padding: 0; font: inherit; font-weight: inherit; color: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.tp-th-sort:hover, .tp-th-sort-active { color: var(--tp-text-primary); }
.tp-th-sort-ico { font-size: var(--tp-fs-sm); opacity: .7; }
.tp-query-bar { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px; border-bottom: .5px solid var(--tp-border-1); background: var(--tp-bg-layer-1); }
.tp-query-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.tp-query-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.tp-query-chip { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px; border-radius: var(--tp-radius-pill); background: var(--tp-fill-subtle); color: var(--tp-text-primary); font-size: var(--tp-fs-sm); }
.tp-query-chip-del { appearance: none; border: 0; background: transparent; color: var(--tp-text-secondary); cursor: pointer; padding: 0; font-size: var(--tp-fs-sm); line-height: 1; }
.tp-split-workbench { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px; align-items: start; }
.tp-split-pane { min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.tp-split-pane-resp { position: sticky; top: 0; min-width: 0; }
.tp-resp-picks { border: .5px solid var(--tp-border-1); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
.tp-resp-picks-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--tp-fs-sm); font-weight: 500; color: var(--tp-text-secondary); }
.tp-resp-picks-list { display: flex; flex-direction: column; gap: 4px; max-height: 190px; overflow-y: auto; }
.tp-resp-pick-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 6px; border-radius: var(--tp-radius-sm); background: var(--tp-bg-layer-2); border: .5px solid var(--tp-border-1); font-size: var(--tp-fs-sm); }
.tp-resp-pick-meta { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 1 auto; overflow: hidden; }
.tp-resp-pick-path { font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-weight: 500; color: var(--tp-text-primary); white-space: nowrap; }
.tp-resp-pick-val { color: var(--tp-text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.tp-resp-pick-actions { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }
.tp-sql-workbench { display: grid; grid-template-columns: 256px minmax(0, 1fr); gap: 14px; align-items: start; }
.tp-sql-sidebar { min-width: 0; border: .5px solid var(--tp-border-1); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-2); padding: 10px; display: flex; flex-direction: column; gap: 8px; max-height: calc(100vh - 210px); overflow-y: auto; }
.tp-sql-sidebar-tabs { display: flex; gap: 4px; padding: 2px; border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); }
.tp-sql-sidebar-tab { flex: 1 1 0; border: 0; background: transparent; padding: 5px 8px; border-radius: var(--tp-radius-sm); font: inherit; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); cursor: pointer; text-align: center; }
.tp-sql-sidebar-tab.is-active { background: var(--tp-bg-layer-2); color: var(--tp-text-primary); font-weight: 500; box-shadow: var(--tp-shadow-sm); }
.tp-sql-tree-list { display: flex; flex-direction: column; gap: 3px; }
.tp-sql-tree-list > div > div { min-width: 0; }
.tp-sql-tree-item { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 5px 7px; border-radius: var(--tp-radius-md); font-size: var(--tp-fs-sm); color: var(--tp-text-primary); cursor: pointer; border: 0; background: transparent; flex: 1 1 auto; min-width: 0; text-align: left; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.tp-sql-tree-item:hover { background: var(--tp-fill-hover); }
.tp-sql-tree-item.is-open { background: color-mix(in srgb, var(--tp-fill-primary) 8%, transparent); }
.tp-sql-tree-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1 1 auto; }
.tp-sql-tree-cols { margin: 2px 0 4px 10px; padding-left: 8px; border-left: 1px solid var(--tp-border-1); display: flex; flex-direction: column; gap: 2px; }
.tp-sql-tree-col { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 3px 6px; border-radius: var(--tp-radius-sm); border: 0; background: transparent; cursor: pointer; font-size: var(--tp-fs-sm); text-align: left; width: 100%; color: var(--tp-text-secondary); font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.tp-sql-tree-col:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-sql-main { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.tp-device-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 360px), 1fr)); }
.tp-device-preview-card { display: flex; gap: 14px; align-items: flex-start; min-width: 0; }
.tp-device-preview-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.tp-device-preview-info strong, .tp-device-preview-info .tp-mono { overflow-wrap: anywhere; word-break: break-word; min-width: 0; }
.tp-phone-bezel { display: flex; flex-direction: column; align-items: center; background: var(--tp-device-frame); border: 1px solid rgba(255,255,255,.12); box-shadow: var(--tp-shadow-sm); box-sizing: border-box; }
.tp-phone-bezel.is-compact { width: 92px; flex: 0 0 92px; border-radius: var(--tp-radius-lg); padding: 6px 4px 5px; }
.tp-phone-bezel.is-workbench { width: 100%; max-width: 360px; margin: 0 auto; border-radius: var(--tp-radius-lg); padding: 12px 8px 10px; }
.tp-phone-notch { display: flex; align-items: center; justify-content: center; height: 10px; margin-bottom: 4px; }
.tp-phone-bezel.is-workbench .tp-phone-notch { height: 14px; margin-bottom: 6px; }
.tp-phone-speaker { width: 34px; height: 3px; border-radius: var(--tp-radius-pill); background: rgba(255,255,255,.22); }
.tp-phone-bezel.is-workbench .tp-phone-speaker { width: 48px; height: 4px; }
.tp-phone-screen { width: 100%; background: var(--tp-device-screen); border-radius: var(--tp-radius-md); overflow: hidden; display: flex; align-items: center; justify-content: center; }
.tp-phone-bezel.is-workbench .tp-phone-screen { border-radius: var(--tp-radius-lg); }
.tp-phone-img { width: 100%; height: auto; display: block; object-fit: contain; user-select: none; }
.tp-phone-bezel.is-compact .tp-phone-img { max-height: 168px; }
.tp-phone-bezel.is-workbench .tp-phone-img { max-height: 640px; }
.tp-phone-img.is-interactive { cursor: crosshair; touch-action: none; }
.tp-phone-placeholder { width: 100%; aspect-ratio: 9 / 15; display: flex; align-items: center; justify-content: center; padding: 8px 6px; text-align: center; font-size: var(--tp-fs-sm); line-height: 1.35; color: rgba(255,255,255,.72); box-sizing: border-box; overflow: hidden; overflow-wrap: anywhere; }
.tp-phone-chin { display: flex; align-items: center; justify-content: center; height: 8px; margin-top: 4px; }
.tp-phone-bezel.is-workbench .tp-phone-chin { height: 12px; margin-top: 6px; }
.tp-phone-homebar { width: 38px; height: 3px; border-radius: var(--tp-radius-pill); background: rgba(255,255,255,.24); }
.tp-phone-bezel.is-workbench .tp-phone-homebar { width: 72px; height: 4px; }
.tp-error-card { max-width: 560px; margin: 24px auto; padding: 20px; border: 1px solid var(--tp-danger-border); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-2); color: var(--tp-text-primary); box-sizing: border-box; }
.tp-error-card-app { margin: 40px auto; }
.tp-error-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.tp-error-card-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: var(--tp-radius-pill); background: var(--tp-danger-fill); color: var(--tp-danger-text); font-size: var(--tp-fs-sm); font-weight: 600; }
.tp-error-card-code { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); background: var(--tp-fill-subtle); padding: 2px 8px; border-radius: var(--tp-radius-sm); word-break: break-all; }
.tp-error-card-title { margin: 0 0 6px; font-size: var(--tp-fs-md); font-weight: 600; color: var(--tp-text-primary); }
.tp-error-card-desc { margin: 0 0 16px; font-size: var(--tp-fs-base); line-height: 1.5; color: var(--tp-text-secondary); }
.tp-error-card-actions { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width:560px) {
  .tp-form-2col { grid-template-columns: minmax(0,1fr); }
}
@keyframes tp-flash { 0% { box-shadow:0 0 0 3px color-mix(in srgb, var(--tp-fill-primary) 45%, transparent); } 70% { box-shadow:0 0 0 3px color-mix(in srgb, var(--tp-fill-primary) 18%, transparent); } 100% { box-shadow:0 0 0 0 transparent; } }
@media (max-width: 980px) {
  .tp-chart-grid { grid-template-columns: 1fr; }
  .tp-drawer, .tp-drawer-wide, .tp-drawer-flow { width: 100vw; }
  .tp-step-grid { grid-template-columns: 1fr; }
  .tp-deps-layout { grid-template-columns: 1fr; }
  .tp-deps-catalog { position: static; }
  .tp-deps-graph { height: 420px; }
  .tp-deps-flow-row { grid-template-columns: 1fr; }
}
@container tp-top (max-width: 820px) {
  .tp-topnav-item { padding: 0 7px !important; font-size: var(--tp-fs-base) !important; gap: 4px; }
}
@container tp-top (max-width: 640px) {
  .tp-topnav-item:not(.tp-topnav-item-active) .tp-topnav-label { display: none; }
  .tp-topnav-item-active { background: var(--tp-bg-layer-2); border: .5px solid var(--tp-border-2); }
}
@media (max-width: 1240px) {
  .tp-kpis-5 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 1100px) {
  .tp-page-head { flex-wrap: wrap; }
  .tp-page-actions { flex-wrap: wrap; }
}
@media (max-width:1180px) {
  .tp-kanban { grid-template-columns: repeat(2, minmax(0,1fr)); }
}
@media (max-width:1180px) {
  .tp-trace-summary { grid-template-columns: repeat(2,minmax(0,1fr)); }
}
@media (max-width: 1020px) {
  .tp-qs-steps-grid, .tp-qs-steps-grid-3 { grid-template-columns: 1fr; }
}
@media (max-width: 900px) {
  .tp-rule-grid, .tp-rule-grid-extract { grid-template-columns: 1fr 1fr; }
}
@keyframes tpDrawerIn { from { transform:translateX(28px); opacity:.65; } to { transform:translateX(0); opacity:1; } }
@keyframes tpModalIn { from { transform:scale(.97); opacity:.7; } to { transform:scale(1); opacity:1; } }
@keyframes tpToastIn { from { transform:translateY(8px); opacity:0; } to { transform:translateY(0); opacity:1; } }
@media (max-width: 640px) {
  .tp-db-form-grid, .tp-modal .tp-grid, .tp-modal .tp-db-form-grid, .tp-modal .tp-dash-grid { grid-template-columns: 1fr; }
}
@media (max-width: 960px) {
  .tp-db-explorer { grid-template-columns: 1fr; }
}
@media (max-width: 720px) {
  .tp-modal { width: 100%; max-height: calc(100vh - 24px); }
  .tp-drawer-body, .tp-drawer-head, .tp-drawer-foot { padding-left: 16px; padding-right: 16px; }
  .tp-modal-mask { padding: 12px; }
  .tp-modal-head, .tp-modal-body, .tp-modal-foot { padding-left: 16px; padding-right: 16px; }
}
@media (max-width: 360px) {
  .tp-defect-fields { grid-template-columns: minmax(0,1fr); gap: 2px 0; }
  .tp-defect-fields dt { margin-top: 8px; }
  .tp-defect-fields dt:first-child { margin-top: 0; }
  .tp-defect-fields dd { margin: 0 0 6px; }
}
@keyframes tp-shimmer { 0% { background-position:200% 0; } 100% { background-position:-200% 0; } }
@media (max-width: 960px) {
  .tp-split-workbench { grid-template-columns: minmax(0, 1fr); }
  .tp-split-pane-resp { position: static; }
}
@media (max-width: 1180px) and (min-width: 901px) {
  .tp-sql-workbench { grid-template-columns: 220px minmax(0, 1fr); gap: 12px; }
}
@media (max-width: 900px) {
  .tp-sql-workbench { grid-template-columns: minmax(0, 1fr); }
  .tp-sql-sidebar { max-height: 260px; }
}
@media (max-width: 640px) {
  .tp-device-preview-card { flex-direction: column; align-items: stretch; }
  .tp-phone-bezel.is-compact { align-self: center; }
}

/* ---------- 宿主冲突告警（顶栏下方通栏，不随页面切换卸载） ---------- */
.tp-host-conflict { flex: 0 0 auto; display: flex; align-items: flex-start; gap: 10px; padding: 9px 20px; min-width: 0; max-width: 100%; box-sizing: border-box; border-bottom: 1px solid color-mix(in srgb, var(--tp-danger-text) 26%, transparent); background: color-mix(in srgb, var(--tp-danger-text) 8%, var(--tp-bg-base)); color: var(--tp-text-primary); font-size: var(--tp-fs-base); line-height: 1.55; }
.tp-host-conflict-icon { flex: 0 0 auto; margin-top: 2px; color: var(--tp-danger-text); }
.tp-host-conflict-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.tp-host-conflict-title { font-size: var(--tp-fs-base); font-weight: 600; color: var(--tp-danger-text); overflow-wrap: anywhere; }
.tp-host-conflict-detail { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); overflow-wrap: anywhere; word-break: break-word; }
.tp-host-conflict-detail strong { font-weight: 600; color: var(--tp-text-primary); font-variant-numeric: tabular-nums; }
.tp-host-conflict-close { flex: 0 0 auto; appearance: none; border: 0; padding: 0; width: 28px; height: 28px; border-radius: var(--tp-radius-md); background: transparent; color: var(--tp-text-secondary); font-size: var(--tp-fs-lg); line-height: 1; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
.tp-host-conflict-close:hover { background: color-mix(in srgb, var(--tp-text-primary) 8%, transparent); color: var(--tp-text-primary); }
.tp-host-conflict-close:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: 1px; }
@media (max-width: 720px) {
  .tp-host-conflict { padding: 8px 12px; gap: 8px; }
}

/* ---------- 恢复后缺失凭据：逐条直达入口（窄屏自动换行不溢出） ---------- */
.tp-cred-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.tp-cred-item { display: flex; align-items: center; justify-content: space-between; gap: 8px 10px; flex-wrap: wrap; min-width: 0; padding: 7px 10px; border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); }
.tp-cred-main { flex: 1 1 170px; min-width: 0; display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
.tp-cred-kind { flex: 0 0 auto; font-size: var(--tp-fs-sm); padding: 1px 7px; border-radius: var(--tp-radius-pill); border: 1px solid color-mix(in srgb, var(--tp-warning-text) 35%, transparent); background: color-mix(in srgb, var(--tp-warning-text) 12%, transparent); color: color-mix(in srgb, var(--tp-warning-text) 76%, var(--tp-text-primary)); }
.tp-cred-name { min-width: 0; font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-primary); overflow-wrap: anywhere; word-break: break-word; }
.tp-cred-id { min-width: 0; overflow-wrap: anywhere; word-break: break-all; }
.tp-cred-action { flex: 0 0 auto; }

/* ---------- 功能测试核心交互原语（实体引用 / 标签输入 / 极简表格标题 / 抽屉分栏底栏 / 折叠节） ---------- */
.tp-entity-ref { display: inline-flex; align-items: baseline; gap: 5px; max-width: 100%; min-width: 0; vertical-align: middle; }
.tp-entity-ref-name { color: var(--tp-text-primary); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.tp-entity-ref-id { color: var(--tp-text-tertiary); font-size: var(--tp-fs-sm); flex: 0 0 auto; }
.tp-entity-ref-empty { color: var(--tp-text-tertiary); }
.tp-entity-ref-link { appearance: none; border: 0; background: transparent; padding: 1px 4px; margin: -1px -4px; border-radius: var(--tp-radius-sm); font: inherit; text-align: left; cursor: pointer; transition: background .12s ease; }
.tp-entity-ref-link:hover { background: var(--tp-fill-hover); }
.tp-entity-ref-link:hover .tp-entity-ref-name { color: var(--tp-fill-primary); text-decoration: underline; }

.tp-row-title-wrap { display: flex; flex-direction: column; gap: 4px; min-width: 0; max-width: 100%; }
.tp-row-title-btn { appearance: none; border: 0; background: transparent; padding: 0; margin: 0; font: inherit; font-weight: 500; color: var(--tp-text-primary); text-align: left; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; max-width: 100%; min-width: 0; }
.tp-row-title-btn:hover { color: var(--tp-fill-primary); }
.tp-row-title-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.tp-row-sub-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); line-height: 1.4; }
.tp-row-sub-clamp { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; min-width: 0; }

.tp-tag-input { display: flex; flex-direction: column; gap: 8px; }
.tp-tag-input-list { display: flex; flex-wrap: wrap; gap: 6px; }
.tp-tag-chip { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; padding: 3px 8px; border-radius: var(--tp-radius-pill); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-1); color: var(--tp-text-primary); font-size: var(--tp-fs-sm); line-height: 1.35; }
.tp-tag-chip-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 320px; }
.tp-tag-chip-remove { appearance: none; border: 0; background: transparent; color: var(--tp-text-tertiary); cursor: pointer; padding: 0 2px; font-size: var(--tp-fs-md); line-height: 1; border-radius: var(--tp-radius-sm); }
.tp-tag-chip-remove:hover { color: var(--tp-danger-text); background: color-mix(in srgb, var(--tp-danger-text) 10%, transparent); }
.tp-tag-input-row { display: flex; align-items: center; gap: 6px; }
.tp-tag-input-row .tp-input { flex: 1 1 auto; min-width: 0; }

.tp-drawer-nav { display: inline-flex; align-items: center; gap: 4px; }
.tp-drawer-nav-pos { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); padding: 0 4px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tp-drawer-foot-split { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; width: 100%; flex-wrap: wrap; }
.tp-drawer-foot-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tp-drawer-meta-bar { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; padding: 8px 12px; border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-1); font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-drawer-text-block { margin: 0; font-size: var(--tp-fs-base); line-height: 1.65; color: var(--tp-text-primary); white-space: pre-wrap; word-break: break-word; }

.tp-callout { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: var(--tp-radius-md); font-size: var(--tp-fs-sm); line-height: 1.55; }
.tp-callout-info { border: .5px solid color-mix(in srgb, var(--tp-fill-primary) 30%, transparent); background: color-mix(in srgb, var(--tp-fill-primary) 7%, var(--tp-bg-base)); color: var(--tp-text-primary); }
.tp-callout-warn { border: .5px solid color-mix(in srgb, var(--tp-warning-text) 35%, transparent); background: color-mix(in srgb, var(--tp-warning-text) 10%, var(--tp-bg-base)); color: var(--tp-text-primary); }
.tp-callout-success { border: .5px solid color-mix(in srgb, var(--tp-success-text) 35%, transparent); background: color-mix(in srgb, var(--tp-success-text) 9%, var(--tp-bg-base)); color: var(--tp-text-primary); }
.tp-callout-danger { border: .5px solid color-mix(in srgb, var(--tp-danger-text) 35%, transparent); background: color-mix(in srgb, var(--tp-danger-text) 9%, var(--tp-bg-base)); color: var(--tp-text-primary); }

/* ---------- 待澄清事项结构化选项确认体验 ---------- */
.tp-clar-summary-chip { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 2px 8px; border-radius: var(--tp-radius-pill); border: .5px solid color-mix(in srgb, var(--tp-success-text) 30%, transparent); background: color-mix(in srgb, var(--tp-success-text) 10%, var(--tp-bg-base)); color: var(--tp-success-text); font-size: var(--tp-fs-sm); line-height: 1.35; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-clar-opt-badge { display: inline-flex; align-items: center; padding: 1px 7px; border-radius: var(--tp-radius-pill); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-1); color: var(--tp-text-secondary); font-size: var(--tp-fs-sm); white-space: nowrap; }
.tp-clar-option-list { display: flex; flex-direction: column; gap: 8px; }
.tp-clar-option { display: flex; align-items: flex-start; gap: 10px; width: 100%; padding: 11px 13px; border-radius: var(--tp-radius-md); border: 1px solid var(--tp-border-2); background: var(--tp-bg-layer-1); color: var(--tp-text-primary); font: inherit; text-align: left; cursor: pointer; transition: border-color .14s ease, background .14s ease, box-shadow .14s ease; }
.tp-clar-option:hover { border-color: color-mix(in srgb, var(--tp-fill-primary) 55%, var(--tp-border-2)); background: var(--tp-bg-layer-2); }
.tp-clar-option-selected { border-color: var(--tp-fill-primary); background: color-mix(in srgb, var(--tp-fill-primary) 8%, var(--tp-bg-base)); }
.tp-clar-option-radio { flex: 0 0 auto; width: 16px; height: 16px; margin-top: 2px; border-radius: 50%; border: 1.5px solid var(--tp-border-3); display: inline-flex; align-items: center; justify-content: center; background: var(--tp-bg-base); transition: border-color .14s ease; }
.tp-clar-option-selected .tp-clar-option-radio { border-color: var(--tp-fill-primary); }
.tp-clar-option-radio-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tp-fill-primary); }
.tp-clar-option-body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.tp-clar-option-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tp-clar-option-label { font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-primary); word-break: break-word; }
.tp-clar-option-rec { font-size: var(--tp-fs-sm); padding: 1px 6px; border-radius: var(--tp-radius-pill); background: color-mix(in srgb, var(--tp-success-text) 14%, transparent); color: var(--tp-success-text); font-weight: 500; }
.tp-clar-option-desc { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); line-height: 1.5; word-break: break-word; }
.tp-clar-resolved-box { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; border-radius: var(--tp-radius-lg); border: 1px solid color-mix(in srgb, var(--tp-success-text) 35%, transparent); background: color-mix(in srgb, var(--tp-success-text) 8%, var(--tp-bg-base)); }
.tp-clar-resolved-title { font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-success-text); }
.tp-clar-resolved-val { font-size: var(--tp-fs-base); font-weight: 500; color: var(--tp-text-primary); white-space: pre-wrap; word-break: break-word; }

.tp-option-editor { display: flex; flex-direction: column; gap: 8px; }
.tp-option-editor-row { display: flex; flex-direction: column; gap: 6px; padding: 10px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-1); }
.tp-option-editor-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tp-option-editor-top .tp-input { flex: 1 1 180px; min-width: 0; }

/* ---------- 折叠手风琴与结构化步骤编辑器 ---------- */
.tp-accordion { display: flex; flex-direction: column; gap: 8px; }
.tp-accordion-item { border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-base); overflow: hidden; }
.tp-accordion-head { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border: 0; background: var(--tp-bg-layer-1); color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-base); font-weight: 500; cursor: pointer; text-align: left; }
.tp-accordion-head:hover { background: var(--tp-fill-hover); }
.tp-accordion-meta { display: inline-flex; align-items: center; gap: 6px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); font-weight: 400; }
.tp-accordion-body { padding: 12px; display: flex; flex-direction: column; gap: 10px; border-top: .5px solid var(--tp-border-1); }

.tp-steps-editor { display: flex; flex-direction: column; gap: 8px; }
.tp-step-edit-row { display: grid; grid-template-columns: 28px minmax(0, 1fr) minmax(0, 1fr) auto; gap: 8px; align-items: start; padding: 8px 10px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-1); }
.tp-step-edit-seq { font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-text-tertiary); padding-top: 7px; text-align: center; }
.tp-step-edit-ops { display: flex; flex-direction: column; gap: 4px; }
@media (max-width: 640px) {
  .tp-step-edit-row { grid-template-columns: minmax(0, 1fr); }
  .tp-step-edit-ops { flex-direction: row; }
}

/* ---------- 通用语义辅助类与折叠扩展区 ---------- */
.tp-text-secondary { color: var(--tp-text-secondary); }
.tp-text-muted { color: var(--tp-text-tertiary); }
.tp-text-success { color: var(--tp-success-text); }
.tp-text-warn { color: var(--tp-warning-text); }
.tp-text-danger { color: var(--tp-danger-text); }
.tp-text-xs { font-size: var(--tp-fs-sm); }
.tp-text-sm { font-size: var(--tp-fs-sm); }
.tp-more-fields { border: .5px solid var(--tp-border-1); border-radius: var(--tp-radius-md); padding: 10px 12px; background: var(--tp-bg-layer-1); }
.tp-more-fields > summary { cursor: pointer; font-size: var(--tp-fs-sm); font-weight: 500; color: var(--tp-text-secondary); user-select: none; list-style: none; display: flex; align-items: center; gap: 6px; }
.tp-more-fields > summary::-webkit-details-marker { display: none; }
.tp-more-fields > summary::before { content: '▸'; font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); transition: transform .14s ease; }
.tp-more-fields[open] > summary::before { transform: rotate(90deg); }
.tp-more-fields[open] > summary { margin-bottom: 10px; color: var(--tp-text-primary); }

/* ---------- 模块收敛样式（选项卡 / 指南卡 / 概览磁贴 / 面包屑 / SQL 补全 / 拖拽区） ---------- */
.tp-badge-rejected { border-color: var(--tp-danger-border); background: var(--tp-danger-fill); color: var(--tp-danger-text); }
.tp-divider-top { border-top: .5px solid var(--tp-border-1); padding-top: 10px; }
.tp-surface-box { border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); padding: 10px 12px; }
.tp-option-card { display: flex; align-items: flex-start; gap: 10px; width: 100%; text-align: left; padding: 10px 12px; border-radius: var(--tp-radius-md); border: 1px solid var(--tp-border-2); background: transparent; color: inherit; cursor: pointer; font: inherit; transition: border-color .13s ease, background .13s ease; }
.tp-option-card:hover:not(:disabled) { border-color: color-mix(in srgb, var(--tp-fill-primary) 45%, var(--tp-border-2)); background: var(--tp-fill-hover); }
.tp-option-card-active { border-color: var(--tp-fill-primary); background: color-mix(in srgb, var(--tp-fill-primary) 7%, transparent); }
.tp-option-card:disabled { cursor: default; opacity: .7; }
.tp-option-dot { flex: 0 0 auto; width: 14px; height: 14px; margin-top: 2px; border-radius: 50%; border: 1.5px solid var(--tp-border-3); display: inline-flex; align-items: center; justify-content: center; transition: border-color .13s ease; }
.tp-option-card-active .tp-option-dot { border-color: var(--tp-fill-primary); }
.tp-option-dot-inner { width: 7px; height: 7px; border-radius: 50%; background: var(--tp-fill-primary); }
.tp-guide-grid { padding: 16px 18px; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 14px; }
.tp-guide-card { border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.tp-guide-card-head { display: flex; align-items: center; gap: 8px; }
.tp-guide-card-title { margin: 0; font-size: var(--tp-fs-md); font-weight: 600; color: var(--tp-text-primary); }
.tp-guide-card-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; font-size: var(--tp-fs-base); line-height: 1.65; color: var(--tp-text-secondary); }
.tp-metric-tile { border: .5px solid var(--tp-border-2); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); padding: 10px 14px; display: flex; align-items: center; justify-content: space-between; cursor: pointer; font: inherit; text-align: left; color: inherit; transition: border-color .13s ease, background .13s ease; }
.tp-metric-tile:hover { border-color: var(--tp-border-3); background: var(--tp-fill-hover); }
.tp-metric-tile-label { font-size: var(--tp-fs-base); color: var(--tp-text-secondary); }
.tp-metric-tile-val { font-size: var(--tp-fs-md); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--tp-text-primary); }
.tp-metric-tile-val-accent { color: var(--tp-fill-primary); }
.tp-run-mini-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-1); background: var(--tp-bg-layer-1); font: inherit; font-size: var(--tp-fs-sm); cursor: pointer; text-align: left; width: 100%; color: inherit; transition: border-color .13s ease, background .13s ease; }
.tp-run-mini-row:hover { border-color: var(--tp-border-3); background: var(--tp-fill-hover); }
.tp-breadcrumb { display: flex; align-items: center; gap: 6px; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); flex-wrap: wrap; }
.tp-breadcrumb-btn { border: 0; background: transparent; padding: 0; color: inherit; font: inherit; cursor: pointer; }
.tp-breadcrumb-btn:hover { color: var(--tp-fill-primary); text-decoration: underline; }
.tp-breadcrumb-cur { color: var(--tp-text-primary); }
.tp-dropzone { border: 1px dashed var(--tp-border-3); border-radius: var(--tp-radius-lg); background: var(--tp-bg-layer-1); padding: 18px 16px; text-align: center; cursor: pointer; transition: border-color .13s ease, background .13s ease; }
.tp-dropzone:hover { border-color: var(--tp-fill-primary); }
.tp-dropzone-error { border-color: var(--tp-danger-text); }
.tp-sql-completion { position: fixed; overflow-y: auto; z-index: 900; padding: 4px; border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-md); }
.tp-sql-completion-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: var(--tp-radius-md); background: transparent; color: var(--tp-text-primary); font: inherit; text-align: left; cursor: pointer; transition: background .1s ease; }
.tp-sql-completion-item:hover { background: var(--tp-fill-hover); }
.tp-sql-completion-item-active { background: color-mix(in srgb, var(--tp-fill-primary) 12%, transparent); }
.tp-sql-completion-foot { margin-top: 2px; padding: 6px 8px 2px; border-top: .5px solid var(--tp-border-1); font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-hidden-alert-panel { border-color: var(--tp-warning-border); }
.tp-settings-brand { font-size: var(--tp-fs-md); font-weight: 600; color: var(--tp-text-primary); }
.tp-settings-card-title { font-size: var(--tp-fs-base); font-weight: 600; color: var(--tp-text-primary); }
.tp-dirty-pill { display: inline-flex; align-items: center; margin-left: 8px; height: 18px; padding: 0 7px; border-radius: var(--tp-radius-pill); background: var(--tp-warning-fill); border: .5px solid var(--tp-warning-border); color: var(--tp-warning-text); font-size: var(--tp-fs-sm); font-weight: 500; vertical-align: middle; }

/* #244 缺陷列表窄屏：标题独占主行并可点击展开，桌面快捷动作在窄屏收进「更多」。 */
.tp-defect-title-toggle { display: flex; align-items: flex-start; gap: 4px; width: 100%; padding: 0; border: 0; border-radius: var(--tp-radius-sm); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.tp-defect-title-toggle:hover { color: var(--tp-fill-primary); }
.tp-defect-title-toggle:focus-visible { outline: 2px solid var(--tp-fill-primary); outline-offset: 2px; }
.tp-defect-title-toggle .tp-clamp-2 { min-width: 0; }
.tp-defect-title-toggle::after { content: '⌄'; display: none; flex: 0 0 auto; margin-left: auto; color: var(--tp-text-tertiary); font-size: var(--tp-fs-sm); line-height: 1.45; transition: transform .15s ease; }
.tp-defect-title-toggle[aria-expanded="true"]::after { transform: rotate(180deg); }
.tp-row-actions-mobile-only, .tp-row-actions-more-mobile-only { display: none; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list tbody > tr { gap: 4px 2px; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list tbody > tr::after { display: none; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list tbody > tr > td.tp-defect-title-cell { flex: 1 1 calc(100% - 32px) !important; white-space: normal !important; overflow: visible !important; text-overflow: clip !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list .tp-defect-title-toggle { white-space: normal; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list .tp-defect-title-toggle .tp-clamp-2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; overflow-wrap: anywhere; line-height: 1.45; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list .tp-defect-title-toggle[aria-expanded="true"] .tp-clamp-2 { display: block; -webkit-line-clamp: unset; overflow: visible; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list .tp-defect-title-toggle::after { display: inline-flex; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list tbody > tr > td[data-tp-cell="actions"] .tp-row-actions-direct { display: none !important; }
.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list tbody > tr > td[data-tp-cell="actions"] .tp-row-actions-menu .tp-row-actions-mobile-only { display: flex; }
.tp-row-actions-menu-mobile .tp-row-actions-mobile-only { display: flex; }
.tp-row-actions-menu-mobile { min-width: 180px; }

/* #164 压测记录对比：自选当前/基线运行，并叠加逐秒曲线。 */
.tp-compare-selectors { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: end; }
.tp-compare-selectors .tp-field { min-width: 0; }
.tp-compare-charts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.tp-compare-chart-panel { min-width: 0; }
.tp-compare-chart-panel .tp-panel-head { margin-bottom: 2px; }
.tp-compare-legend { display: flex; align-items: center; gap: 14px; padding: 2px 16px 0; font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); }
.tp-compare-legend > span { display: inline-flex; align-items: center; gap: 5px; }
.tp-compare-dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; }
.tp-compare-dot-baseline { background: var(--tp-info-text); }
.tp-compare-dot-current { background: var(--tp-fill-primary); }
.tp-compare-chart { display: block; width: 100%; height: auto; padding: 6px 10px 4px; overflow: visible; }
.tp-compare-axis { stroke: var(--tp-border-3); stroke-width: 1; }
.tp-compare-axis-label { fill: var(--tp-text-secondary); font-size: 12px; }
.tp-compare-line { fill: none; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.tp-compare-line-baseline { stroke: var(--tp-info-text); stroke-dasharray: 5 4; }
.tp-compare-line-current { stroke: var(--tp-fill-primary); }
.tp-compare-point-baseline { fill: var(--tp-info-text); stroke: var(--tp-bg-layer-2); stroke-width: 1; }
.tp-compare-point-current { fill: var(--tp-fill-primary); stroke: var(--tp-bg-layer-2); stroke-width: 1; }
.tp-compare-table-wrap { overflow-x: auto; max-width: 100%; }
.tp-compare-table-wrap .tp-table { min-width: 480px; }
@media (max-width: 640px) {
  .tp-compare-selectors, .tp-compare-charts { grid-template-columns: 1fr; }
}

/* ---------- 全局命令面板 / 实时运行胶囊 ---------- */
.tp-cmd-trigger { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 9px; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-1); color: var(--tp-text-secondary); font: inherit; font-size: var(--tp-fs-sm); cursor: pointer; flex: 0 0 auto; white-space: nowrap; transition: border-color .12s ease, background .12s ease, color .12s ease; }
.tp-cmd-trigger:hover { border-color: var(--tp-border-3); background: var(--tp-fill-hover); color: var(--tp-text-primary); }
.tp-cmd-trigger:focus-visible { outline: none; box-shadow: var(--tp-focus-ring); }
.tp-cmd-trigger-icon { width: 32px; padding: 0; justify-content: center; }
.tp-workbench-top-compact .tp-cmd-trigger-icon { width: 38px; height: 40px; border-radius: var(--tp-radius-lg); }
.tp-cmd-trigger-label { color: var(--tp-text-tertiary); }
.tp-cmd-kbd { display: inline-flex; align-items: center; justify-content: center; height: 18px; padding: 0 5px; border-radius: var(--tp-radius-sm); border: .5px solid var(--tp-border-2); background: var(--tp-bg-base); color: var(--tp-text-tertiary); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--tp-fs-sm); line-height: 1; }
.tp-cmd-mask { align-items: flex-start; padding-top: min(11vh, 96px); }
.tp-cmd-dialog { width: min(620px, calc(100vw - 24px)); max-height: min(72vh, 560px); display: flex; flex-direction: column; border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-lg); overflow: hidden; animation: tpModalIn .14s cubic-bezier(.16,1,.3,1); }
.tp-cmd-search-bar { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: .5px solid var(--tp-border-1); flex: 0 0 auto; }
.tp-cmd-search-ico { flex: 0 0 auto; color: var(--tp-text-tertiary); }
.tp-cmd-input { flex: 1 1 auto; min-width: 0; height: 30px; border: 0; background: transparent; color: var(--tp-text-primary); font: inherit; font-size: var(--tp-fs-md); outline: none; }
.tp-cmd-input::placeholder { color: var(--tp-text-tertiary); }
.tp-cmd-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.tp-cmd-group { padding: 8px 10px 4px; font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-text-tertiary); letter-spacing: .02em; }
.tp-cmd-item { width: 100%; border: 0; border-radius: var(--tp-radius-md); padding: 8px 10px; background: transparent; color: var(--tp-text-primary); font: inherit; text-align: left; display: flex; align-items: center; justify-content: space-between; gap: 12px; cursor: pointer; transition: background .1s ease; }
.tp-cmd-item:hover, .tp-cmd-item-active { background: color-mix(in srgb, var(--tp-fill-primary) 10%, transparent); }
.tp-cmd-item-main { min-width: 0; flex: 1 1 auto; display: flex; flex-direction: column; gap: 2px; }
.tp-cmd-item-title { font-size: var(--tp-fs-base); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-cmd-item-sub { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-cmd-item-badge { flex: 0 0 auto; padding: 1px 7px; border-radius: var(--tp-radius-pill); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-1); color: var(--tp-text-secondary); font-size: var(--tp-fs-sm); }
.tp-cmd-empty { padding: 28px 16px; text-align: center; font-size: var(--tp-fs-base); color: var(--tp-text-tertiary); }
.tp-cmd-foot { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 14px; border-top: .5px solid var(--tp-border-1); background: var(--tp-bg-layer-1); font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); }
.tp-live-runs-wrap { position: relative; flex: 0 0 auto; }
.tp-live-runs-pill { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: var(--tp-radius-pill); border: .5px solid var(--tp-info-border); background: var(--tp-info-fill); color: var(--tp-info-text); font: inherit; font-size: var(--tp-fs-sm); font-weight: 500; cursor: pointer; white-space: nowrap; }
.tp-live-runs-pill-done { border-color: var(--tp-success-border); background: var(--tp-success-fill); color: var(--tp-success-text); }
.tp-live-runs-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.tp-live-runs-pill-active .tp-live-runs-dot { animation: tpPulse 1.4s ease-in-out infinite; }
@keyframes tpPulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .4; transform: scale(.78); } }
.tp-live-runs-pop { position: absolute; top: calc(100% + 6px); right: 0; z-index: 1060; width: min(320px, calc(100vw - 24px)); border-radius: var(--tp-radius-lg); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-lg); padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.tp-live-runs-pop-head { display: flex; align-items: center; justify-content: space-between; padding: 4px 6px; font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-text-primary); }
.tp-live-runs-list { display: flex; flex-direction: column; gap: 4px; max-height: 260px; overflow-y: auto; }
.tp-live-runs-row { width: 100%; border: .5px solid var(--tp-border-1); border-radius: var(--tp-radius-md); background: var(--tp-bg-layer-1); padding: 7px 9px; display: flex; flex-direction: column; gap: 4px; text-align: left; font: inherit; color: var(--tp-text-primary); cursor: pointer; }
.tp-live-runs-row:hover { border-color: var(--tp-border-3); background: var(--tp-fill-hover); }
.tp-live-runs-row-main { display: flex; align-items: center; gap: 6px; font-size: var(--tp-fs-sm); min-width: 0; }
.tp-live-runs-row-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--tp-fs-sm); }
.tp-kv-editor { display: flex; flex-direction: column; gap: 6px; }
.tp-kv-editor-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.tp-kv-seg-btn { height: 26px !important; padding: 0 9px !important; font-size: var(--tp-fs-sm) !important; }
.tp-kv-editor-rows { display: flex; flex-direction: column; gap: 6px; }
.tp-kv-editor-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) auto; gap: 6px; align-items: center; }
.tp-var-ac-wrap { position: relative; width: 100%; min-width: 0; }
.tp-var-ac-wrap > input, .tp-var-ac-wrap > textarea { width: 100%; box-sizing: border-box; }
.tp-var-ac-pop { position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 1070; max-height: 220px; overflow-y: auto; border-radius: var(--tp-radius-md); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-lg); padding: 4px; display: flex; flex-direction: column; gap: 2px; box-sizing: border-box; }
.tp-var-ac-item { width: 100%; border: 0; border-radius: var(--tp-radius-sm); background: transparent; padding: 6px 8px; display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: left; font: inherit; color: var(--tp-text-primary); cursor: pointer; min-width: 0; }
.tp-var-ac-item:hover, .tp-var-ac-item.is-active { background: var(--tp-fill-hover); }
.tp-var-ac-key { font-size: var(--tp-fs-sm); font-weight: 600; color: var(--tp-fill-primary); white-space: nowrap; flex-shrink: 0; }
.tp-var-ac-meta { display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; }
.tp-var-ac-preview { font-size: var(--tp-fs-sm); color: var(--tp-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-var-ac-src { font-size: 11px; color: var(--tp-text-tertiary); background: var(--tp-fill-subtle, color-mix(in srgb, var(--tp-text-primary) 6%, transparent)); padding: 1px 6px; border-radius: var(--tp-radius-pill); white-space: nowrap; flex-shrink: 0; }
.tp-var-preview-strip { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.tp-var-preview-chip { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 2px 8px; border-radius: var(--tp-radius-pill); border: .5px solid var(--tp-border-2); background: var(--tp-bg-layer-1); font-size: 12px; color: var(--tp-text-secondary); }
.tp-var-preview-chip.is-missing { border-color: color-mix(in srgb, var(--tp-danger-text) 45%, transparent); background: color-mix(in srgb, var(--tp-danger-text) 8%, transparent); color: var(--tp-danger-text); }
.tp-var-preview-chip.is-clickable { cursor: pointer; font: inherit; font-size: 12px; transition: background .15s ease, border-color .15s ease; }
.tp-var-preview-chip.is-clickable:hover { border-color: var(--tp-danger-text); background: color-mix(in srgb, var(--tp-danger-text) 14%, transparent); }
.tp-var-preview-add { font-weight: 600; margin-left: 2px; flex-shrink: 0; }
.tp-var-preview-key { color: var(--tp-fill-primary); font-weight: 600; flex-shrink: 0; }
.tp-var-preview-chip.is-missing .tp-var-preview-key { color: var(--tp-danger-text); }
.tp-var-preview-sep { opacity: .6; flex-shrink: 0; }
.tp-var-preview-val { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 180px; }
.tp-resp-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tp-step-tools { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.tp-step-filter-active { border-color: var(--tp-fill-primary); background: color-mix(in srgb, var(--tp-fill-primary) 10%, transparent); color: var(--tp-fill-primary); }
.tp-step-waterfall { display: inline-flex; align-items: center; gap: 7px; min-width: 92px; }
.tp-step-waterfall-track { width: 46px; height: 6px; border-radius: var(--tp-radius-pill); background: color-mix(in srgb, var(--tp-text-primary) 8%, transparent); overflow: hidden; flex: 0 0 auto; }
.tp-step-waterfall-fill { height: 100%; border-radius: var(--tp-radius-pill); background: var(--tp-success-text); }
.tp-step-waterfall-fill.is-fail { background: var(--tp-danger-text); }
.tp-kanban-card[draggable="true"] { cursor: grab; }
.tp-kanban-card-dragging { opacity: .48; transform: scale(.98); }
.tp-kanban-col-droppable { border: 1px dashed color-mix(in srgb, var(--tp-fill-primary) 52%, transparent); background: color-mix(in srgb, var(--tp-fill-primary) 4%, var(--tp-bg-layer-1)); }
.tp-kanban-col-dragover { border-color: var(--tp-fill-primary); background: color-mix(in srgb, var(--tp-fill-primary) 9%, var(--tp-bg-layer-1)); }
.tp-kanban-col-disabled { opacity: .55; }
.tp-kanban-drop-hint { margin-left: auto; font-size: var(--tp-fs-sm); color: var(--tp-fill-primary); font-weight: 500; }

/* Markdown 渲染 */
.tp-md { display: flex; flex-direction: column; gap: 8px; font-size: var(--tp-fs-base); line-height: 1.7; color: var(--tp-text-primary); word-break: break-word; }
.tp-md > :first-child { margin-top: 0; }
.tp-md-p { margin: 0; }
.tp-md-h { margin: 10px 0 0; font-weight: 600; color: var(--tp-text-primary); line-height: 1.45; }
.tp-md-h1 { font-size: var(--tp-fs-lg, 17px); padding-bottom: 4px; border-bottom: .5px solid var(--tp-border-2); }
.tp-md-h2 { font-size: var(--tp-fs-md); }
.tp-md-h3, .tp-md-h4 { font-size: var(--tp-fs-base); }
.tp-md-list { margin: 0; padding-left: 22px; display: flex; flex-direction: column; gap: 4px; }
.tp-md-task { list-style: none; margin-left: -18px; display: flex; gap: 6px; align-items: baseline; }
.tp-md-code { padding: 1px 6px; border-radius: var(--tp-radius-sm); background: var(--tp-bg-layer-1); border: .5px solid var(--tp-border-1); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .92em; color: var(--tp-text-primary); }
.tp-md-pre { max-height: 320px; word-break: normal; overflow-wrap: anywhere; }
.tp-md-quote { margin: 0; padding: 4px 12px; border-left: 3px solid var(--tp-border-3); color: var(--tp-text-secondary); background: var(--tp-bg-layer-1); border-radius: 0 var(--tp-radius-md) var(--tp-radius-md) 0; }
.tp-md-quote > .tp-md { gap: 4px; }
.tp-md-hr { border: 0; border-top: .5px solid var(--tp-border-2); margin: 6px 0; }
.tp-md-link { color: var(--tp-fill-primary); text-decoration: none; }
.tp-md-link:hover { text-decoration: underline; }
.tp-md-table-wrap { overflow-x: auto; }
.tp-md-table { border-collapse: collapse; font-size: var(--tp-fs-sm); width: 100%; }
.tp-md-table th, .tp-md-table td { padding: 8px 12px; border: 1px solid var(--tp-border-1); }
.tp-md-table thead th { background: color-mix(in srgb, var(--tp-fill-primary) 4%, var(--tp-bg-layer-1)); font-weight: 650; text-align: center; color: var(--tp-text-primary); }
/* 跨页返回导航条 */
.tp-return-bar { display: inline-flex; align-items: center; gap: 2px; margin-bottom: 12px; padding: 2px 4px 2px 2px; border-radius: var(--tp-radius-pill); border: 1px solid var(--tp-border-1); background: var(--tp-bg-layer-2); box-shadow: var(--tp-shadow-sm); }
.tp-return-btn { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 12px 0 8px; border: 0; border-radius: var(--tp-radius-pill); background: transparent; color: var(--tp-fill-primary); font: inherit; font-size: var(--tp-fs-sm); font-weight: 500; cursor: pointer; transition: background .12s ease; }
.tp-return-btn:hover { background: color-mix(in srgb, var(--tp-fill-primary) 10%, transparent); }
.tp-return-close { width: 22px; height: 22px; border: 0; border-radius: 50%; background: transparent; color: var(--tp-text-tertiary); cursor: pointer; font-size: 14px; line-height: 1; }
.tp-return-close:hover { background: var(--tp-fill-hover); color: var(--tp-text-primary); }

.tp-qs-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 16px; margin: -4px 0 8px; }
.tp-kpis.tp-defect-kpis { grid-template-columns: repeat(auto-fit, minmax(122px, 1fr)); gap: 10px; }
.tp-perf-metric-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(84px, 1fr)); gap: 10px; padding: 16px; }
.tp-perf-metric-tile { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-radius: var(--tp-radius-md); border: 1px solid var(--tp-border-1); background: var(--tp-bg-layer-1); }
.tp-perf-metric-label { font-size: var(--tp-fs-sm); color: var(--tp-text-tertiary); font-weight: 500; }
.tp-perf-metric-val { font-size: var(--tp-fs-sub); font-weight: 700; color: var(--tp-text-primary); font-variant-numeric: tabular-nums; }
.tp-perf-metric-tile.is-danger { border-color: var(--tp-danger-border); background: var(--tp-danger-fill); }
.tp-perf-metric-tile.is-danger .tp-perf-metric-val { color: var(--tp-danger-text); }
.tp-perf-metric-tile.is-ok { border-color: var(--tp-success-border); background: var(--tp-success-fill); }
.tp-perf-metric-tile.is-ok .tp-perf-metric-val { color: var(--tp-success-text); }
.tp-device-card-actions { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; margin-top: auto; padding-top: 6px; border-top: 1px solid var(--tp-border-1); }
.tp-debug-bar { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 10px 12px; padding: 12px 16px; }
.tp-debug-bar .tp-field { flex: 1 1 200px; min-width: 180px; margin: 0; }
.tp-debug-bar .tp-debug-btn { flex: 0 0 auto; }
.tp-debug-adv { border-top: 1px solid var(--tp-border-1); padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; background: color-mix(in srgb, var(--tp-fill-primary) 1.5%, var(--tp-bg-layer-1)); border-radius: 0 0 var(--tp-radius-lg) var(--tp-radius-lg); }
`
