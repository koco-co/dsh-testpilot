/**
 * dsh-testpilot Web Client 全局样式表。
 */

export const STYLE_ID = 'testpilot-style'

export const CSS_TEXT = `
:root {
  /* 文本语义色 */
  --qa-text-primary: var(--dsh-color-text, var(--dsw-alias-label-primary, #161616));
  --qa-text-secondary: var(--dsh-color-text-secondary, var(--dsw-alias-label-secondary, #70696b));
  --qa-text-tertiary: var(--dsw-alias-label-tertiary, #91888b);
  --qa-text-inverse: var(--dsw-alias-label-primary-foreground, #ffffff);
  --qa-link: var(--dsw-alias-link, #bf6446);

  /* 填充与背景层级 */
  --qa-fill-primary: var(--dsw-alias-button-primary-fill, var(--dsw-alias-state-business-primary, #d97757));
  --qa-fill-primary-hover: var(--dsw-alias-button-primary-hover, #c46343);
  --qa-fill-hover: var(--dsw-alias-interactive-bg-hover, rgba(6, 6, 6, 0.06));
  --qa-fill-active: var(--dsw-specific-sidebar-nav-item-active, #ebeef2);
  --qa-fill-subtle: var(--dsw-alias-state-business-tertiary, #f6ded7);
  --qa-bg-base: var(--dsw-alias-bg-base, #ffffff);
  --qa-bg-layer-1: var(--dsw-alias-bg-layer-1, #fafafa);
  --qa-bg-layer-2: var(--dsw-alias-bg-layer-2, #ffffff);
  --qa-bg-layer-3: var(--dsw-alias-bg-layer-3, #ffffff);
  --qa-toast-bg: var(--dsw-alias-toast-bg, #353638);
  --qa-toast-text: var(--dsw-alias-toast-label, #ffffff);

  /* 边框刻度 */
  --qa-border-1: var(--dsw-alias-border-l1, #e9e9e9);
  --qa-border-2: var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2, #dedede));
  --qa-border-3: var(--dsw-alias-border-l3, #cfcfcf);

  /* 状态色（文字 / 填充 / 边框分层） */
  --qa-success-text: #047857;
  --qa-success-fill: #ecfdf5;
  --qa-success-border: #b7ebd4;
  --qa-warning-text: #b45309;
  --qa-warning-fill: #fff7e6;
  --qa-warning-border: #fde3b3;
  --qa-danger-text: var(--dsw-alias-state-error-primary, #dc2626);
  --qa-danger-fill: #fef2f2;
  --qa-danger-border: #fecaca;
  --qa-info-text: #1d4ed8;
  --qa-info-fill: #eff6ff;
  --qa-info-border: #bfdbfe;
  --qa-purple-text: #6d28d9;
  --qa-purple-fill: #f5f3ff;
  --qa-purple-border: #ddd6fe;

  /* 字号阶（6 档） */
  --qa-fs-xs: 11px;
  --qa-fs-sm: 12px;
  --qa-fs-base: 13px;
  --qa-fs-md: 14px;
  --qa-fs-lg: 20px;
  --qa-fs-xl: 28px;

  /* 圆角（4 档） */
  --qa-radius-sm: 6px;
  --qa-radius-md: 8px;
  --qa-radius-lg: 12px;
  --qa-radius-pill: 999px;

  /* 阴影（3 档） */
  --qa-shadow-sm: 0 2px 8px rgba(0, 0, 0, 0.06);
  --qa-shadow-md: 0 6px 20px rgba(0, 0, 0, 0.10);
  --qa-shadow-lg: 0 20px 60px rgba(0, 0, 0, 0.18);

  /* 间距（4px 基数） */
  --qa-space-1: 4px;
  --qa-space-2: 8px;
  --qa-space-3: 12px;
  --qa-space-4: 16px;
  --qa-space-6: 24px;
  --qa-space-8: 32px;
}
.qa-page { display: flex; flex-direction: column; gap: 16px; padding: 20px 24px 32px; height: 100%; overflow: auto; color: var(--qa-text-primary); font-size: var(--qa-fs-base); }
.qa-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.qa-title { font-size: var(--qa-fs-lg); font-weight: 600; margin: 0; }
.qa-sub { margin: 4px 0 0; color: var(--qa-text-secondary); font-size: var(--qa-fs-sm); }
.qa-badge-version { display: inline-flex; align-items: center; height: 24px; padding: 0 8px; border-radius: var(--qa-radius-pill); font-size: var(--qa-fs-sm); background: var(--qa-fill-subtle); color: var(--qa-fill-primary); border: 0; }
.qa-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.qa-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.qa-card { border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-2); padding: 14px 16px; min-width: 0; position: relative; overflow: hidden; }
.qa-card h3 { margin: 0 0 6px; font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-text-secondary); margin-bottom: 6px; }
.qa-num { line-height: 1.1; font-size: var(--qa-fs-lg); font-weight: 500; color: var(--qa-text-primary); white-space: nowrap; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
.qa-dash-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.qa-progress-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.qa-progress-row { display: flex; flex-direction: column; gap: 6px; }
.qa-progress-label { display: flex; justify-content: space-between; gap: 12px; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); }
.qa-progress { overflow: hidden; height: 6px; border-radius: var(--qa-radius-pill); background: color-mix(in srgb, var(--qa-text-primary) 8%, transparent); }
.qa-progress-fill { height: 100%; border-radius: var(--qa-radius-pill); background: var(--qa-fill-primary); }
.qa-trend-chart { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px 4px; }
.qa-sev-list { display: flex; flex-direction: column; gap: 8px; }
.qa-sev-row { display: flex; align-items: center; gap: 8px; }
.qa-sev-name { width: 44px; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); }
.qa-sev-bar { flex: 1; overflow: hidden; height: 6px; border-radius: var(--qa-radius-pill); background: color-mix(in srgb, var(--qa-text-primary) 8%, transparent); }
.qa-sev-bar > div { height: 100%; border-radius: var(--qa-radius-pill); }
.qa-sev-num { width: 26px; text-align: right; font-variant-numeric: tabular-nums; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); }
.qa-ai-launcher { position: fixed; right: 28px; bottom: 28px; z-index: 40; border-radius: var(--qa-radius-pill); padding: 10px 18px; box-shadow: var(--qa-shadow-lg); }
.qa-ai-answer { white-space: pre-wrap; padding: 10px 12px; font-size: var(--qa-fs-base); line-height: 1.65; max-height: 420px; overflow: auto; background: var(--qa-bg-layer-1); border: .5px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); color: var(--qa-text-primary); }
.qa-doc-editor { display: flex; flex-direction: column; gap: 10px; }
pre.qa-doc-editor { display: block; margin: 0; max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; font-family: inherit; font-size: var(--qa-fs-base); line-height: 1.65; color: var(--qa-text-primary); }
pre.qa-mono.qa-doc-editor { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-sm); }
.qa-doc-editor textarea { min-height: 340px; font-family: inherit; }
.qa-panel { border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-2); overflow: visible; }
.qa-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px; border-bottom: .5px solid var(--qa-border-2); flex-wrap: wrap; row-gap: 8px; border-top-left-radius: inherit; border-top-right-radius: inherit; }
.qa-panel-head h3 { margin: 0; font-size: var(--qa-fs-md); font-weight: 500; white-space: nowrap; }
.qa-table { width: 100%; border-collapse: collapse; font-size: var(--qa-fs-base); }
.qa-table th { text-align: left; white-space: nowrap; height: 38px; padding: 0 16px; font-size: var(--qa-fs-sm); font-weight: 500; color: var(--qa-text-secondary); background: var(--qa-bg-layer-1); border-bottom: .5px solid var(--qa-border-2); }
.qa-table td { padding: 10px 16px; color: var(--qa-text-primary); border-bottom: .5px solid var(--qa-border-1); vertical-align: middle; line-height: 1.55; }
.qa-table tr:last-child td { border-bottom: 0; }
.qa-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); }
.qa-badge { font-size: var(--qa-fs-xs); padding: 1px 8px; border-radius: var(--qa-radius-pill); border: 1px solid transparent; display: inline-flex; }
.qa-badge-draft { border-color: var(--qa-warning-border); background: color-mix(in srgb, var(--qa-warning-text) 14%, transparent); color: color-mix(in srgb, var(--qa-warning-text) 72%, var(--qa-text-primary)); }
.qa-badge-confirmed { border-color: var(--qa-success-border); background: color-mix(in srgb, var(--qa-success-text) 14%, transparent); color: color-mix(in srgb, var(--qa-success-text) 66%, var(--qa-text-primary)); }
.qa-badge-deprecated { border-color: var(--qa-border-2); background: color-mix(in srgb, var(--qa-text-primary) 7%, transparent); color: var(--qa-text-secondary); }
.qa-btn { appearance: none; height: 36px; padding: 0 14px; border: 0; border-radius: var(--qa-radius-lg); background: transparent; color: var(--qa-text-primary); font-size: var(--qa-fs-md); font-weight: 400; line-height: 22px; white-space: nowrap; cursor: pointer; box-shadow: inset 0 0 0 .5px var(--qa-border-3); display: inline-flex; align-items: center; justify-content: center; gap: 6px; transition: background .13s ease, border-color .13s ease, color .13s ease, box-shadow .13s ease; }
.qa-btn:hover { background: var(--qa-bg-layer-1); }
.qa-btn-primary { border-color: var(--qa-fill-primary); background: var(--qa-fill-primary); color: var(--qa-text-inverse); box-shadow: none; }
.qa-btn-primary:hover { background: var(--qa-fill-primary-hover); }
.qa-btn:disabled { opacity: 1; cursor: not-allowed; color: color-mix(in srgb, var(--qa-text-tertiary) 70%, var(--qa-text-primary)); background: var(--qa-bg-layer-1); box-shadow: inset 0 0 0 .5px var(--qa-border-2); }
.qa-btn-primary:disabled { background: color-mix(in srgb, var(--qa-fill-primary) 16%, var(--qa-bg-base)); color: color-mix(in srgb, var(--qa-text-tertiary) 70%, var(--qa-text-primary)); }
.qa-form { display: flex; flex-direction: column; gap: 10px; background: var(--qa-bg-layer-1); border-top: .5px solid var(--qa-border-2); padding: 16px 18px; border-radius: var(--qa-radius-lg); }
.qa-field { display: flex; flex-direction: column; gap: 6px; }
.qa-field label { font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-text-primary); }
.qa-field input, .qa-field textarea, .qa-field select { font: inherit; font-size: var(--qa-fs-sm); padding: 7px 9px; border: 1px solid var(--qa-border-2); border-radius: var(--qa-radius-md); background: var(--qa-bg-base); color: inherit; }
.qa-field textarea { min-height: 64px; resize: vertical; }
.qa-row { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
.qa-form-actions { display: flex; gap: 8px; justify-content: flex-end; }
.qa-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 16px; text-align: center; color: var(--qa-text-tertiary); font-size: var(--qa-fs-base); }
.qa-error { border: .5px solid color-mix(in srgb, var(--qa-danger-text) 35%, transparent); background: color-mix(in srgb, var(--qa-danger-text) 7%, transparent); color: var(--qa-danger-text); padding: 8px 12px; border-radius: var(--qa-radius-lg); font-size: var(--qa-fs-base); }
.qa-hint { color: var(--qa-text-secondary); font-size: var(--qa-fs-base); line-height: 1.65; overflow-wrap: anywhere; word-break: break-word; }
.qa-chip { display: inline-flex; align-items: center; gap: 4px; font-size: var(--qa-fs-xs); color: var(--qa-text-secondary); }
.qa-module { display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--qa-text-primary); font-size: var(--qa-fs-md); line-height: 22px; }
.qa-module-head { flex: 0 0 auto; border-bottom: 0; padding: 22px 28px 10px; max-width: 1280px; margin: 0 auto; width: 100%; box-sizing: border-box; }
.qa-module-title { margin: 0; font-size: var(--qa-fs-lg); font-weight: 500; line-height: 1.3; letter-spacing: 0; color: var(--qa-text-primary); }
.qa-module-body { display: flex; flex: 1 1 auto; min-height: 0; overflow: hidden; }
.qa-subnav { display: flex; flex-direction: column; overflow: auto; flex: 0 0 208px; width: 208px; border-right: 1px solid var(--qa-border-1); background: transparent; gap: 4px !important; padding: 12px 10px 16px !important; }
.qa-subnav-group { display: flex; flex-direction: column; gap: 1px !important; margin-bottom: 6px !important; }
.qa-subnav-title { width: 100%; border: 0; background: transparent; border-radius: var(--qa-radius-md); display: flex; align-items: center; justify-content: space-between; gap: 6px; cursor: pointer; font: inherit; text-align: left; transition: background .12s ease; font-size: var(--qa-fs-sm); font-weight: 600; letter-spacing: 0.02em; color: var(--qa-text-tertiary); padding: 5px 8px; }
.qa-subnav-eyebrow { font-weight: 700; font-size: var(--qa-fs-xs); letter-spacing: .14em; color: var(--qa-text-tertiary); }
.qa-subnav-item { appearance: none; border: 0; background: transparent; text-align: left; line-height: 1.2; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; height: 30px; border-radius: var(--qa-radius-md); display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: var(--qa-fs-base); font-weight: 400; color: var(--qa-text-secondary); padding: 0 10px 0 18px; }
.qa-subnav-item:hover { background: color-mix(in srgb, var(--qa-text-primary) 6%, transparent); color: var(--qa-text-primary); }
.qa-subnav-item-active { background: var(--qa-fill-active); font-weight: 500; color: var(--qa-text-primary); }
.qa-subnav-bottom { margin-top: auto; padding-top: 10px; border-top: 1px dashed var(--qa-border-2); }
.qa-content { flex: 1 1 auto; min-width: 0; overflow: auto; max-width: 1280px; margin: 0 auto; width: 100%; padding: 22px 28px 76px; box-sizing: border-box; overflow-y: auto; overflow-x: hidden; }
.qa-content-head { display: flex; justify-content: space-between; gap: 16px; margin: 0 0 14px; align-items: flex-start; }
.qa-content-title { margin: 0; font-size: var(--qa-fs-lg); font-weight: 500; line-height: 1.3; color: var(--qa-text-primary); }
.qa-content-sub { margin: 4px 0 0; margin-top: 6px; color: var(--qa-text-secondary); font-size: var(--qa-fs-base); line-height: 1.65; display: flex; align-items: flex-start; gap: 4px; max-width: min(100%, 960px); }
.qa-stack { display: flex; flex-direction: column; gap: 12px; }
.qa-placeholder { text-align: center; border: .5px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-1); padding: 48px 20px; color: var(--qa-text-tertiary); font-size: var(--qa-fs-base); }
.qa-defect-blank { width: 100%; height: 100%; }
.qa-filter-bar { display: flex; align-items: center; padding: 12px 16px; background: var(--qa-bg-layer-1); border-bottom: .5px solid var(--qa-border-1); gap: 8px; flex-wrap: wrap; }
.qa-input, .qa-select { font: inherit; font-size: var(--qa-fs-sm); padding: 7px 9px; border: 1px solid var(--qa-border-2); border-radius: var(--qa-radius-md); background: var(--qa-bg-base); color: inherit; }
.qa-input:focus, .qa-select:focus { outline: none; border-color: var(--qa-fill-primary); box-shadow: var(--qa-shadow-sm); }
.qa-filter-search { flex: 1 1 220px; min-width: 160px; }
.qa-filter-bar .qa-select { max-width: 180px; }
.qa-table-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; row-gap: 6px; }
.qa-table-actions .qa-btn { padding: 3px 9px; }
.qa-badge-failed { border-color: var(--qa-danger-border); background: color-mix(in srgb, var(--qa-danger-text) 12%, transparent); color: var(--qa-danger-text); }
.qa-drawer-mask { inset: 0; z-index: 1200; display: flex; justify-content: flex-end; background: color-mix(in srgb, var(--qa-text-primary) 28%, transparent); position: fixed !important; top: 0 !important; right: 0 !important; bottom: 0 !important; left: 0 !important; height: 100vh !important; width: 100vw !important; align-items: stretch !important; backdrop-filter: blur(2px); }
.qa-drawer { width: 480px; max-width: 100vw; display: flex; flex-direction: column; background: var(--qa-bg-layer-2); border-left: .5px solid var(--qa-border-2); box-shadow: var(--qa-shadow-sm); height: 100% !important; max-height: 100vh !important; overflow: hidden !important; border-radius: 0 !important; animation: qaDrawerIn .18s cubic-bezier(.16,1,.3,1); }
.qa-drawer-wide { width: 680px; }
.qa-drawer-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 20px 24px; border-bottom: .5px solid var(--qa-border-2); flex: 0 0 auto; }
.qa-drawer-title { margin: 0; font-size: var(--qa-fs-md); font-weight: 500; line-height: 24px; }
.qa-drawer-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.qa-drawer-body { overflow: auto; display: flex; flex-direction: column; gap: 14px; flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 18px 24px 32px; }
.qa-drawer-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 16px 24px; border-top: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-2); }
.qa-form-2col { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 12px 16px; align-items: start; }
.qa-form-2col-full { grid-column: 1 / -1; }
.qa-drawer-section { display: flex; flex-direction: column; gap: 8px; background: var(--qa-bg-base); border: .5px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); padding: 14px 16px; }
.qa-drawer-section h4 { margin: 0; font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-text-secondary); }
.qa-kv { display: grid; grid-template-columns: 88px minmax(0,1fr); gap: 6px 10px; margin: 0; font-size: var(--qa-fs-sm); align-items: start; }
.qa-kv dt { color: var(--qa-text-secondary); }
.qa-kv dd { margin: 0; word-break: break-word; }
.qa-content .qa-kv code { display: inline-block; justify-self: start; width: fit-content; max-width: 100%; padding: 2px 6px; border-radius: var(--qa-radius-sm); background: rgba(6,6,6,.05); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qa-code { margin: 0; padding: 8px 10px; border: 1px solid var(--qa-border-1); border-radius: var(--qa-radius-md); background: var(--qa-bg-layer-1); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-xs); line-height: 1.5; color: var(--qa-text-secondary); overflow: auto; max-height: 220px; white-space: pre-wrap; word-break: break-all; }
.qa-break { word-break: break-word; }
.qa-assert-row { display: flex; gap: 8px; padding: 6px 0; border-bottom: 1px dashed var(--qa-border-1); font-size: var(--qa-fs-xs); align-items: flex-start; }
.qa-assert-row:last-child { border-bottom: 0; }
.qa-pass { color: var(--qa-success-text); font-weight: 600; }
.qa-fail { color: var(--qa-danger-text); font-weight: 600; }
.qa-drawer .qa-table { font-size: var(--qa-fs-xs); }
.qa-drawer .qa-table th, .qa-drawer .qa-table td { padding: 6px 8px; }
.qa-drawer .qa-empty { padding: 14px 8px; }
.qa-exec-box { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: var(--qa-radius-lg); border: .5px solid transparent; transition: background .18s ease, border-color .18s ease, box-shadow .18s ease; }
.qa-exec-running { background: color-mix(in srgb, var(--qa-fill-primary) 6%, transparent); border-color: color-mix(in srgb, var(--qa-fill-primary) 24%, transparent); }
.qa-exec-passed { background: color-mix(in srgb, var(--qa-success-text) 5%, transparent); border-color: color-mix(in srgb, var(--qa-success-text) 22%, transparent); }
.qa-exec-failed { background: color-mix(in srgb, var(--qa-danger-text) 5%, transparent); border-color: color-mix(in srgb, var(--qa-danger-text) 22%, transparent); }
.qa-exec-flash { animation: qa-flash 2s ease-out; }
.qa-analysis-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.qa-analysis-panel { border: 1px solid color-mix(in srgb, var(--qa-fill-primary) 24%, var(--qa-border-2)); border-radius: var(--qa-radius-lg); background: color-mix(in srgb, var(--qa-fill-primary) 4%, var(--qa-bg-layer-2)); padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
.qa-analysis-title { font-size: var(--qa-fs-sm); font-weight: 600; color: var(--qa-fill-primary); }
.qa-analysis-cause { display: flex; align-items: center; gap: 6px; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); }
.qa-cause { padding: 1px 8px; border-radius: var(--qa-radius-pill); background: var(--qa-border-1); color: var(--qa-text-secondary); font-weight: 600; }
.qa-cause-case { background: color-mix(in srgb, var(--qa-warning-text) 16%, transparent); color: color-mix(in srgb, var(--qa-warning-text) 82%, var(--qa-text-primary)); }
.qa-cause-env { background: color-mix(in srgb, var(--qa-text-secondary) 16%, transparent); color: color-mix(in srgb, var(--qa-info-text) 82%, var(--qa-text-primary)); }
.qa-cause-product { background: color-mix(in srgb, var(--qa-danger-text) 16%, transparent); color: color-mix(in srgb, var(--qa-danger-text) 82%, var(--qa-text-primary)); }
.qa-analysis-summary { margin: 0; font-size: var(--qa-fs-sm); line-height: 1.7; color: var(--qa-text-primary); }
.qa-analysis-block { display: flex; flex-direction: column; gap: 4px; }
.qa-analysis-block h5 { margin: 0; font-size: var(--qa-fs-xs); font-weight: 600; color: var(--qa-text-secondary); }
.qa-analysis-text { margin: 0; font-size: var(--qa-fs-sm); line-height: 1.7; color: var(--qa-text-secondary); white-space: pre-wrap; word-break: break-word; }
.qa-analysis-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: var(--qa-fs-sm); line-height: 1.6; color: var(--qa-text-secondary); }
.qa-analysis-muted { font-size: var(--qa-fs-sm); color: var(--qa-text-tertiary); line-height: 1.7; }
.qa-analysis-foot { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); border-top: 1px dashed var(--qa-text-secondary); padding-top: 8px; }
.qa-defect-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qa-defect-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-sm); font-weight: 600; color: var(--qa-danger-text); }
.qa-defect-status { font-size: var(--qa-fs-xs); padding: 1px 8px; border-radius: var(--qa-radius-pill); border: 1px solid transparent; }
.qa-defect-status-open { background: color-mix(in srgb, var(--qa-warning-text) 14%, transparent); color: color-mix(in srgb, var(--qa-warning-text) 84%, var(--qa-text-primary)); border-color: color-mix(in srgb, var(--qa-warning-text) 30%, transparent); }
.qa-defect-status-in_progress { background: color-mix(in srgb, var(--qa-fill-primary) 12%, transparent); color: var(--qa-fill-primary); border-color: color-mix(in srgb, var(--qa-fill-primary) 28%, transparent); }
.qa-defect-status-resolved { background: color-mix(in srgb, var(--qa-success-text) 13%, transparent); color: color-mix(in srgb, var(--qa-success-text) 84%, var(--qa-text-primary)); border-color: color-mix(in srgb, var(--qa-success-text) 28%, transparent); }
.qa-defect-status-closed { background: color-mix(in srgb, var(--qa-text-secondary) 11%, transparent); color: var(--qa-text-secondary); border-color: var(--qa-border-2); }
.qa-defect-title { margin: 0; font-size: var(--qa-fs-sm); line-height: 1.6; color: var(--qa-text-primary); }
.qa-defect-fields { display: grid; grid-template-columns: max-content minmax(0,1fr); gap: 5px 10px; margin: 0; font-size: var(--qa-fs-sm); align-items: start; }
.qa-defect-fields dt { color: var(--qa-text-secondary); white-space: nowrap; }
.qa-defect-fields dd { margin: 0; word-break: break-word; }
.qa-defect-steps { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; font-size: var(--qa-fs-xs); line-height: 1.6; color: var(--qa-text-secondary); }
.qa-defect-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qa-defect-meta { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-defect-row-badge { appearance: none; margin-left: 6px; padding: 1px 7px; border: 1px solid color-mix(in srgb, var(--qa-danger-text) 30%, transparent); border-radius: var(--qa-radius-pill); background: color-mix(in srgb, var(--qa-danger-text) 12%, transparent); color: color-mix(in srgb, var(--qa-danger-text) 84%, var(--qa-text-primary)); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-xs); line-height: 1.6; cursor: pointer; }
.qa-defect-row-badge:hover { background: color-mix(in srgb, var(--qa-danger-text) 20%, transparent); }
.qa-sev { font-size: var(--qa-fs-xs); padding: 1px 8px; border-radius: var(--qa-radius-pill); border: 1px solid transparent; white-space: nowrap; }
.qa-sev-blocker { background: color-mix(in srgb, var(--qa-danger-text) 14%, transparent); color: color-mix(in srgb, var(--qa-danger-text) 86%, var(--qa-text-primary)); border-color: color-mix(in srgb, var(--qa-danger-text) 30%, transparent); }
.qa-sev-critical { background: color-mix(in srgb, var(--qa-text-secondary) 14%, transparent); color: color-mix(in srgb, var(--qa-text-secondary) 86%, var(--qa-text-primary)); border-color: color-mix(in srgb, var(--qa-text-secondary) 30%, transparent); }
.qa-sev-normal { background: color-mix(in srgb, var(--qa-text-secondary) 14%, transparent); color: color-mix(in srgb, var(--qa-info-text) 86%, var(--qa-text-primary)); border-color: color-mix(in srgb, var(--qa-text-secondary) 30%, transparent); }
.qa-sev-minor { background: color-mix(in srgb, var(--qa-text-secondary) 11%, transparent); color: var(--qa-text-secondary); border-color: var(--qa-border-2); }
.qa-btn-sm { height: 28px; padding: 0 10px; font-size: var(--qa-fs-sm); line-height: 18px; border-radius: var(--qa-radius-md); }
.qa-chart-grid { display: grid; grid-template-columns: minmax(0,1.45fr) minmax(260px,1fr); gap: 12px; }
.qa-chart-body { padding: 14px 16px 12px; display: flex; flex-direction: column; gap: 10px; }
.qa-legend { display: flex; align-items: center; gap: 16px; font-size: var(--qa-fs-xs); color: var(--qa-text-secondary); }
.qa-legend-item { display: inline-flex; align-items: center; gap: 5px; }
.qa-legend-dot { width: 8px; height: 8px; border-radius: var(--qa-radius-sm); display: inline-block; }
.qa-legend-dot-pass { background: var(--qa-success-text); }
.qa-legend-dot-fail { background: var(--qa-danger-text); }
.qa-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 12px; border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-2); }
.qa-toolbar-info { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.qa-toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qa-gap-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); }
.qa-check-list { display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow: auto; border: 1px solid var(--qa-border-1); border-radius: var(--qa-radius-md); padding: 10px 12px; }
.qa-check-item { font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); display: flex; align-items: center; gap: 6px; }
.qa-pill { display: inline-block; font-size: var(--qa-fs-xs); font-weight: 600; padding: 1px 8px; border-radius: var(--qa-radius-pill); border: 1px solid transparent; }
.qa-pill-green { background: color-mix(in srgb, var(--qa-success-text) 13%, transparent); color: color-mix(in srgb, var(--qa-success-text) 84%, var(--qa-text-primary)); border-color: color-mix(in srgb, var(--qa-success-text) 28%, transparent); }
.qa-pill-amber { background: color-mix(in srgb, var(--qa-warning-text) 14%, transparent); color: color-mix(in srgb, var(--qa-warning-text) 84%, var(--qa-text-primary)); border-color: color-mix(in srgb, var(--qa-warning-text) 30%, transparent); }
.qa-pill-gray { background: color-mix(in srgb, var(--qa-text-secondary) 11%, transparent); color: var(--qa-text-secondary); border-color: var(--qa-border-2); }
.qa-success { padding: 8px 12px; font-size: var(--qa-fs-sm); background: color-mix(in srgb, var(--qa-success-text) 10%, transparent); color: color-mix(in srgb, var(--qa-success-text) 70%, var(--qa-text-primary)); border: .5px solid color-mix(in srgb, var(--qa-success-text) 32%, transparent); border-radius: var(--qa-radius-lg); }
.qa-legend-dot-idle { background: var(--qa-border-2); }
.qa-bars { display: flex; align-items: stretch; gap: 8px; padding: 4px 2px 0; }
.qa-bar-col { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.qa-bar-total { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); line-height: 1; height: 12px; }
.qa-bar-track { height: 130px; width: 100%; max-width: 46px; display: flex; align-items: flex-end; }
.qa-bar-stack { width: 100%; display: flex; flex-direction: column-reverse; min-height: 2px; border-radius: var(--qa-radius-sm); overflow: hidden; }
.qa-bar-pass { background: var(--qa-success-text); }
.qa-bar-fail { background: var(--qa-danger-text); }
.qa-bar-label { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); white-space: nowrap; }
.qa-donut-body { display: flex; align-items: center; gap: 18px; padding: 18px 16px; flex-wrap: wrap; }
.qa-donut-legend { display: flex; flex-direction: column; gap: 8px; font-size: var(--qa-fs-sm); }
.qa-drawer-flow { width: 600px; }
.qa-flow { display: flex; flex-direction: column; }
.qa-flow-item { display: flex; gap: 10px; }
.qa-flow-rail { flex: 0 0 28px; display: flex; flex-direction: column; align-items: center; }
.qa-flow-node { flex: 0 0 auto; width: 26px; height: 26px; border-radius: var(--qa-radius-pill); display: flex; align-items: center; justify-content: center; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-xs); font-weight: 600; background: var(--qa-fill-subtle); color: var(--qa-fill-primary); border: 1px solid var(--qa-border-3); }
.qa-flow-node-pass { background: var(--qa-success-fill); color: var(--qa-success-text); border-color: var(--qa-success-border); }
.qa-flow-node-fail { background: var(--qa-danger-fill); color: var(--qa-danger-text); border-color: var(--qa-danger-border); }
.qa-flow-connector { width: 1px; flex: 1 1 auto; min-height: 10px; background: var(--qa-border-2); display: flex; justify-content: center; align-items: center; height: 18px; color: var(--qa-text-tertiary); font-size: var(--qa-fs-sm); user-select: none; }
.qa-flow-body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; padding-bottom: 12px; }
.qa-flow-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qa-flow-title { font-size: var(--qa-fs-sm); font-weight: 600; }
.qa-flow-meta { font-size: var(--qa-fs-xs); color: var(--qa-text-secondary); }
.qa-flow-toggle { appearance: none; border: 0; background: transparent; padding: 0; font-size: var(--qa-fs-xs); color: var(--qa-fill-primary); cursor: pointer; }
.qa-flow-detail { display: flex; flex-direction: column; gap: 8px; padding: 8px 10px; border: 1px dashed var(--qa-border-2); border-radius: var(--qa-radius-md); background: var(--qa-bg-layer-1); }
.qa-flow-actions { display: flex; gap: 4px; margin-left: auto; }
.qa-flow-actions .qa-btn { padding: 2px 8px; }
.qa-step-editor { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--qa-border-1); border-radius: var(--qa-radius-md); background: var(--qa-bg-layer-1); }
.qa-step-editor-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qa-step-grid { display: grid; grid-template-columns: minmax(0,1.3fr) minmax(0,1fr); gap: 8px; }
.qa-run-summary { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.qa-run-total { font-size: var(--qa-fs-lg); font-weight: 600; }
.qa-workbench-top { flex: 0 0 auto; display: flex; border-bottom: 1px solid var(--qa-border-1); min-height: 52px; align-items: center !important; -webkit-app-region: drag; padding: 10px 20px; gap: 14px; background: var(--qa-bg-base); }
.qa-topnav { display: flex; min-width: 0; align-items: center; background: color-mix(in srgb, var(--qa-text-primary) 5%, transparent); flex-wrap: nowrap !important; overflow-x: auto; scrollbar-width: none; max-width: 100%; gap: 4px; padding: 3px; border-radius: var(--qa-radius-lg); }
.qa-topnav-item { appearance: none; background: transparent; cursor: pointer; border-bottom: 2px solid transparent; border: 0; font-weight: 500; line-height: 20px; color: var(--qa-text-secondary); white-space: nowrap; flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px !important; border-radius: var(--qa-radius-md); font-size: var(--qa-fs-base) !important; transition: background .12s ease, color .12s ease, box-shadow .12s ease; }
.qa-topnav-item:hover { color: var(--qa-text-primary); background: color-mix(in srgb, var(--qa-text-primary) 5%, transparent); }
.qa-topnav-item-active { border-bottom-color: var(--qa-fill-primary); color: var(--qa-text-primary); background: var(--qa-bg-layer-3); box-shadow: inset 0 0 0 .5px var(--qa-border-3); font-weight: 500; }
.qa-topnav-settings { margin-left: auto; height: 32px; padding: 0 12px; border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-3); background: var(--qa-bg-base); color: var(--qa-text-secondary); font-weight: 500; }
.qa-content-blank { padding: 0; }
.qa-settings-rows { display: flex; flex-direction: column; }
.qa-settings-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 16px; border-bottom: 1px solid var(--qa-border-1); }
.qa-settings-row:last-child { border-bottom: 0; }
.qa-settings-label { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.qa-settings-name { font-size: var(--qa-fs-sm); font-weight: 500; }
.qa-settings-hint { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-settings-group { border-top: 1px solid var(--qa-border-1); }
.qa-settings-group:first-child { border-top: 0; }
.qa-settings-group-head { padding: 9px 16px 3px; font-size: var(--qa-fs-xs); font-weight: 600; color: var(--qa-text-tertiary); background: var(--qa-bg-layer-1); }
.qa-settings-empty { padding: 8px 16px 12px; font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-switch { appearance: none; position: relative; flex: 0 0 auto; width: 36px; height: 20px; padding: 2px; border: 0; border-radius: var(--qa-radius-pill); background: var(--qa-border-3); cursor: pointer; transition: background .12s ease; }
.qa-switch-on { border-color: var(--qa-fill-primary); background: var(--qa-fill-primary)); }
.qa-switch:disabled { opacity: .4; cursor: not-allowed; }
.qa-switch-thumb { box-shadow: var(--qa-shadow-sm); position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: var(--qa-radius-pill); background: var(--qa-text-inverse); transition: left .12s ease; }
.qa-switch-on .qa-switch-thumb { left: 18px; }
.qa-api-list { display: flex; flex-direction: column; }
.qa-api-row { display: flex; flex-direction: column; gap: 10px; padding: 13px 16px; border-bottom: 1px solid var(--qa-border-1); }
.qa-api-row:last-child { border-bottom: 0; }
.qa-api-row-top { display: flex; align-items: flex-start; gap: 16px; }
.qa-api-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.qa-api-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qa-api-name { font-size: var(--qa-fs-base); font-weight: 500; }
.qa-api-source { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-api-meta { display: flex; align-items: center; gap: 8px; margin-top: 3px; flex-wrap: wrap; row-gap: 2px; justify-content: flex-start; }
.qa-api-actions { display: flex; align-items: center; gap: 12px; flex: 0 0 auto; padding-top: 2px; }
.qa-link { appearance: none; border: 0; background: transparent; padding: 2px 0; cursor: pointer; color: var(--qa-link); font-size: var(--qa-fs-base); border-radius: var(--qa-radius-sm); }
.qa-link:hover { text-decoration: underline; }
.qa-link:disabled { color: var(--qa-text-tertiary); cursor: not-allowed; text-decoration: none; }
.qa-method { display: inline-block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-xs); font-weight: 700; letter-spacing: .04em; padding: 1px 6px; border-radius: var(--qa-radius-sm); border: 1px solid transparent; }
.qa-method-get { border-color: var(--qa-success-border); background: color-mix(in srgb, var(--qa-success-text) 13%, transparent); color: color-mix(in srgb, var(--qa-success-text) 86%, var(--qa-text-primary)); border: 1px solid color-mix(in srgb, var(--qa-success-text) 30%, transparent); }
.qa-method-post { border-color: var(--qa-border-3); background: color-mix(in srgb, var(--qa-text-secondary) 13%, transparent); color: color-mix(in srgb, var(--qa-info-text) 86%, var(--qa-text-primary)); border: 1px solid color-mix(in srgb, var(--qa-text-secondary) 30%, transparent); }
.qa-method-put { background: var(--qa-warning-fill); color: var(--qa-warning-text); border-color: var(--qa-warning-border); }
.qa-method-patch { background: var(--qa-purple-fill); color: var(--qa-purple-text); border-color: var(--qa-purple-border); }
.qa-method-delete { border-color: var(--qa-danger-border); background: color-mix(in srgb, var(--qa-danger-text) 13%, transparent); color: color-mix(in srgb, var(--qa-danger-text) 86%, var(--qa-text-primary)); border: 1px solid color-mix(in srgb, var(--qa-danger-text) 30%, transparent); }
.qa-method-other { background: var(--qa-fill-subtle); color: var(--qa-text-secondary); border-color: var(--qa-border-2); }
.qa-inline-debug { margin: 0; padding: 12px 14px; border: 1px dashed var(--qa-border-2); border-radius: var(--qa-radius-md); background: var(--qa-bg-layer-1); display: flex; flex-direction: column; gap: 10px; }
.qa-deps-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.qa-deps-kpi-warn { border-color: var(--qa-warning-border); background: var(--qa-warning-fill); }
.qa-deps-kpi-warn .qa-num { color: var(--qa-warning-text); }
.qa-deps-kpi-warn h3 { color: var(--qa-text-primary); }
.qa-deps-loading { color: var(--qa-text-tertiary); font-size: var(--qa-fs-sm); }
.qa-deps-error-body { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 16px; }
.qa-deps-toolbar { border: 1px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-1); }
.qa-deps-layout { display: grid; grid-template-columns: 270px minmax(0,1fr); gap: 12px; align-items: start; }
.qa-deps-catalog { position: sticky; top: 0; overflow: hidden; }
.qa-deps-catalog-filter { padding: 10px 12px; border-bottom: 1px solid var(--qa-border-1); background: var(--qa-bg-layer-1); }
.qa-deps-catalog-select { width: 100%; }
.qa-deps-catalog-list { display: flex; flex-direction: column; max-height: 600px; overflow: auto; }
.qa-deps-catalog-item { appearance: none; border: 0; border-bottom: 1px solid var(--qa-border-1); background: var(--qa-bg-base); text-align: left; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; cursor: pointer; font: inherit; color: inherit; }
.qa-deps-catalog-item:last-child { border-bottom: 0; }
.qa-deps-catalog-item:hover { background: var(--qa-bg-layer-1); }
.qa-deps-catalog-item-active { background: var(--qa-fill-subtle); box-shadow: inset 0 0 0 .5px var(--qa-border-3); }
.qa-deps-catalog-line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.qa-deps-catalog-path { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-xs); color: var(--qa-text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qa-deps-catalog-name { font-size: var(--qa-fs-xs); color: var(--qa-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qa-deps-catalog-meta { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-deps-catalog-muted { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-deps-main { min-width: 0; }
.qa-deps-tabs { display: flex; align-items: center; border-bottom: .5px solid var(--qa-border-1); background: transparent; gap: 4px; padding: 6px 12px; flex-wrap: nowrap; }
.qa-deps-graph { position: relative; height: 520px; overflow: hidden; background-color: var(--qa-bg-layer-1); background-image: radial-gradient(var(--qa-border-2) 1px, transparent 1px); background-size: 18px 18px; cursor: grab; user-select: none; touch-action: none; }
.qa-deps-graph-dragging { cursor: grabbing; }
.qa-deps-graph-svg { display: block; width: 100%; height: 100%; }
.qa-deps-node { cursor: pointer; }
.qa-deps-node-active .qa-deps-node-card { stroke: var(--qa-fill-primary); stroke-width: 2; }
.qa-deps-node:focus { outline: none; }
.qa-deps-node:focus-visible .qa-deps-node-card { stroke: var(--qa-fill-primary); stroke-width: 2; stroke-dasharray: 4 3; }
.qa-deps-graph-toolbar { position: absolute; top: 10px; left: 12px; display: flex; gap: 4px; z-index: 1; }
.qa-deps-graph-toolbar .qa-btn { padding: 3px 8px; font-size: var(--qa-fs-xs); background: rgba(255,255,255,.94); }
.qa-deps-legend { position: absolute; left: 12px; bottom: 10px; z-index: 1; display: flex; align-items: center; gap: 10px; padding: 3px 8px; border-radius: var(--qa-radius-md); background: rgba(255,255,255,.94); border: 1px solid var(--qa-border-1); }
.qa-deps-legend-item { display: flex; align-items: center; gap: 4px; font-size: var(--qa-fs-xs); color: var(--qa-text-secondary); }
.qa-deps-legend-dot { display: inline-flex; align-items: center; justify-content: center; min-width: 34px; height: 15px; padding: 0 4px; border-radius: var(--qa-radius-sm); font-size: var(--qa-fs-xs); font-weight: 700; }
.qa-deps-graph-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 0 24px; color: var(--qa-text-tertiary); font-size: var(--qa-fs-sm); pointer-events: none; }
.qa-deps-graph-count { position: absolute; right: 12px; bottom: 10px; padding: 2px 8px; border: 1px solid var(--qa-border-2); border-radius: var(--qa-radius-sm); background: rgba(255,255,255,.9); color: var(--qa-text-secondary); font-size: var(--qa-fs-xs); pointer-events: none; }
.qa-deps-flow { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; }
.qa-deps-flow-group { border: 1px solid var(--qa-border-1); border-radius: var(--qa-radius-md); overflow: hidden; }
.qa-deps-flow-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 9px 12px; background: var(--qa-bg-layer-1); border-bottom: 1px solid var(--qa-border-1); }
.qa-deps-flow-name { min-width: 0; font-size: var(--qa-fs-sm); font-weight: 600; overflow-wrap: anywhere; }
.qa-deps-flow-count { margin-left: auto; font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-deps-flow-rows { display: flex; flex-direction: column; }
.qa-deps-flow-row { display: grid; grid-template-columns: minmax(110px,1fr) 20px minmax(0,1.6fr) auto minmax(90px,1fr); align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--qa-border-1); font-size: var(--qa-fs-xs); }
.qa-deps-flow-row:last-child { border-bottom: 0; }
.qa-deps-flow-row .qa-mono { overflow-wrap: anywhere; }
.qa-deps-flow-target { display: flex; align-items: center; gap: 6px; min-width: 0; }
.qa-deps-flow-target .qa-mono { overflow-wrap: anywhere; }
.qa-deps-arrow { text-align: center; color: var(--qa-text-tertiary); }
.qa-deps-param-in { display: inline-block; padding: 1px 6px; border-radius: var(--qa-radius-sm); border: 1px solid var(--qa-border-2); background: var(--qa-fill-subtle); color: var(--qa-text-secondary); font-size: var(--qa-fs-xs); font-weight: 600; }
.qa-deps-param-in-path { background: var(--qa-fill-subtle); border-color: var(--qa-border-3); color: var(--qa-fill-primary); }
.qa-deps-param-in-query { background: var(--qa-success-fill); border-color: var(--qa-success-border); color: var(--qa-success-text); }
.qa-deps-param-in-header { background: var(--qa-warning-fill); border-color: var(--qa-warning-border); color: var(--qa-warning-text); }
.qa-deps-param-in-body { background: var(--qa-purple-fill); border-color: var(--qa-purple-border); color: var(--qa-purple-text); }
.qa-deps-node-ref { display: flex; align-items: center; gap: 6px; min-width: 0; }
.qa-deps-node-ref .qa-mono { white-space: nowrap; }
.qa-deps-basis { max-width: 280px; color: var(--qa-text-secondary); overflow-wrap: anywhere; }
.qa-deps-table-wrap { overflow-x: auto; }
.qa-deps-table-wrap .qa-table { min-width: 860px; font-size: var(--qa-fs-xs); }
.qa-deps-table-wrap .qa-table th, .qa-deps-table-wrap .qa-table td { padding: 7px 8px; white-space: nowrap; }
.qa-deps-table-wrap .qa-badge { white-space: nowrap; }
.qa-deps-table-wrap .qa-table td.qa-deps-basis { min-width: 170px; white-space: normal; overflow-wrap: anywhere; }
.qa-web-list { display: flex; flex-direction: column; }
.qa-web-row { display: flex; flex-direction: column; gap: 8px; padding: 13px 16px; border-bottom: 1px solid var(--qa-border-1); }
.qa-web-row:last-child { border-bottom: 0; }
.qa-web-row-top { display: flex; align-items: flex-start; gap: 16px; }
.qa-web-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.qa-web-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qa-web-name { font-size: var(--qa-fs-base); font-weight: 600; }
.qa-web-desc { font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); line-height: 1.6; overflow-wrap: anywhere; }
.qa-web-meta { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-web-actions { display: flex; align-items: center; gap: 10px; flex: 0 0 auto; padding-top: 2px; }
.qa-web-editor { width: 100%; min-height: 380px; box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-sm); line-height: 1.6; padding: 10px 12px; border: 1px solid var(--qa-border-2); border-radius: var(--qa-radius-md); background: var(--qa-bg-layer-1); color: var(--qa-text-primary); resize: vertical; }
.qa-web-editor:focus { outline: none; border-color: var(--qa-fill-primary); box-shadow: var(--qa-shadow-sm); }
.qa-web-editor-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.qa-check { display: flex; align-items: center; gap: 6px; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); }
.qa-check input { margin: 0; }
.qa-evidence-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
.qa-evidence-item { border: 1px solid var(--qa-border-1); border-radius: var(--qa-radius-md); background: var(--qa-bg-layer-1); overflow: hidden; display: flex; flex-direction: column; }
.qa-evidence-img { display: block; width: 100%; height: auto; background: var(--qa-bg-base); }
.qa-evidence-caption { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; font-size: var(--qa-fs-xs); color: var(--qa-text-secondary); border-top: 1px solid var(--qa-border-1); }
.qa-badge-queued { border-color: var(--qa-text-secondary); background: color-mix(in srgb, var(--qa-text-primary) 7%, transparent); color: var(--qa-text-secondary); }
.qa-badge-running { border-color: var(--qa-info-border); background: color-mix(in srgb, var(--qa-fill-primary) 14%, transparent); color: color-mix(in srgb, var(--qa-fill-primary) 78%, var(--qa-text-primary)); }
.qa-badge-canceled { border-color: var(--qa-border-2); background: color-mix(in srgb, var(--qa-text-primary) 7%, transparent); color: var(--qa-text-tertiary); }
.qa-btn-danger { border-color: var(--qa-danger-border); background: var(--qa-bg-base); color: var(--qa-danger-text); box-shadow: inset 0 0 0 .5px var(--qa-border-3); }
.qa-btn-danger:hover:not(:disabled) { border-color: var(--qa-text-secondary); background: color-mix(in srgb, var(--qa-danger-text) 8%, transparent); }
.qa-table-actions .qa-btn-danger { color: var(--qa-danger-text); }
.qa-run-live { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; }
.qa-run-live-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 10px; border: 1px solid var(--qa-border-1); border-radius: var(--qa-radius-md); background: var(--qa-bg-layer-1); }
.qa-run-live-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-xs); color: var(--qa-text-secondary); }
.qa-run-live-name { flex: 1 1 auto; min-width: 120px; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qa-run-live-time { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-run-live-notice { margin: 0 16px 12px; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); background: var(--qa-text-secondary); border: 1px solid var(--qa-text-secondary); border-radius: var(--qa-radius-md); padding: 8px 10px; }
.qa-run-poll-note { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-module, .qa-page { color: var(--qa-text-primary); font-size: var(--qa-fs-base); -webkit-font-smoothing: antialiased; }
.qa-topnav-settings:hover { background: var(--qa-fill-hover)); color: var(--qa-text-primary); }
.qa-nowrap { white-space: nowrap; }
.qa-clamp-2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.qa-content-sub-text { flex: 1 1 auto; min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; text-overflow: ellipsis; }
.qa-content-sub .qa-info-tip { flex: 0 0 auto; margin-left: 0; margin-top: 2px; }
.qa-btn:hover:not(:disabled) { background: var(--qa-fill-hover)); }
.qa-btn:active:not(:disabled) { background: var(--qa-fill-active)); }
.qa-btn-primary:hover:not(:disabled) { background: var(--qa-fill-primary-hover); }
.qa-btn:focus-visible { outline: 2px solid var(--qa-fill-primary); outline-offset: 2px; }
.qa-file-btn { position: relative; overflow: hidden; cursor: pointer; }
.qa-table .qa-btn, .qa-table-actions .qa-btn, .qa-drawer .qa-table .qa-btn { height: 28px; padding: 0 10px; font-size: var(--qa-fs-sm); border-radius: var(--qa-radius-md); margin: 0; }
.qa-input, .qa-select, .qa-field input, .qa-field select, .qa-field textarea, .qa-toolbar input, .qa-toolbar select { height: 34px; border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-3); background: var(--qa-bg-layer-1); color: var(--qa-text-primary); font-size: var(--qa-fs-base); line-height: 1.5; padding: 0 12px; }
.qa-field textarea, .qa-input.qa-textarea { height: auto; min-height: 88px; padding: 10px 12px; line-height: 1.65; }
.qa-input:hover, .qa-select:hover, .qa-field input:hover, .qa-field select:hover, .qa-field textarea:hover, .qa-toolbar input:hover, .qa-toolbar select:hover { border-color: var(--qa-border-3); }
.qa-input:focus, .qa-select:focus, .qa-field input:focus, .qa-field select:focus, .qa-field textarea:focus, .qa-toolbar input:focus, .qa-toolbar select:focus { outline: none; border-color: var(--qa-fill-primary); box-shadow: none; }
.qa-input::placeholder, .qa-field input::placeholder, .qa-field textarea::placeholder { color: var(--qa-text-tertiary); }
.qa-table tbody tr:last-child td { border-bottom: 0; }
.qa-table tbody tr:hover td { background: color-mix(in srgb, var(--qa-text-primary) 3%, transparent); }
.qa-badge, .qa-pill, .qa-sev, .qa-defect-status { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px; border-radius: var(--qa-radius-pill); border: 0; font-size: var(--qa-fs-xs); font-weight: 500; line-height: 1; white-space: nowrap; }
.qa-tag { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: var(--qa-radius-pill); background: var(--qa-bg-layer-2); color: var(--qa-text-secondary); font-size: var(--qa-fs-sm); }
.qa-modal-mask { position: fixed; inset: 0; z-index: 1300; background: color-mix(in srgb, var(--qa-text-primary) 22%, transparent); backdrop-filter: blur(2px); display: flex; align-items: center; justify-content: center; padding: min(24px, 4vw); }
.qa-modal { overflow: auto; background: var(--qa-bg-layer-2); padding: 0 0 20px; gap: 0; animation: qaModalIn .14s cubic-bezier(.16,1,.3,1); display: flex; flex-direction: column; width: min(560px, calc(100vw - 24px), var(--qa-content-w, 560px)); max-height: calc(100vh - 32px); border-radius: var(--qa-radius-lg); box-shadow: var(--qa-shadow-lg); }
.qa-modal-title { margin: 0; padding: 22px 24px 0; font-size: var(--qa-fs-md); font-weight: 500; line-height: 24px; color: var(--qa-text-primary); }
.qa-modal-desc { margin: 8px 0 0; padding: 0 24px; font-size: var(--qa-fs-base); color: var(--qa-text-secondary); line-height: 1.7; }
.qa-modal > :not(.qa-modal-title):not(.qa-modal-desc):not(.qa-modal-foot) { margin: 16px 24px 0; }
.qa-modal .qa-field, .qa-modal .qa-form > label, .qa-modal .qa-form .qa-row > label { min-width: 0; }
.qa-modal input:not([type="checkbox"]):not([type="radio"]), .qa-modal select, .qa-modal textarea { max-width: 100%; box-sizing: border-box; }
.qa-modal-foot { position: sticky; bottom: 0; display: flex; justify-content: flex-end; gap: 8px; padding: 20px 24px 16px; background: var(--qa-bg-layer-2); }
.qa-toast { position: fixed; top: 40px; left: 50%; transform: translateX(-50%); background: var(--qa-toast-bg); color: var(--qa-toast-text); padding: 12px 16px; border-radius: var(--qa-radius-lg); font-size: var(--qa-fs-md); line-height: 22px; box-shadow: var(--qa-shadow-sm); z-index: 2000; max-width: min(640px,calc(100vw - 48px)); }
.qa-toast-error { background: var(--qa-danger-text); }
.qa-toast-right { left: auto; right: 24px; transform: none; top: 24px; max-width: min(420px,calc(100vw - 48px)); }
.qa-apk-drop-mask { position: fixed; inset: 0; z-index: 1800; background: color-mix(in srgb, var(--qa-text-primary) 28%, transparent); backdrop-filter: blur(3px); display: flex; align-items: center; justify-content: center; padding: 24px; pointer-events: none; }
.qa-apk-drop-card { width: min(440px,100%); background: var(--qa-bg-layer-2); border: 2px dashed var(--qa-fill-primary); border-radius: var(--qa-radius-lg); padding: 28px 24px; text-align: center; box-shadow: var(--qa-shadow-sm); display: flex; flex-direction: column; gap: 8px; align-items: center; }
.qa-apk-drop-card.qa-apk-drop-reject { border-color: var(--qa-danger-text); }
.qa-apk-drop-title { font-size: var(--qa-fs-md); font-weight: 600; color: var(--qa-text-primary); }
.qa-apk-drop-desc { font-size: var(--qa-fs-base); color: var(--qa-text-secondary); line-height: 1.6; }
.qa-empty-icon { color: var(--qa-text-tertiary); opacity: .9; line-height: 0; }
.qa-empty-title { font-size: var(--qa-fs-md); font-weight: 500; color: var(--qa-text-tertiary); }
.qa-empty-desc { font-size: var(--qa-fs-base); color: var(--qa-text-tertiary); line-height: 1.7; max-width: 460px; }
.qa-empty-action { margin-top: 6px; }
.qa-empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 16px; text-align: center; }
.qa-empty-title, .qa-empty-desc, .qa-empty-action { display: block; }
.qa-positive-state { display: flex; align-items: center; gap: 8px; padding: 14px 4px; }
.qa-loading { display: inline-flex; align-items: center; gap: 8px; color: var(--qa-text-tertiary); font-size: var(--qa-fs-base); }
.qa-spinner { width: 14px; height: 14px; border-radius: var(--qa-radius-pill); border: 2px solid var(--qa-border-2); border-top-color: var(--qa-fill-primary); animation: qa-spin .7s linear infinite; }
.qa-followup-actions { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 16px 6px; }
.qa-planned-links { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.qa-quick-links { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.qa-select-wrap { position: relative; display: inline-flex; min-width: 132px; max-width: 100%; }
.qa-field > .qa-select-wrap, .qa-form > label > .qa-select-wrap { width: 100%; }
.qa-select-trigger { width: 100%; height: 34px; padding: 0 10px 0 12px; border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-3); background: var(--qa-bg-layer-3)); color: var(--qa-text-primary); font: inherit; font-size: var(--qa-fs-base); line-height: 1; display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; text-align: left; transition: border-color .12s ease, background .12s ease; box-sizing: border-box; }
.qa-select-trigger:hover:not(:disabled) { border-color: var(--qa-border-3); background: var(--qa-fill-hover)); }
.qa-select-trigger:focus-visible, .qa-select-trigger[aria-expanded="true"] { border-color: var(--qa-fill-primary); outline: none; }
.qa-select-trigger:disabled { opacity: .45; cursor: not-allowed; }
.qa-select-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
.qa-select-chevron { flex: 0 0 auto; color: var(--qa-text-secondary); transition: transform .14s ease; }
.qa-select-trigger[aria-expanded="true"] .qa-select-chevron { transform: rotate(180deg); }
.qa-select-menu { position: absolute; top: calc(100% + 6px); left: 0; min-width: 100%; width: max-content; max-width: 340px; max-height: 280px; overflow-y: auto; z-index: 1050; padding: 6px; border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-2); box-shadow: var(--qa-shadow-lg); display: flex; flex-direction: column; gap: 2px; box-sizing: border-box; }
.qa-select-menu-up { top: auto; bottom: calc(100% + 6px); }
.qa-select-search { position: sticky; top: 0; z-index: 1; padding: 2px 2px 6px; background: inherit; }
.qa-select-search-input { width: 100%; height: 32px; box-sizing: border-box; font-size: var(--qa-fs-base); }
.qa-select-empty { padding: 10px 8px; font-size: var(--qa-fs-sm); color: var(--qa-text-tertiary); text-align: center; }
.qa-select-option { width: 100%; border: 0; border-radius: var(--qa-radius-lg); padding: 8px 10px; background: transparent; color: var(--qa-text-primary); font: inherit; font-size: var(--qa-fs-base); line-height: 1.4; display: flex; align-items: center; justify-content: space-between; gap: 10px; text-align: left; cursor: pointer; transition: background .1s ease; }
.qa-select-option:hover:not(:disabled) { background: var(--qa-fill-hover)); }
.qa-select-option-active { background: color-mix(in srgb, var(--qa-fill-primary) 10%, transparent); font-weight: 500; }
.qa-select-option:disabled { opacity: .42; cursor: not-allowed; }
.qa-select-check { flex: 0 0 auto; color: var(--qa-fill-primary); }
.qa-exp-badge { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: var(--qa-radius-pill); font-size: var(--qa-fs-xs); font-weight: 500; line-height: 1; letter-spacing: .01em; flex: 0 0 auto; background: color-mix(in srgb, var(--qa-warning-text) 14%, transparent); color: color-mix(in srgb, var(--qa-warning-text) 78%, var(--qa-text-primary)); }
.qa-subnav-title:hover { background: var(--qa-fill-hover)); }
.qa-subnav-title-chevron { flex: 0 0 auto; color: var(--qa-text-secondary); transition: transform .14s ease; }
.qa-subnav-title-collapsed .qa-subnav-title-chevron { transform: rotate(-90deg); }
.qa-subnav-item-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qa-tree-wrap { width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box; overflow-x: hidden; }
.qa-tree-wrap .qa-input { width: 100%; max-width: 100%; box-sizing: border-box; }
.qa-tree-card { width: 100%; box-sizing: border-box; border: .5px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-2); overflow: hidden; }
.qa-topnav::-webkit-scrollbar { display: none; }
.qa-workbench-top-inset { padding-left: var(--qa-traffic-inset) !important; }
.qa-workbench-top-left { container-type: inline-size; container-name: qa-top; display: flex; align-items: center; min-width: 0; flex: 1; gap: 10px; }
.qa-tree-parent { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; border-bottom: .5px solid var(--qa-border-1); }
.qa-tree-parent:last-child { border-bottom: 0; }
.qa-tree-parent-btn { display: flex; align-items: center; gap: 8px; border: 0; background: transparent; padding: 0; cursor: pointer; color: var(--qa-text-primary); font: inherit; font-size: var(--qa-fs-md); font-weight: 600; flex: 1; text-align: left; min-width: 0; }
.qa-tree-parent-meta { font-size: var(--qa-fs-sm); font-weight: 400; color: var(--qa-text-tertiary); }
.qa-tree-children { background: var(--qa-bg-layer-1); padding: 4px 14px 8px 34px; display: flex; flex-direction: column; gap: 2px; border-bottom: .5px solid var(--qa-border-1); }
.qa-tree-child { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 0; font-size: var(--qa-fs-base); color: var(--qa-text-secondary); }
.qa-qs-section { display: flex; flex-direction: column; gap: 16px; margin-bottom: 12px; }
.qa-qs-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.qa-qs-card { display: flex; flex-direction: column; gap: 12px; padding: 20px; border: .5px solid var(--qa-border-2)); background: var(--qa-bg-layer-2); text-align: left; cursor: pointer; min-height: 142px; box-sizing: border-box; border-radius: var(--qa-radius-lg); transition: border-color .15s ease, background .15s ease, transform .15s ease, box-shadow .15s ease; }
.qa-qs-card:hover { border-color: var(--qa-fill-primary); background: color-mix(in srgb, var(--qa-fill-primary) 3%, var(--qa-bg-layer-2)); transform: translateY(-1px); box-shadow: var(--qa-shadow-lg); }
.qa-qs-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.qa-qs-card-title { font-size: var(--qa-fs-md); font-weight: 600; color: var(--qa-text-primary); }
.qa-qs-card-tag { font-size: var(--qa-fs-xs); padding: 2px 8px; border-radius: var(--qa-radius-pill); background: var(--qa-fill-subtle); color: var(--qa-fill-primary); font-weight: 500; flex: 0 0 auto; }
.qa-qs-card-desc { font-size: var(--qa-fs-base); line-height: 1.65; color: var(--qa-text-secondary); flex: 1; }
.qa-qs-card-cta { font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-fill-primary); margin-top: 2px; }
.qa-major-heading { font-size: var(--qa-fs-lg); font-weight: 600; line-height: 1.35; color: var(--qa-text-primary); margin: 0; display: flex; align-items: center; gap: 8px; }
.qa-section-heading { display: flex; align-items: center; gap: 8px; font-size: var(--qa-fs-md); font-weight: 600; letter-spacing: -0.01em; line-height: 1.35; margin: 16px 0 4px; color: var(--qa-text-primary); }
.qa-btn-icon { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; }
.qa-workbench-top-right { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
.qa-subnav-toggle { width: 30px; height: 30px; padding: 0; border-radius: var(--qa-radius-md); border: .5px solid transparent; background: transparent; color: var(--qa-text-secondary); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex: 0 0 auto; transition: background .12s ease, color .12s ease, border-color .12s ease; }
.qa-subnav-toggle:hover { background: var(--qa-fill-hover)); color: var(--qa-text-primary); }
.qa-subnav-toggle:focus-visible { outline: 2px solid var(--qa-fill-primary); outline-offset: 1px; }
.qa-workbench-top button, .qa-workbench-top a, .qa-workbench-top nav, .qa-workbench-top input, .qa-workbench-top select, .qa-workbench-top .qa-workspace-select { -webkit-app-region: no-drag; }
.qa-workbench-top-tight .qa-topnav-item:not(.qa-topnav-item-active) .qa-topnav-label { display: none; }
.qa-workbench-top-tight .qa-topnav-item:not(.qa-topnav-item-active) { padding: 0 9px !important; }
.qa-workbench-top-tight .qa-topnav-item-active { background: var(--qa-bg-layer-2); border: .5px solid var(--qa-border-2); }
.qa-subnav-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 4px 8px 8px; min-height: 30px; margin-bottom: 4px; border-bottom: .5px solid var(--qa-border-1); }
.qa-subnav-head-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--qa-fs-base); font-weight: 650; letter-spacing: 0.01em; color: var(--qa-text-primary); }
.qa-workspace-select .qa-select-wrap { min-width: 156px; max-width: 220px; }
.qa-workspace-select .qa-select-trigger { height: 32px; border-radius: var(--qa-radius-lg); font-size: var(--qa-fs-base); }
.qa-help-link { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: var(--qa-radius-lg); color: var(--qa-text-secondary); text-decoration: none; flex: none; }
.qa-help-link:hover { background: var(--qa-fill-hover)); color: var(--qa-text-primary); }
.qa-help-link:focus-visible { outline: none; box-shadow: var(--qa-shadow-sm); }
.qa-workbench-top-compact .qa-help-link { width: 44px; height: 44px; border-radius: var(--qa-radius-lg); }
.qa-workspace-select .qa-select-menu { right: 0; left: auto; max-width: 280px; }
.qa-ws-row { position: relative; display: flex; align-items: center; }
.qa-ws-row .qa-select-option { flex: 1; min-width: 0; }
.qa-ws-remove { position: absolute; right: 6px; width: 22px; height: 22px; border: 0; border-radius: var(--qa-radius-md); background: transparent; color: var(--qa-text-tertiary); display: none; align-items: center; justify-content: center; cursor: pointer; }
.qa-ws-row:hover .qa-ws-remove, .qa-ws-remove:focus-visible { display: inline-flex; }
.qa-ws-remove:hover { background: var(--qa-fill-hover)); color: var(--qa-danger-text); }
.qa-ws-stale { cursor: default; opacity: .6; }
.qa-ws-stale-tag { flex: 0 0 auto; margin-right: 24px; font-size: var(--qa-fs-xs); color: var(--qa-danger-text); }
.qa-ws-registry { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.qa-ws-registry-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.qa-ws-registry-title { font-size: var(--qa-fs-md); font-weight: 500; color: var(--qa-text-primary); }
.qa-ws-registry-row { display: flex; align-items: center; gap: 10px; padding: 8px 4px; border-top: .5px solid var(--qa-border-2); }
.qa-ws-registry-row > .qa-ws-picker-text { flex: 1; }
.qa-ws-registry-row-stale { opacity: .7; }
.qa-ws-divider { height: .5px; margin: 4px 2px; background: var(--qa-border-2); }
.qa-ws-add { justify-content: flex-start; color: var(--qa-fill-primary); }
.qa-ws-picker { display: flex; flex-direction: column; gap: 10px; }
.qa-ws-picker-list { max-height: 300px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
.qa-ws-picker-item { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: var(--qa-radius-lg); cursor: pointer; }
.qa-ws-picker-item:hover { background: var(--qa-fill-hover)); }
.qa-ws-picker-item > input[type="checkbox"] { width: 16px; height: 16px; flex: 0 0 auto; accent-color: var(--qa-fill-primary); }
.qa-ws-picker-text { display: flex; flex-direction: column; min-width: 0; }
.qa-ws-picker-title { font-size: var(--qa-fs-base); color: var(--qa-text-primary); }
.qa-ws-picker-path { font-size: var(--qa-fs-sm); color: var(--qa-text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qa-table .qa-select-wrap { max-width: 220px; }
.qa-switch:focus-visible { outline: 2px solid var(--qa-fill-primary); outline-offset: 2px; }
.qa-tabs, .qa-seg { display: inline-flex; gap: 2px; align-items: center; padding: 2px; border-radius: var(--qa-radius-lg); background: color-mix(in srgb, var(--qa-text-primary) 5%, var(--qa-bg-base)); width: max-content; }
.qa-tab, .qa-seg-item { height: 30px; padding: 0 12px; border: 0; border-radius: var(--qa-radius-lg); background: transparent; color: var(--qa-text-secondary); font-size: var(--qa-fs-md); font-weight: 500; line-height: 1; cursor: pointer; }
.qa-tab:hover, .qa-seg-item:hover { color: var(--qa-text-primary); }
.qa-tab-active, .qa-seg-item-active { background: var(--qa-bg-base); color: var(--qa-fill-primary); box-shadow: var(--qa-shadow-sm); }
.qa-seg-item-active { font-weight: 500; }
.qa-kpis-5 { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.qa-table td:last-child { white-space: nowrap; }
.qa-table td .qa-row { flex-wrap: nowrap; }
[data-qa-cards="1"] .qa-table td .qa-row { flex-wrap: wrap; }
.qa-table td.qa-mono { white-space: nowrap; }
.qa-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.qa-table td.qa-col-name { min-width: 180px; max-width: 200px; }
.qa-table td.qa-col-title { max-width: none; }
.qa-table td.qa-table-actions { white-space: nowrap; flex-wrap: nowrap; row-gap: 6px; }
.qa-table th.qa-nowrap, .qa-table td.qa-nowrap { white-space: nowrap; width: 1%; }
.qa-table td.qa-col-method { max-width: 240px; }
.qa-table td.qa-col-method .qa-mono { display: inline-block; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: middle; }
.qa-content .qa-table th, .qa-content .qa-table td { padding: 10px 12px; }
.qa-table-fixed { table-layout: fixed; width: 100%; }
.qa-content .qa-table .qa-table-actions .qa-btn { padding: 0 8px; }
.qa-content .qa-table .qa-table-actions { gap: 4px; }
.qa-kpi-note { font-size: var(--qa-fs-sm); color: var(--qa-text-tertiary); line-height: 1.6; }
.qa-flow-steps { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 12px; }
.qa-flow-step { display: flex; flex-direction: column; gap: 6px; padding: 16px 18px; border: .5px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-2); }
.qa-flow-step-no { width: 24px; height: 24px; border-radius: var(--qa-radius-pill); background: var(--qa-fill-subtle); color: var(--qa-fill-primary); font-size: var(--qa-fs-sm); font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
.qa-flow-step-title { font-size: var(--qa-fs-md); font-weight: 500; color: var(--qa-text-primary); }
.qa-flow-step-desc { font-size: var(--qa-fs-base); color: var(--qa-text-tertiary); line-height: 1.6; }
.qa-flow-step-value { font-size: var(--qa-fs-lg); font-weight: 500; color: var(--qa-text-primary); line-height: 1.2; }
.qa-planned { display: flex; flex-direction: column; gap: 14px; padding: 24px; }
.qa-planned-head { display: flex; align-items: center; gap: 10px; }
.qa-planned-kicker { font-size: var(--qa-fs-base); color: var(--qa-text-tertiary); }
.qa-planned-reason { margin: 0; font-size: var(--qa-fs-base); line-height: 1.8; color: var(--qa-text-secondary); }
.qa-planned-now { border: .5px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-1); padding: 14px 16px; }
.qa-planned-now strong { display: block; font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-text-secondary); margin-bottom: 6px; }
.qa-planned-now ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
.qa-planned-now li { font-size: var(--qa-fs-base); line-height: 1.7; color: var(--qa-text-primary); }
.qa-row-actions { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; }
.qa-row-actions-more { position: relative; display: inline-flex; }
.qa-row-actions-more-btn-open { background: var(--qa-fill-hover)); }
.qa-table tbody > tr > td.qa-row-actions-host-open { z-index: 6 !important; }
.qa-row-actions-menu { position: absolute; top: calc(100% + 4px); right: 0; z-index: 30; min-width: 172px; padding: 4px; border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-1); background: var(--dsw-alias-bg-overlay,var(--qa-bg-base)); box-shadow: var(--qa-shadow-lg); display: flex; flex-direction: column; gap: 2px; }
.qa-row-actions-item { display: flex; align-items: center; width: 100%; min-height: 30px; padding: 5px 9px; border: 0; border-radius: var(--qa-radius-md); background: transparent; color: var(--qa-text-primary); font: inherit; font-size: var(--qa-fs-base); text-align: left; white-space: nowrap; cursor: pointer; }
.qa-row-actions-menu-up { top: auto; bottom: calc(100% + 4px); }
.qa-row-actions-item:hover { background: var(--qa-fill-hover)); }
.qa-row-actions-item:disabled { color: var(--qa-text-tertiary); cursor: not-allowed; }
.qa-row-actions-item-danger { color: var(--dsw-alias-label-danger,var(--qa-text-secondary)); }
.qa-panel-head > .qa-panel-head-actions { flex: 1 1 auto; min-width: 0; flex-wrap: nowrap; justify-content: flex-end; align-items: center; }
.qa-panel-head > .qa-panel-head-actions > .qa-search-wrap-grow, .qa-panel-head > .qa-panel-head-actions > .qa-filter-search { flex: 1 1 240px; min-width: 140px; max-width: 360px; }
.qa-panel-head > .qa-panel-head-actions > .qa-btn { flex: 0 0 auto; }
.qa-panel-filters { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; row-gap: 8px; padding: 12px 16px; border-bottom: .5px solid var(--qa-border-1); }
.qa-content[data-qa-w="xs"] .qa-panel-head > .qa-panel-head-actions { flex-wrap: wrap; }
.qa-toolbar-spread { flex-wrap: nowrap; }
.qa-toolbar-spread > .qa-toolbar-info { flex: 1 1 auto; min-width: 0; flex-wrap: nowrap; }
.qa-toolbar-spread > .qa-toolbar-info .qa-search-wrap-grow, .qa-toolbar-spread > .qa-toolbar-info > .qa-input.qa-filter-search { flex: 1 1 240px; max-width: 360px; min-width: 140px; }
.qa-toolbar-spread > .qa-toolbar-info > .qa-select-wrap, .qa-toolbar-spread > .qa-toolbar-info > .qa-select { flex: 0 0 auto; }
.qa-toolbar-spread > .qa-btn { flex: 0 0 auto; }
.qa-content[data-qa-w="xs"] .qa-toolbar-spread { flex-wrap: wrap; }
.qa-content[data-qa-w="xs"] .qa-toolbar-spread > .qa-toolbar-info { flex: 1 1 100%; flex-wrap: wrap; gap: 8px; }
.qa-content[data-qa-w="xs"] .qa-toolbar-spread > .qa-toolbar-info .qa-search-wrap-grow, .qa-content[data-qa-w="xs"] .qa-toolbar-spread > .qa-toolbar-info > .qa-input.qa-filter-search { flex: 1 1 90px; min-width: 90px; max-width: none; }
.qa-content[data-qa-w="xs"] .qa-toolbar-spread > .qa-btn { margin-left: auto; }
.qa-form > label { display: flex; flex-direction: column; gap: 6px; font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-text-primary); }
.qa-form > label > input:not(.qa-input):not([type="checkbox"]):not([type="radio"]), .qa-form > label > select:not(.qa-select), .qa-form > label > textarea { width: 100%; box-sizing: border-box; font: inherit; font-size: var(--qa-fs-base); font-weight: 400; color: var(--qa-text-primary); background: var(--qa-bg-layer-1); border: .5px solid var(--qa-border-3); border-radius: var(--qa-radius-lg); padding: 0 12px; height: 34px; outline: none; transition: border-color .15s ease; }
.qa-form > label > textarea { height: auto; min-height: 140px; padding: 9px 12px; line-height: 1.65; resize: vertical; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.qa-form > label > input:focus, .qa-form > label > select:focus, .qa-form > label > textarea:focus { border-color: var(--qa-fill-primary); }
.qa-form > label > input::placeholder, .qa-form > label > textarea::placeholder { color: var(--qa-text-tertiary); }
.qa-form .qa-row > label { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-text-primary); }
.qa-form .qa-row > label > input:not(.qa-input):not([type="checkbox"]):not([type="radio"]), .qa-form .qa-row > label > select:not(.qa-select), .qa-form .qa-row > label > textarea { width: 100%; box-sizing: border-box; font: inherit; font-size: var(--qa-fs-base); font-weight: 400; color: var(--qa-text-primary); background: var(--qa-bg-layer-1); border: .5px solid var(--qa-border-3); border-radius: var(--qa-radius-lg); padding: 0 12px; height: 34px; outline: none; }
.qa-form .qa-row > label > textarea { height: auto; min-height: 120px; padding: 9px 12px; line-height: 1.65; resize: vertical; }
.qa-form-actions > button:not(.qa-btn) { height: 36px; padding: 0 14px; border: 0; border-radius: var(--qa-radius-lg); background: var(--qa-fill-primary); color: var(--qa-text-inverse); font-size: var(--qa-fs-md); font-weight: 500; cursor: pointer; }
.qa-form-actions > button:not(.qa-btn):disabled { opacity: .4; cursor: not-allowed; }
.qa-field > input:not(.qa-input):not([type="checkbox"]):not([type="radio"]), .qa-field > select:not(.qa-select), .qa-field > textarea, .qa-drawer label > input:not(.qa-input):not([type="checkbox"]):not([type="radio"]), .qa-drawer label > select:not(.qa-select), .qa-drawer label > textarea { width: 100%; box-sizing: border-box; font: inherit; font-size: var(--qa-fs-base); font-weight: 400; color: var(--qa-text-primary); background: var(--qa-bg-layer-1); border: .5px solid var(--qa-border-3); border-radius: var(--qa-radius-lg); padding: 0 12px; height: 34px; outline: none; transition: border-color .15s ease; }
.qa-field > textarea, .qa-drawer label > textarea { height: auto; min-height: 120px; padding: 9px 12px; line-height: 1.65; resize: vertical; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.qa-field > input:focus, .qa-field > select:focus, .qa-field > textarea:focus, .qa-drawer label > input:focus, .qa-drawer label > select:focus, .qa-drawer label > textarea:focus { border-color: var(--qa-fill-primary); }
.qa-drawer label { display: block; margin: 12px 0 6px; font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-text-primary); }
.qa-drawer label > input[type="checkbox"], .qa-drawer label > input[type="radio"] { width: 16px; height: 16px; margin-right: 6px; accent-color: var(--qa-fill-primary); }
.qa-list-nav { display: flex; flex-direction: column; gap: 2px; padding: 8px; }
.qa-list-nav-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; height: 34px; padding: 0 10px; border: 0; border-radius: var(--qa-radius-md); background: transparent; color: var(--qa-text-primary); font-size: var(--qa-fs-base); text-align: left; cursor: pointer; }
.qa-list-nav-item:hover { background: var(--qa-fill-hover)); }
.qa-list-nav-item-active { background: var(--qa-fill-active); font-weight: 500; }
.qa-list-nav-type { font-size: var(--qa-fs-sm); color: var(--qa-text-tertiary); }
.qa-input:focus, .qa-select:focus, .qa-field input:focus, .qa-field textarea:focus, .qa-field select:focus, .qa-form input:focus, .qa-form select:focus, .qa-form textarea:focus, .qa-drawer input:focus, .qa-drawer select:focus, .qa-drawer textarea:focus { box-shadow: none; outline: none; border-color: var(--qa-fill-primary); }
.qa-page-head { margin: 0; flex-wrap: wrap; row-gap: 10px; }
.qa-page-head-text { min-width: 0; flex: 1 1 240px; }
.qa-page-actions { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; flex-wrap: wrap; max-width: 100%; }
.qa-page-actions .qa-seg { flex: 0 0 auto; }
.qa-flow-step-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; padding-top: 4px; }
.qa-flow-step-actions .qa-btn { min-width: 0; }
.qa-followup-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.qa-kanban { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 12px; padding: 14px 16px; }
.qa-kanban-col { display: flex; flex-direction: column; gap: 8px; min-width: 0; background: var(--qa-bg-layer-1); border: 0.5px solid var(--qa-border-1); border-radius: var(--qa-radius-lg); padding: 10px; }
.qa-kanban-col-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 2px 6px; border-bottom: 0.5px solid var(--qa-border-1); }
.qa-kanban-col-title { display: flex; align-items: center; gap: 6px; font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-text-primary); }
.qa-kanban-count { min-width: 20px; height: 20px; padding: 0 6px; border-radius: var(--qa-radius-pill); background: var(--qa-bg-layer-2)); color: var(--qa-text-secondary); font-size: var(--qa-fs-xs); display: inline-flex; align-items: center; justify-content: center; }
.qa-kanban-cards { display: flex; flex-direction: column; gap: 8px; min-height: 44px; }
.qa-kanban-card { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: var(--qa-radius-lg); cursor: pointer; border: 0.5px solid var(--qa-border-2); background: var(--qa-bg-base); transition: border-color .15s ease, box-shadow .15s ease; }
.qa-kanban-card:hover { border-color: var(--qa-border-3); box-shadow: var(--qa-shadow-sm); }
.qa-kanban-card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.qa-kanban-card-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-kanban-title { font-size: var(--qa-fs-base); line-height: 18px; color: var(--qa-text-primary); cursor: pointer; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.qa-kanban-title:hover { color: var(--qa-link); }
.qa-kanban-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-kanban-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.qa-kanban-empty { padding: 14px 8px; text-align: center; font-size: var(--qa-fs-sm); color: var(--qa-text-tertiary); border: 1px dashed var(--qa-border-2); border-radius: var(--qa-radius-lg); }
.qa-trace-summary { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 10px; }
.qa-trace-docs { max-width: 220px; color: var(--qa-text-secondary); font-size: var(--qa-fs-sm); }
.qa-trace-bar { display: flex; align-items: center; gap: 8px; min-width: 150px; }
.qa-trace-bar-track { flex: 1 1 auto; height: 6px; border-radius: var(--qa-radius-pill); background: var(--qa-bg-layer-2)); overflow: hidden; }
.qa-trace-bar-fill { height: 100%; border-radius: var(--qa-radius-pill); background: var(--qa-fill-primary); }
.qa-trace-unattributed { background: var(--qa-bg-layer-1); }
.qa-trace-table-wrap { overflow-x: auto; }
.qa-content::-webkit-scrollbar { width: 10px; height: 10px; }
.qa-content::-webkit-scrollbar-thumb { background: var(--dsw-alias-scrollbar-bg-l1,var(--qa-text-secondary)); border-radius: var(--qa-radius-pill); border: 3px solid transparent; background-clip: content-box; }
.qa-content::-webkit-scrollbar-track { background: transparent; }
.qa-module, .qa-module-body, .qa-content, .qa-stack, .qa-panel { min-width: 0; max-width: 100%; box-sizing: border-box; }
.qa-table-scroll { width: 100%; max-width: 100%; overflow-x: auto; overflow-y: visible; -webkit-overflow-scrolling: touch; }
.qa-table-scroll::-webkit-scrollbar { height: 8px; }
.qa-table-scroll::-webkit-scrollbar-thumb { background: var(--dsw-alias-scrollbar-bg-l1,var(--qa-text-secondary)); border-radius: var(--qa-radius-pill); }
.qa-table-scroll > .qa-table { width: 100%; min-width: 760px; }
.qa-table-scroll > .qa-table.qa-table-fixed { table-layout: auto; min-width: 820px; }
.qa-table-scroll > .qa-table.qa-table-fixed.qa-table-cols-fixed { table-layout: fixed; min-width: 820px; }
.qa-drawer .qa-table-scroll > .qa-table { min-width: 100%; }
.qa-content .qa-table-scroll { max-height: calc(100vh - 240px); overflow-y: auto; }
.qa-content .qa-table thead th { position: sticky; top: 0; z-index: 3; background: var(--qa-bg-layer-1); }
.qa-content .qa-table [data-qa-actions="1"] { position: sticky; right: 0; z-index: 2; background: var(--qa-bg-layer-2); box-shadow: var(--qa-shadow-md); }
.qa-content .qa-table thead th[data-qa-actions="1"] { z-index: 4; background: var(--qa-bg-layer-1); }
.qa-content .qa-table tbody tr:hover td[data-qa-actions="1"] { background: color-mix(in srgb, var(--qa-text-primary) 3%, var(--qa-bg-layer-2)); }
.qa-content .qa-table-frame[data-qa-cards="1"] [data-qa-actions="1"] { position: static; box-shadow: none; }
.qa-pager { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 4px 2px; }
.qa-pager .qa-hint { margin: 0; }
.qa-nav-ico { flex: 0 0 auto; opacity: .78; }
.qa-topnav-item-active .qa-nav-ico, .qa-subnav-item-active .qa-nav-ico { opacity: 1; }
.qa-subnav-parent-link { width: 100%; border: 0; background: transparent; padding: 7px 10px; border-radius: var(--qa-radius-md); margin-bottom: 4px; display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; font: inherit; font-size: var(--qa-fs-base); font-weight: 600; color: var(--qa-text-primary); text-align: left; transition: background .12s ease, color .12s ease; }
.qa-subnav-parent-link:hover { background: var(--qa-fill-hover)); }
.qa-subnav-parent-link-active { background: var(--qa-fill-active); color: var(--qa-text-primary); }
.qa-subnav-item-main { display: inline-flex; align-items: center; gap: 7px; min-width: 0; overflow: hidden; }
.qa-core-pill { display: inline-flex; align-items: center; height: 18px; padding: 0 7px; border-radius: var(--qa-radius-pill); font-size: var(--qa-fs-xs); font-weight: 500; background: color-mix(in srgb, var(--qa-fill-primary) 12%, transparent); color: var(--qa-fill-primary); }
.qa-search-wrap { position: relative; display: inline-flex; align-items: center; min-width: 0; }
.qa-search-wrap-grow { flex: 1 1 220px; min-width: 160px; }
.qa-search-ico { position: absolute; left: 11px; color: var(--qa-text-tertiary); pointer-events: none; z-index: 1; }
.qa-search-input { padding-left: 32px !important; width: 100%; box-sizing: border-box; height: 34px; border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-3); background: var(--qa-bg-layer-1); font-size: var(--qa-fs-base); color: var(--qa-text-primary); }
.qa-info-tip { position: relative; display: inline-flex; align-items: center; vertical-align: middle; margin-left: 5px; outline: none; }
.qa-info-tip-btn { width: 18px; height: 18px; border-radius: var(--qa-radius-pill); display: inline-flex; align-items: center; justify-content: center; background: transparent; color: var(--qa-text-tertiary); cursor: help; transition: color .12s ease; }
.qa-info-tip:hover .qa-info-tip-btn, .qa-info-tip:focus-within .qa-info-tip-btn { background: transparent; color: var(--qa-text-primary); }
.qa-info-tip-pop { position: fixed; left: 0; top: 0; z-index: 1400; width: max-content; max-width: min(340px, calc(100vw - 24px)); padding: 10px 14px; border-radius: var(--qa-radius-lg); background: var(--qa-text-secondary); color: var(--qa-bg-base); font-size: var(--qa-fs-base); font-weight: 400; line-height: 1.6; white-space: normal; text-align: left; box-shadow: var(--qa-shadow-md); pointer-events: none; opacity: 0; transform: translateY(-2px); transition: opacity .14s ease, transform .14s ease; }
.qa-info-tip:hover .qa-info-tip-pop, .qa-info-tip:focus-within .qa-info-tip-pop { opacity: 1; transform: translateY(0); }
.qa-qs-box { border: .5px solid var(--qa-border-2)); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-2); padding: 20px 24px; display: flex; flex-direction: column; gap: 18px; margin-bottom: 16px; }
.qa-qs-box-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.qa-qs-box-head > div { flex: 1 1 auto; min-width: 0; }
.qa-qs-box-title { margin: 0; font-size: var(--qa-fs-md); font-weight: 600; color: var(--qa-text-primary); }
.qa-qs-box-sub { margin: 4px 0 0; font-size: var(--qa-fs-base); color: var(--qa-text-tertiary); }
.qa-qs-box-toggle { flex: 0 0 auto; white-space: nowrap; border: 0; background: transparent; cursor: pointer; font: inherit; font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-fill-primary); padding: 2px 6px; border-radius: var(--qa-radius-sm); }
.qa-qs-box-toggle:hover { background: color-mix(in srgb, var(--qa-fill-primary) 8%, transparent); }
.qa-qs-steps-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px 28px; }
.qa-qs-steps-grid-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.qa-qs-step-item { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; min-width: 0; padding: 4px 0; }
.qa-qs-step-main { display: flex; align-items: flex-start; gap: 12px; min-width: 0; flex: 1; }
.qa-qs-step-badge { width: 24px; height: 24px; border-radius: var(--qa-radius-pill); flex: 0 0 auto; margin-top: 1px; border: 1px solid var(--qa-border-3); background: var(--qa-bg-layer-1); color: var(--qa-text-secondary); font-size: var(--qa-fs-sm); font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
.qa-qs-step-item-first .qa-qs-step-badge { border-color: color-mix(in srgb, var(--qa-fill-primary) 45%, transparent); background: color-mix(in srgb, var(--qa-fill-primary) 12%, transparent); color: var(--qa-fill-primary); }
.qa-qs-step-body { display: flex; flex-direction: column; gap: 6px; min-width: 0; flex: 1; }
.qa-qs-step-title { font-size: var(--qa-fs-md); font-weight: 600; color: var(--qa-text-primary); line-height: 1.4; }
.qa-qs-step-desc { font-size: var(--qa-fs-base); color: var(--qa-text-secondary); line-height: 1.55; }
.qa-qs-step-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 4px; }
.qa-qs-step-link { border: 0; background: transparent; padding: 0; cursor: pointer; font: inherit; font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-fill-primary); }
.qa-qs-step-link:hover { text-decoration: underline; }
.qa-qs-step-link:disabled { opacity: .45; cursor: not-allowed; }
.qa-qs-step-chevron { flex: 0 0 auto; margin-top: 6px; color: var(--qa-text-tertiary); }
.qa-qs-step-status { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; font-size: var(--qa-fs-sm); color: var(--qa-text-tertiary); line-height: 1.5; padding: 1px 8px; border-radius: var(--qa-radius-pill); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-1); }
.qa-qs-aux { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin: -6px 0 18px; padding: 0 2px; font-size: var(--qa-fs-base); color: var(--qa-text-tertiary); }
.qa-qs-aux-label { font-weight: 600; color: var(--qa-text-secondary); }
.qa-qs-aux-link { border: 0; background: transparent; padding: 0; cursor: pointer; font: inherit; font-size: var(--qa-fs-base); color: var(--qa-fill-primary); }
.qa-qs-aux-link:hover { text-decoration: underline; }
.qa-qs-aux-hint { color: var(--qa-text-tertiary); }
.qa-alert-bar { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; padding: 12px 16px; border-radius: var(--qa-radius-lg); border: 1px solid color-mix(in srgb, var(--qa-danger-text) 28%, transparent); background: color-mix(in srgb, var(--qa-danger-text) 6%, var(--qa-bg-base)); color: color-mix(in srgb, var(--qa-danger-text) 85%, var(--qa-text-secondary)); font-size: var(--qa-fs-base); line-height: 1.55; }
.qa-alert-main { display: flex; align-items: center; gap: 9px; min-width: 0; flex: 1 1 240px; }
.qa-alert-ico { flex: 0 0 auto; }
.qa-alert-text { word-break: break-word; }
.qa-alert-jump { flex: 0 0 auto; height: 30px; padding: 0 12px; border-radius: var(--qa-radius-md); cursor: pointer; font: inherit; font-size: var(--qa-fs-base); font-weight: 500; border: 1px solid color-mix(in srgb, var(--qa-danger-text) 34%, transparent); background: var(--qa-bg-base); color: var(--qa-danger-text); transition: background .12s ease, border-color .12s ease; }
.qa-alert-jump:hover { background: color-mix(in srgb, var(--qa-danger-text) 9%, var(--qa-bg-base)); }
.qa-input-err { border-color: var(--qa-danger-text) !important; background: color-mix(in srgb, var(--qa-danger-text) 3%, var(--qa-bg-layer-1)) !important; }
.qa-field-err { font-size: var(--qa-fs-sm); color: var(--qa-danger-text); margin-top: 3px; line-height: 1.4; }
.qa-field-warn { font-size: var(--qa-fs-sm); color: var(--qa-warning-text); margin-top: 3px; line-height: 1.4; }
.qa-rules-editor { display: flex; flex-direction: column; gap: 8px; }
.qa-rules-head { display: flex; flex-direction: column; gap: 3px; }
.qa-rules-subhead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.qa-rule-list { display: flex; flex-direction: column; gap: 8px; }
.qa-rule-item { border: .5px solid var(--qa-border-1); border-radius: var(--qa-radius-lg); padding: 10px 12px; background: var(--qa-bg-layer-1); }
.qa-rule-grid { display: grid; grid-template-columns: 140px minmax(130px,1.25fr) minmax(110px,1fr) minmax(110px,1fr) auto; gap: 8px; align-items: end; }
.qa-rule-grid-extract { grid-template-columns: minmax(120px,160px) 140px minmax(180px,1fr) auto; }
.qa-rule-item .qa-field label { font-size: var(--qa-fs-sm); }
.qa-modal-wide { width: min(620px, calc(100vw - 48px)); }
.qa-modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.qa-modal-body { overflow: auto; min-height: 0; }
.qa-dialog-close { width: 32px; height: 32px; border-radius: var(--qa-radius-md); border: 0; background: transparent; cursor: pointer; flex: 0 0 auto; display: inline-grid; place-items: center; color: var(--qa-text-secondary); transition: background .12s ease, color .12s ease; }
.qa-dialog-close:hover { background: var(--qa-fill-hover)); color: var(--qa-text-primary); }
.qa-dialog-close:focus-visible { outline: 2px solid var(--qa-fill-primary); outline-offset: 1px; }
.qa-db-kind-group { display: flex; gap: 8px; flex-wrap: wrap; }
.qa-db-kind-btn { height: 34px; padding: 0 14px; border-radius: var(--qa-radius-lg); font: inherit; font-size: var(--qa-fs-base); font-weight: 500; cursor: pointer; border: 1px solid var(--qa-border-3); background: var(--qa-bg-base); color: var(--qa-text-secondary); display: inline-flex; align-items: center; gap: 6px; transition: border-color .12s ease, color .12s ease, background .12s ease; }
.qa-db-kind-btn-active { border-color: var(--qa-fill-primary); background: color-mix(in srgb, var(--qa-fill-primary) 8%, var(--qa-bg-base)); color: var(--qa-fill-primary); }
.qa-db-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.qa-db-pass-wrap { position: relative; display: flex; align-items: center; }
.qa-db-pass-wrap input { width: 100%; padding-right: 52px; box-sizing: border-box; }
.qa-db-pass-toggle { position: absolute; right: 8px; border: 0; background: transparent; cursor: pointer; font-size: var(--qa-fs-sm); color: var(--qa-fill-primary); padding: 2px 6px; border-radius: var(--qa-radius-sm); }
.qa-db-explorer { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 16px; align-items: start; }
.qa-db-tree-card { border: .5px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-2); padding: 12px; display: flex; flex-direction: column; gap: 10px; max-height: 640px; overflow: hidden; }
.qa-db-tree-list { overflow: auto; display: flex; flex-direction: column; gap: 2px; min-height: 120px; }
.qa-db-tree-item { width: 100%; border: 0; background: transparent; padding: 7px 10px; border-radius: var(--qa-radius-md); text-align: left; cursor: pointer; font: inherit; font-size: var(--qa-fs-base); color: var(--qa-text-secondary); display: flex; align-items: center; gap: 8px; transition: background .12s ease, color .12s ease; }
.qa-db-tree-item:hover { background: var(--qa-fill-hover)); color: var(--qa-text-primary); }
.qa-db-tree-item > .qa-ellipsis { flex: 1 1 auto; }
.qa-db-tree-item-active { background: color-mix(in srgb, var(--qa-fill-primary) 10%, transparent); color: var(--qa-fill-primary); font-weight: 500; }
.qa-sql-editor-wrap { display: grid; grid-template-columns: 40px minmax(0, 1fr); border: .5px solid var(--qa-border-3); border-radius: var(--qa-radius-lg); overflow: hidden; background: var(--qa-bg-layer-1); }
.qa-sql-gutter { padding: 10px 8px; text-align: right; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size: var(--qa-fs-sm); line-height: 1.65; color: var(--qa-text-tertiary); white-space: pre; background: var(--qa-bg-layer-1); border-right: .5px solid var(--qa-border-1); user-select: none; }
.qa-sql-textarea { border: 0 !important; border-radius: 0 !important; min-height: 170px; width: 100%; box-sizing: border-box; padding: 10px 12px; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size: var(--qa-fs-base); line-height: 1.65; resize: vertical; background: transparent; color: inherit; outline: none; }
.qa-method-pill { display: inline-flex; align-items: center; justify-content: center; padding: 1px 6px; border-radius: var(--qa-radius-sm); font-size: var(--qa-fs-xs); font-weight: 700; letter-spacing: .03em; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); line-height: 1.5; white-space: nowrap; }
.qa-method-put, .qa-method-patch { background: color-mix(in srgb, var(--qa-warning-text) 14%, transparent); color: color-mix(in srgb, var(--qa-warning-text) 86%, var(--qa-text-primary)); border: 1px solid color-mix(in srgb, var(--qa-warning-text) 30%, transparent); }
.qa-method-fix { background: color-mix(in srgb, var(--qa-text-secondary) 13%, transparent); color: color-mix(in srgb, var(--qa-purple-text) 86%, var(--qa-text-primary)); border: 1px solid color-mix(in srgb, var(--qa-text-secondary) 30%, transparent); }
.qa-method-wait { background: color-mix(in srgb, var(--qa-text-secondary) 11%, transparent); color: var(--qa-text-secondary); border: 1px solid var(--qa-border-2); }
.qa-flow-chain { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
.qa-flow-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: var(--qa-radius-sm); background: var(--qa-bg-layer-1); border: 1px solid var(--qa-border-1); font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); max-width: 220px; }
.qa-flow-chip-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qa-flow-arrow { color: var(--qa-text-tertiary); font-size: var(--qa-fs-xs); }
.qa-fixture-card { border: 1px dashed color-mix(in srgb, var(--qa-text-secondary) 42%, var(--qa-border-2)); background: color-mix(in srgb, var(--qa-text-secondary) 6%, var(--qa-bg-layer-2)); border-radius: var(--qa-radius-lg); padding: 10px 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.qa-flow-line-clickable { cursor: pointer; border-radius: var(--qa-radius-md); padding: 4px 6px; margin: -4px -6px; transition: background .12s ease; }
.qa-flow-line-clickable:hover { background: var(--qa-fill-hover)); }
.qa-step-detail-tabs { display: flex; align-items: center; gap: 6px; border-bottom: .5px solid var(--qa-border-1); padding-bottom: 8px; margin-bottom: 10px; }
.qa-step-detail-tab { border: .5px solid transparent; background: transparent; color: var(--qa-text-secondary); padding: 4px 10px; border-radius: var(--qa-radius-md); font: inherit; font-size: var(--qa-fs-sm); font-weight: 500; cursor: pointer; }
.qa-step-detail-tab:hover { background: var(--qa-fill-hover)); color: var(--qa-text-primary); }
.qa-step-detail-tab-active { background: var(--qa-bg-layer-2); border-color: var(--qa-border-2); color: var(--qa-text-primary); font-weight: 600; }
.qa-step-http-panel { display: flex; flex-direction: column; gap: 8px; }
.qa-step-url-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 10px; border-radius: var(--qa-radius-md); background: var(--qa-bg-layer-1); border: .5px solid var(--qa-border-1); font-size: var(--qa-fs-base); }
.qa-step-subhead { font-size: var(--qa-fs-sm); font-weight: 600; color: var(--qa-text-secondary); }
.qa-step-subhead-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 2px; }
.qa-step-kv-table th, .qa-step-kv-table td { padding: 5px 8px !important; font-size: var(--qa-fs-sm) !important; }
.qa-step-pre { max-height: 320px; overflow: auto; margin: 0; font-size: var(--qa-fs-sm); line-height: 1.55; }
.qa-page-actions > .qa-select, .qa-page-actions > .qa-select-wrap { max-width: 100%; }
.qa-tabs { max-width: 100%; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none; }
.qa-tabs::-webkit-scrollbar { height: 0; }
.qa-drawer-body > .qa-tabs { flex: 0 0 auto; align-self: stretch; width: auto; max-width: none; position: sticky; top: -18px; z-index: 5; padding-top: 18px; padding-bottom: 10px; background: var(--qa-bg-layer-2); }
.qa-content[data-qa-w="md"] .qa-deps-layout { grid-template-columns: 230px minmax(0,1fr); }
.qa-content[data-qa-w="md"] .qa-deps-catalog { position: static; }
.qa-content[data-qa-w="md"] .qa-qs-steps-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 18px; }
.qa-content[data-qa-w="md"] .qa-qs-steps-grid-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 18px; }
.qa-content[data-qa-w="md"] .qa-kpis-5 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.qa-content[data-qa-w="md"] .qa-kanban { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.qa-content[data-qa-w="md"] .qa-trace-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.qa-content[data-qa-w="md"] .qa-db-explorer { grid-template-columns: 210px minmax(0, 1fr); }
.qa-content[data-qa-w="md"] .qa-chart-grid { grid-template-columns: 1fr; }
.qa-content[data-qa-w="md"] .qa-step-grid { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-page-actions { width: 100%; justify-content: flex-start; }
.qa-content[data-qa-w="xs"] .qa-deps-layout { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-deps-catalog { position: static; }
.qa-content[data-qa-w="xs"] .qa-deps-catalog-list { max-height: 240px; }
.qa-content[data-qa-w="xs"] .qa-deps-flow-row { grid-template-columns: 1fr; gap: 6px; }
.qa-content[data-qa-w="xs"] .qa-deps-graph { height: 420px; }
.qa-content[data-qa-w="xs"] .qa-qs-steps-grid, .qa-content[data-qa-w="xs"] .qa-qs-steps-grid-3 { grid-template-columns: 1fr; gap: 14px; }
.qa-content[data-qa-w="xs"] .qa-kpis, .qa-content[data-qa-w="xs"] .qa-kpis-5, .qa-content[data-qa-w="xs"] .qa-grid:has(> .qa-card > .qa-num) { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 10px; }
.qa-content[data-qa-w="xs"] .qa-kpis > .qa-card, .qa-content[data-qa-w="xs"] .qa-kpis-5 > .qa-card, .qa-content[data-qa-w="xs"] .qa-grid:has(> .qa-card > .qa-num) > .qa-card { padding: 10px 12px; min-width: 0; overflow: hidden; }
.qa-content[data-qa-w="xs"] .qa-kpis .qa-num, .qa-content[data-qa-w="xs"] .qa-kpis-5 .qa-num, .qa-content[data-qa-w="xs"] .qa-grid:has(> .qa-card > .qa-num) .qa-num { font-size: var(--qa-fs-lg); margin-top: 4px; white-space: nowrap; }
.qa-content[data-qa-w="xs"] .qa-kpis .qa-hint, .qa-content[data-qa-w="xs"] .qa-kpis-5 .qa-hint, .qa-content[data-qa-w="xs"] .qa-grid:has(> .qa-card > .qa-num) .qa-hint { font-size: var(--qa-fs-xs); line-height: 1.35; }
.qa-content[data-qa-w="xs"] .qa-kanban { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-trace-summary { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-rule-grid, .qa-content[data-qa-w="xs"] .qa-rule-grid-extract { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-db-explorer { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-db-form-grid { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-chart-grid, .qa-content[data-qa-w="xs"] .qa-step-grid, .qa-content[data-qa-w="xs"] .qa-dash-grid { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-kv { grid-template-columns: 74px minmax(0, 1fr); }
.qa-content[data-qa-w="xs"] .qa-table-scroll > .qa-table { min-width: 680px; }
.qa-content[data-qa-w="xs"] .qa-table-scroll > .qa-table.qa-table-fixed { min-width: 720px; }
.qa-subnav-rail { flex: 0 0 auto; padding-top: 10px; width: auto; min-width: 52px; padding: 10px 6px 14px !important; gap: 6px !important; align-items: center; overflow: visible; }
.qa-subnav-rail .qa-subnav-rail-btn { display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 32px; padding: 0; border: 0; border-radius: var(--qa-radius-md); background: transparent; color: var(--qa-text-secondary); cursor: pointer; }
.qa-subnav-rail .qa-subnav-rail-btn:hover { background: var(--qa-fill-hover)); color: var(--qa-text-primary); }
.qa-subnav-rail .qa-subnav-rail-btn:focus-visible, .qa-subnav-rail .qa-subnav-rail-item:focus-visible { outline: 2px solid var(--qa-fill-primary); outline-offset: 1px; }
.qa-subnav-rail-group { display: flex; flex-direction: column; align-items: center; gap: 6px; width: 100%; }
.qa-subnav-rail-item { display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 38px; padding: 0; border: 0; border-radius: var(--qa-radius-md); background: transparent; color: var(--qa-text-secondary); cursor: pointer; }
.qa-subnav-rail-item:hover { background: var(--qa-fill-hover)); color: var(--qa-text-primary); }
.qa-subnav-rail-item.qa-subnav-item-active { background: var(--qa-fill-active); color: var(--qa-text-primary); }
.qa-subnav-rail-item .qa-nav-ico { width: 17px; height: 17px; }
.qa-table-frame { position: relative; max-width: 100%; }
.qa-table-scroll .qa-table thead th:first-child, .qa-table-scroll .qa-table tbody td:first-child { position: sticky; left: 0; z-index: 1; box-shadow: inset 0 0 0 .5px var(--qa-border-3); }
.qa-table-scroll .qa-table thead th:first-child { z-index: 2; background: var(--qa-bg-layer-1); }
.qa-table-scroll .qa-table tbody td:first-child { background: var(--qa-bg-layer-2); }
.qa-table-scroll .qa-table tbody tr:hover td:first-child { background: color-mix(in srgb, var(--qa-text-primary) 3%, var(--qa-bg-layer-2)); }
.qa-table-cols-toggle { display: none; align-items: center; gap: 4px; margin-top: 6px; padding: 2px 8px; border-radius: var(--qa-radius-sm); border: .5px solid var(--qa-border-1); background: transparent; color: var(--qa-text-secondary); font: inherit; font-size: var(--qa-fs-sm); cursor: pointer; }
.qa-table-cols-toggle:hover { color: var(--qa-text-primary); background: var(--qa-fill-hover)); }
.qa-table-cols-toggle-wrap { display: none; align-items: center; gap: 4px; margin-top: 6px; }
.qa-table-frame-foldable .qa-table-cols-toggle-wrap { display: inline-flex; }
.qa-table-cols-toggle-wrap .qa-table-cols-toggle { margin-top: 0; }
.qa-table-frame-foldable .qa-table-cols-toggle { display: inline-flex; }
.qa-table-frame-foldable:not(.qa-table-cols-all) .qa-table [data-qa-optional] { display: none; }
.qa-table th[data-qa-col-compact="1"], .qa-table td[data-qa-col-compact="1"] { width: 1%; white-space: nowrap; }
.qa-table[data-qa-declared="1"] th[data-qa-col-compact="1"], .qa-table[data-qa-declared="1"] td[data-qa-col-compact="1"] { width: auto; }
.qa-table th[data-qa-col-align="center"], .qa-table td[data-qa-col-align="center"] { text-align: center; }
.qa-table th[data-qa-col-align="right"], .qa-table td[data-qa-col-align="right"] { text-align: right; font-variant-numeric: tabular-nums; }
.qa-table-frame-actions .qa-table thead th:last-child, .qa-table-frame-actions .qa-table tbody td:last-child { position: sticky; right: 0; z-index: 2; background: var(--qa-bg-layer-2); box-shadow: inset 0 0 0 .5px var(--qa-border-3); }
.qa-table-frame-actions .qa-table thead th:last-child { z-index: 3; background: var(--qa-bg-layer-1); }
.qa-table-frame-actions .qa-table tbody tr:hover td:last-child { background: color-mix(in srgb, var(--qa-text-primary) 3%, var(--qa-bg-layer-2)); }
.qa-filter-bar-body { display: contents; }
.qa-filter-bar-toggle { display: none; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: var(--qa-radius-md); border: .5px solid var(--qa-border-1); background: var(--qa-bg-layer-2); color: var(--qa-text-primary); font: inherit; font-size: var(--qa-fs-sm); cursor: pointer; }
.qa-filter-bar-toggle:hover { background: var(--qa-fill-hover)); }
.qa-filter-bar-caret { font-size: var(--qa-fs-xs); color: var(--qa-text-secondary); }
.qa-filter-bar-compact .qa-filter-bar-toggle { display: inline-flex; }
.qa-filter-bar-compact .qa-filter-bar-body { display: none; width: 100%; flex-wrap: wrap; gap: 8px; align-items: center; }
.qa-filter-bar-compact.qa-filter-bar-open .qa-filter-bar-body { display: flex; }
.qa-filter-bar-compact .qa-filter-bar-body .qa-select { flex: 1 1 150px; max-width: none; }
.qa-content .qa-hint { min-width: 0; overflow-wrap: anywhere; }
.qa-content .qa-field { min-width: 0; }
.qa-content .qa-input { min-width: 0; }
.qa-analysis-layout { display: grid; grid-template-columns: 260px minmax(0,1fr); gap: 16px; align-items: start; }
.qa-content[data-qa-w="xs"] .qa-analysis-layout { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-modal .qa-grid, .qa-content[data-qa-w="xs"] .qa-drawer .qa-grid, .qa-content[data-qa-w="xs"] .qa-modal .qa-db-form-grid, .qa-content[data-qa-w="xs"] .qa-drawer .qa-db-form-grid, .qa-content[data-qa-w="xs"] .qa-modal .qa-dash-grid, .qa-content[data-qa-w="xs"] .qa-drawer .qa-dash-grid { grid-template-columns: 1fr; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] { max-width: none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] .qa-table-scroll { overflow: visible; padding: 0; background: none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table { display: block; min-width: 0 !important; width: 100%; border: 0; border-collapse: separate; border-spacing: 0; background: none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table thead { display: none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody { display: flex; flex-direction: column; gap: 6px; background: none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 10px 12px; border: .5px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-2); }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr:hover { background: var(--qa-bg-layer-2); }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td { position: static !important; display: block; width: auto !important; max-width: 100% !important; min-width: 0; padding: 0 !important; border: 0 !important; box-shadow: none !important; background: transparent !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; font-size: var(--qa-fs-base); line-height: 1.4; color: var(--qa-text-primary); }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table [data-qa-optional], .qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table td[data-qa-narrow="hidden"] { display: none !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] .qa-table-cols-toggle { display: none !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="check"] { order: -3; flex: 0 0 auto; padding-top: 1px !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-narrow="primary"] { order: -2; flex: 1 1 0%; min-width: 0; font-weight: 500; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-narrow="badge"] { order: -1; flex: 0 0 auto; overflow: visible !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-narrow="secondary"] { order: 1; flex: 0 1 auto; max-width: 48%; font-size: var(--qa-fs-sm) !important; color: var(--qa-text-secondary) !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-col-compact="1"] { flex: 0 0 auto; max-width: 100% !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-label]::before { display: none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] { order: 99; flex: 0 0 auto; margin-left: auto; display: flex !important; flex-wrap: nowrap; align-items: center; gap: 4px; overflow: visible !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] .qa-row-actions { width: auto; flex-wrap: nowrap; gap: 4px; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] .qa-row-actions-menu { min-width: 180px; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] .qa-btn, .qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] button, .qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] a[role="button"], .qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] a.qa-btn { min-height: 32px; min-width: 32px; height: 32px; padding: 0 8px; flex: 0 0 auto; justify-content: center; white-space: nowrap; }
.qa-workbench-top-compact { align-items: center !important; gap: 6px !important; padding: 8px 10px !important; }
.qa-workbench-top-compact .qa-workbench-top-left { gap: 4px; }
.qa-workbench-top-compact .qa-workbench-top-right { gap: 4px; }
.qa-mobile-nav-sep { flex: 0 0 auto; font-size: var(--qa-fs-sm); color: var(--qa-text-tertiary); user-select: none; }
.qa-mobile-nav-btn { min-width: 0; height: 40px; padding: 0 8px; border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-2); color: var(--qa-text-primary); font: inherit; font-size: var(--qa-fs-base); line-height: 1.2; display: inline-flex; align-items: center; justify-content: flex-start; gap: 4px; cursor: pointer; box-sizing: border-box; transition: background .12s ease, border-color .12s ease; }
.qa-mobile-module-picker { flex: 0 1 auto; max-width: 52%; font-weight: 600; background: var(--qa-bg-layer-1); }
.qa-mobile-page-picker { flex: 1 1 0; min-width: 72px; }
.qa-mobile-nav-btn:hover { background: var(--qa-fill-hover)); border-color: var(--qa-border-3); }
.qa-mobile-nav-btn:focus-visible { outline: 2px solid var(--qa-fill-primary); outline-offset: 1px; }
.qa-mobile-nav-btn .qa-nav-ico { flex: 0 0 auto; width: 14px; height: 14px; }
.qa-mobile-nav-btn-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
.qa-mobile-nav-caret { flex: 0 0 auto; width: 11px; height: 11px; color: var(--qa-text-secondary); }
.qa-workspace-select .qa-select-trigger-icon { width: 38px; height: 40px !important; padding: 0 !important; justify-content: center; border-radius: var(--qa-radius-lg); }
.qa-workspace-select .qa-select-trigger-icon:hover { background: var(--qa-fill-hover)); }
.qa-workbench-top-compact .qa-workspace-select .qa-select-wrap { min-width: 38px; max-width: 38px; }
.qa-mobile-nav-list { display: flex; flex-direction: column; gap: 2px; max-height: min(52vh, 420px); overflow-y: auto; }
.qa-mobile-nav-group { display: flex; flex-direction: column; gap: 2px; }
.qa-mobile-nav-group + .qa-mobile-nav-group { margin-top: 6px; }
.qa-mobile-nav-group-title { padding: 8px 10px 4px; font-size: var(--qa-fs-xs); font-weight: 600; letter-spacing: .02em; color: var(--qa-text-tertiary); }
.qa-mobile-nav-option { width: 100%; min-height: 44px; padding: 6px 10px; border: 0; border-radius: var(--qa-radius-lg); background: transparent; color: var(--qa-text-primary); font: inherit; font-size: var(--qa-fs-base); line-height: 1.35; display: flex; align-items: center; justify-content: space-between; gap: 10px; text-align: left; cursor: pointer; transition: background .1s ease; }
.qa-mobile-nav-option:hover { background: var(--qa-fill-hover)); }
.qa-mobile-nav-option:focus-visible { outline: 2px solid var(--qa-fill-primary); outline-offset: -1px; }
.qa-mobile-nav-option-active { background: color-mix(in srgb, var(--qa-fill-primary) 10%, transparent); font-weight: 600; }
.qa-mobile-nav-option-main { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.qa-mobile-nav-option-main .qa-nav-ico { flex: 0 0 auto; width: 16px; height: 16px; }
.qa-mobile-nav-option-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qa-mobile-nav-option .qa-exp-badge { flex: 0 0 auto; }
.qa-mobile-nav-check { flex: 0 0 auto; color: var(--qa-fill-primary); }
.qa-summary { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; border: .5px solid var(--qa-border-2); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-2); }
.qa-summary-good { border-color: color-mix(in srgb, var(--qa-success-text) 30%, transparent); background: color-mix(in srgb, var(--qa-success-text) 4%, var(--qa-bg-layer-2)); }
.qa-summary-warn { border-color: color-mix(in srgb, var(--dsw-alias-state-warning-primary,var(--qa-warning-text)) 30%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warning-primary,var(--qa-warning-text)) 4%, var(--qa-bg-layer-2)); }
.qa-summary-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.qa-summary-heading { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.qa-summary-title { font-size: var(--qa-fs-base); font-weight: 600; color: var(--qa-text-primary); }
.qa-summary-sub { font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); overflow-wrap: anywhere; }
.qa-summary-metrics { display: flex; flex-wrap: wrap; gap: 8px; }
.qa-summary-metric { flex: 1 1 110px; min-width: 96px; display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-1); }
.qa-summary-metrics-compact .qa-summary-metric { flex: 0 1 auto; min-width: 64px; padding: 5px 8px; }
.qa-summary-metric-value { font-size: var(--qa-fs-lg); font-weight: 600; line-height: 1.15; color: var(--qa-text-primary); font-variant-numeric: tabular-nums; }
.qa-summary-metric-label { font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); }
.qa-summary-metric-hint { font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-summary-metric-good .qa-summary-metric-value { color: var(--qa-success-text); }
.qa-summary-metric-warn .qa-summary-metric-value { color: var(--dsw-alias-state-warning-primary,var(--qa-warning-text)); }
.qa-summary-metric-bad .qa-summary-metric-value { color: var(--qa-danger-text); }
.qa-summary-metric-muted .qa-summary-metric-value { color: var(--qa-text-secondary); }
.qa-summary-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); }
.qa-summary-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.qa-summary-row { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: .5px solid var(--qa-border-1); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-1); }
.qa-summary-row-head { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.qa-summary-row-title { font-size: var(--qa-fs-base); font-weight: 500; color: var(--qa-text-primary); overflow-wrap: anywhere; }
.qa-check-inline { display: inline-flex; align-items: center; gap: 6px; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); white-space: nowrap; cursor: pointer; }
.qa-check-inline input { margin: 0; }
.qa-major-heading, .qa-content-title { font-size: var(--qa-fs-lg); font-weight: 650; letter-spacing: -0.02em; line-height: 1.3; }
.qa-subnav .qa-exp-badge { height: 15px; padding: 0 5px; font-size: var(--qa-fs-xs); font-weight: 500; opacity: .78; background: color-mix(in srgb, var(--qa-text-secondary) 9%, transparent); color: var(--qa-text-secondary); border: .5px solid color-mix(in srgb, var(--qa-border-2) 85%, transparent); }
.qa-card, .qa-panel { border-radius: var(--qa-radius-lg); transition: border-color .15s ease, box-shadow .15s ease; }
.qa-card:hover { border-color: color-mix(in srgb, var(--qa-border-3) 90%, var(--qa-fill-primary)); }
.qa-table tbody tr { transition: background .1s ease; }
.qa-select-option-focused { background: var(--qa-fill-hover)); }
.qa-select-wrap.qa-select { border: 0 !important; padding: 0 !important; height: auto !important; background: transparent !important; box-shadow: none !important; }
.qa-workbench-top .qa-btn-sm { height: 32px; padding: 0 12px; }
.qa-cmdk-trigger { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px; border-radius: var(--qa-radius-md); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-2); color: var(--qa-text-secondary); font: inherit; font-size: var(--qa-fs-sm); cursor: pointer; white-space: nowrap; flex: 0 0 auto; transition: border-color .14s ease, color .14s ease, background .14s ease; }
.qa-cmdk-trigger:hover { border-color: var(--qa-border-3); color: var(--qa-text-primary); background: var(--qa-fill-hover)); }
.qa-kbd { display: inline-flex; align-items: center; justify-content: center; padding: 1px 5px; border-radius: var(--qa-radius-sm); font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size: var(--qa-fs-xs); line-height: 1.4; background: var(--qa-bg-layer-1); border: .5px solid var(--qa-border-2); color: var(--qa-text-secondary); }
.qa-cmdk-mask { align-items: flex-start; padding-top: min(14vh, 110px); }
.qa-cmdk-dialog { width: min(580px, calc(100vw - 16px)); max-height: min(70vh, 520px); display: flex; flex-direction: column; overflow: hidden; border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-2); box-shadow: var(--qa-shadow-lg); }
.qa-cmdk-head { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: .5px solid var(--qa-border-1); }
.qa-cmdk-search-ico { flex: 0 0 auto; color: var(--qa-text-tertiary); }
.qa-cmdk-input { flex: 1 1 auto; min-width: 0; border: 0; outline: none; background: transparent; font: inherit; font-size: var(--qa-fs-md); color: var(--qa-text-primary); }
.qa-cmdk-input::placeholder { color: var(--qa-text-tertiary); }
.qa-cmdk-body { flex: 1 1 auto; overflow-y: auto; padding: 8px 8px 14px; display: flex; flex-direction: column; gap: 8px; }
.qa-cmdk-group { display: flex; flex-direction: column; gap: 2px; }
.qa-cmdk-group-title { padding: 4px 10px; font-size: var(--qa-fs-xs); font-weight: 600; color: var(--qa-text-tertiary); letter-spacing: .02em; }
.qa-cmdk-item { width: 100%; border: 0; background: transparent; padding: 8px 10px; border-radius: var(--qa-radius-md); display: flex; align-items: center; justify-content: space-between; gap: 10px; cursor: pointer; text-align: left; font: inherit; color: var(--qa-text-primary); transition: background .1s ease; }
.qa-cmdk-item-active { background: color-mix(in srgb, var(--qa-fill-primary) 10%, transparent); box-shadow: inset 2px 0 0 var(--qa-fill-primary); }
.qa-cmdk-mark { background: var(--qa-warning-fill); color: var(--qa-text-primary); border-radius: 2px; padding: 0 1px; font-weight: 600; }
.qa-cmdk-item-main { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.qa-cmdk-item-label { font-size: var(--qa-fs-base); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qa-cmdk-item-sub { font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qa-cmdk-badge { flex: 0 0 auto; font-size: var(--qa-fs-xs); padding: 2px 7px; border-radius: var(--qa-radius-pill); background: var(--qa-bg-layer-1); color: var(--qa-text-secondary); }
.qa-cmdk-badge-ai { background: color-mix(in srgb, var(--qa-fill-primary) 14%, transparent); color: var(--qa-fill-primary); font-weight: 500; }
.qa-cmdk-empty { padding: 28px 12px; text-align: center; font-size: var(--qa-fs-base); color: var(--qa-text-tertiary); }
.qa-cmdk-foot { display: flex; align-items: center; gap: 14px; padding: 8px 14px; border-top: .5px solid var(--qa-border-1); background: var(--qa-bg-layer-1); font-size: var(--qa-fs-xs); color: var(--qa-text-tertiary); }
.qa-skeleton-wrap { padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.qa-skeleton-bar { height: 12px; border-radius: var(--qa-radius-sm); background: linear-gradient(90deg, var(--qa-bg-layer-1) 25%, color-mix(in srgb, var(--qa-border-1) 75%, var(--qa-bg-layer-1)) 50%, var(--qa-bg-layer-1) 75%); background-size: 200% 100%; animation: qa-shimmer 1.4s ease infinite; }
.qa-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
.qa-toast-host { position: fixed; right: 20px; bottom: 20px; z-index: 9999; display: flex; flex-direction: column; gap: 8px; pointer-events: none; max-width: min(360px, calc(100vw - 32px)); }
.qa-toast-item { pointer-events: auto; display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: var(--qa-radius-lg); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-2); color: var(--qa-text-primary); box-shadow: var(--qa-shadow-lg); font-size: var(--qa-fs-base); line-height: 1.4; }
.qa-toast-dot { width: 7px; height: 7px; border-radius: var(--qa-radius-pill); flex: 0 0 auto; background: var(--qa-fill-primary); }
.qa-toast-item-success .qa-toast-dot { background: var(--qa-success-text); }
.qa-toast-item-error .qa-toast-dot { background: var(--qa-danger-text); }
.qa-toast-text { flex: 1 1 auto; min-width: 0; word-break: break-word; }
.qa-toast-close { border: 0; background: transparent; color: var(--qa-text-tertiary); cursor: pointer; font-size: var(--qa-fs-md); line-height: 1; padding: 0 2px; }
.qa-toast-close:hover { color: var(--qa-text-primary); }
.qa-action-menu-wrap { position: relative; display: inline-flex; }
.qa-action-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 60; min-width: 180px; padding: 4px; border-radius: var(--qa-radius-md); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-2); box-shadow: var(--qa-shadow-md); display: flex; flex-direction: column; gap: 2px; }
.qa-batch-bar { position: sticky; top: 0; z-index: 20; min-height: 44px; padding: 6px 12px; margin-bottom: 8px; border-radius: var(--qa-radius-md); border: .5px solid var(--qa-border-2); background: var(--qa-bg-layer-1); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qa-batch-count { font-size: var(--qa-fs-sm); font-weight: 600; color: var(--qa-text-primary); margin-right: 4px; }
.qa-batch-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex: 1 1 auto; min-width: 0; }
.qa-th-sort { appearance: none; border: 0; background: transparent; padding: 0; font: inherit; font-weight: inherit; color: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.qa-th-sort:hover, .qa-th-sort-active { color: var(--qa-text-primary); }
.qa-th-sort-ico { font-size: var(--qa-fs-xs); opacity: .7; }
.qa-query-bar { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px; border-bottom: .5px solid var(--qa-border-1); background: var(--qa-bg-layer-1); }
.qa-query-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.qa-query-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.qa-query-chip { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px; border-radius: var(--qa-radius-pill); background: var(--qa-fill-subtle); color: var(--qa-text-primary); font-size: var(--qa-fs-xs); }
.qa-query-chip-del { appearance: none; border: 0; background: transparent; color: var(--qa-text-secondary); cursor: pointer; padding: 0; font-size: var(--qa-fs-sm); line-height: 1; }
.qa-split-workbench { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px; align-items: start; }
.qa-split-pane { min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.qa-split-pane-resp { position: sticky; top: 0; min-width: 0; }
.qa-resp-picks { border: .5px solid var(--qa-border-1); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-1); padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
.qa-resp-picks-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--qa-fs-sm); font-weight: 500; color: var(--qa-text-secondary); }
.qa-resp-picks-list { display: flex; flex-direction: column; gap: 4px; max-height: 190px; overflow-y: auto; }
.qa-resp-pick-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 6px; border-radius: var(--qa-radius-sm); background: var(--qa-bg-layer-2); border: .5px solid var(--qa-border-1); font-size: var(--qa-fs-sm); }
.qa-resp-pick-meta { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 1 auto; overflow: hidden; }
.qa-resp-pick-path { font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-weight: 500; color: var(--qa-text-primary); white-space: nowrap; }
.qa-resp-pick-val { color: var(--qa-text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.qa-resp-pick-actions { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }
.qa-sql-workbench { display: grid; grid-template-columns: 256px minmax(0, 1fr); gap: 14px; align-items: start; }
.qa-sql-sidebar { min-width: 0; border: .5px solid var(--qa-border-1); border-radius: var(--qa-radius-lg); background: var(--qa-bg-layer-2); padding: 10px; display: flex; flex-direction: column; gap: 8px; max-height: calc(100vh - 210px); overflow-y: auto; }
.qa-sql-sidebar-tabs { display: flex; gap: 4px; padding: 2px; border-radius: var(--qa-radius-md); background: var(--qa-bg-layer-1); }
.qa-sql-sidebar-tab { flex: 1 1 0; border: 0; background: transparent; padding: 5px 8px; border-radius: var(--qa-radius-sm); font: inherit; font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); cursor: pointer; text-align: center; }
.qa-sql-sidebar-tab.is-active { background: var(--qa-bg-layer-2); color: var(--qa-text-primary); font-weight: 500; box-shadow: var(--qa-shadow-sm); }
.qa-sql-tree-list { display: flex; flex-direction: column; gap: 3px; }
.qa-sql-tree-list > div > div { min-width: 0; }
.qa-sql-tree-item { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 5px 7px; border-radius: var(--qa-radius-md); font-size: var(--qa-fs-sm); color: var(--qa-text-primary); cursor: pointer; border: 0; background: transparent; flex: 1 1 auto; min-width: 0; text-align: left; font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.qa-sql-tree-item:hover { background: var(--qa-fill-hover); }
.qa-sql-tree-item.is-open { background: color-mix(in srgb, var(--qa-fill-primary) 8%, transparent); }
.qa-sql-tree-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1 1 auto; }
.qa-sql-tree-cols { margin: 2px 0 4px 10px; padding-left: 8px; border-left: 1px solid var(--qa-border-1); display: flex; flex-direction: column; gap: 2px; }
.qa-sql-tree-col { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 3px 6px; border-radius: var(--qa-radius-sm); border: 0; background: transparent; cursor: pointer; font-size: var(--qa-fs-sm); text-align: left; width: 100%; color: var(--qa-text-secondary); font-family: var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.qa-sql-tree-col:hover { background: var(--qa-fill-hover); color: var(--qa-text-primary); }
.qa-sql-main { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.qa-device-preview-card { display: flex; gap: 14px; align-items: flex-start; }
.qa-device-preview-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.qa-phone-bezel { display: flex; flex-direction: column; align-items: center; background: var(--qa-text-secondary); border: 1px solid rgba(255,255,255,.12); box-shadow: inset 0 0 0 .5px var(--qa-border-3); box-sizing: border-box; }
.qa-phone-bezel.is-compact { width: 132px; flex: 0 0 132px; border-radius: var(--qa-radius-lg); padding: 7px 5px 6px; }
.qa-phone-bezel.is-workbench { width: 100%; max-width: 360px; margin: 0 auto; border-radius: var(--qa-radius-lg); padding: 12px 8px 10px; }
.qa-phone-notch { display: flex; align-items: center; justify-content: center; height: 10px; margin-bottom: 4px; }
.qa-phone-bezel.is-workbench .qa-phone-notch { height: 14px; margin-bottom: 6px; }
.qa-phone-speaker { width: 34px; height: 3px; border-radius: var(--qa-radius-pill); background: rgba(255,255,255,.22); }
.qa-phone-bezel.is-workbench .qa-phone-speaker { width: 48px; height: 4px; }
.qa-phone-screen { width: 100%; background: var(--qa-text-secondary); border-radius: var(--qa-radius-lg); overflow: hidden; display: flex; align-items: center; justify-content: center; }
.qa-phone-bezel.is-workbench .qa-phone-screen { border-radius: var(--qa-radius-lg); }
.qa-phone-img { width: 100%; height: auto; display: block; object-fit: contain; user-select: none; }
.qa-phone-bezel.is-compact .qa-phone-img { max-height: 248px; }
.qa-phone-bezel.is-workbench .qa-phone-img { max-height: 640px; }
.qa-phone-img.is-interactive { cursor: crosshair; touch-action: none; }
.qa-phone-placeholder { width: 100%; aspect-ratio: 9 / 19; display: flex; align-items: center; justify-content: center; padding: 10px; text-align: center; font-size: var(--qa-fs-xs); line-height: 1.4; color: rgba(255,255,255,.65); box-sizing: border-box; }
.qa-phone-chin { display: flex; align-items: center; justify-content: center; height: 8px; margin-top: 4px; }
.qa-phone-bezel.is-workbench .qa-phone-chin { height: 12px; margin-top: 6px; }
.qa-phone-homebar { width: 38px; height: 3px; border-radius: var(--qa-radius-pill); background: rgba(255,255,255,.24); }
.qa-phone-bezel.is-workbench .qa-phone-homebar { width: 72px; height: 4px; }
.qa-error-card { max-width: 560px; margin: 24px auto; padding: 20px; border: 1px solid var(--qa-danger-border); border-radius: var(--qa-radius-lg); background: var(--qa-text-secondary); color: var(--qa-text-secondary); box-sizing: border-box; }
.qa-error-card-app { margin: 40px auto; }
.qa-error-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.qa-error-card-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: var(--qa-radius-pill); background: var(--qa-text-secondary); color: var(--qa-text-secondary); font-size: var(--qa-fs-sm); font-weight: 600; }
.qa-error-card-code { font-size: var(--qa-fs-sm); color: var(--qa-text-secondary); background: var(--qa-fill-subtle); padding: 2px 8px; border-radius: var(--qa-radius-sm); word-break: break-all; }
.qa-error-card-title { margin: 0 0 6px; font-size: var(--qa-fs-md); font-weight: 600; color: var(--qa-text-secondary); }
.qa-error-card-desc { margin: 0 0 16px; font-size: var(--qa-fs-base); line-height: 1.5; color: var(--qa-text-secondary); }
.qa-error-card-actions { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width:560px) {
  .qa-form-2col { grid-template-columns: minmax(0,1fr); }
}
@keyframes qa-flash { 0% { box-shadow:0 0 0 3px color-mix(in srgb, var(--qa-fill-primary) 45%, transparent); } 70% { box-shadow:0 0 0 3px color-mix(in srgb, var(--qa-fill-primary) 18%, transparent); } 100% { box-shadow:0 0 0 0 transparent; } }
@media (max-width: 980px) {
  .qa-chart-grid { grid-template-columns: 1fr; }
  .qa-drawer, .qa-drawer-wide, .qa-drawer-flow { width: 100vw; }
  .qa-step-grid { grid-template-columns: 1fr; }
  .qa-deps-layout { grid-template-columns: 1fr; }
  .qa-deps-catalog { position: static; }
  .qa-deps-graph { height: 420px; }
  .qa-deps-flow-row { grid-template-columns: 1fr; }
}
@keyframes qa-spin { to { transform:rotate(360deg); } }
@container qa-top (max-width: 820px) {
  .qa-topnav-item { padding: 0 7px !important; font-size: var(--qa-fs-base) !important; gap: 4px; }
}
@container qa-top (max-width: 640px) {
  .qa-topnav-item:not(.qa-topnav-item-active) .qa-topnav-label { display: none; }
  .qa-topnav-item-active { background: var(--qa-bg-layer-2); border: .5px solid var(--qa-border-2); }
}
@media (max-width: 1180px) {
  .qa-qs-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 1240px) {
  .qa-kpis-5 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 1100px) {
  .qa-flow-steps { grid-template-columns: repeat(2,minmax(0,1fr)); }
}
@media (max-width: 1100px) {
  .qa-page-head { flex-wrap: wrap; }
  .qa-page-actions { flex-wrap: wrap; }
}
@media (max-width:1180px) {
  .qa-kanban { grid-template-columns: repeat(2, minmax(0,1fr)); }
}
@media (max-width:1180px) {
  .qa-trace-summary { grid-template-columns: repeat(2,minmax(0,1fr)); }
}
@media (max-width: 1020px) {
  .qa-qs-steps-grid, .qa-qs-steps-grid-3 { grid-template-columns: 1fr; }
}
@media (max-width: 900px) {
  .qa-rule-grid, .qa-rule-grid-extract { grid-template-columns: 1fr 1fr; }
}
@keyframes qaDrawerIn { from { transform:translateX(28px); opacity:.65; } to { transform:translateX(0); opacity:1; } }
@keyframes qaModalIn { from { transform:scale(.97); opacity:.7; } to { transform:scale(1); opacity:1; } }
@media (max-width: 640px) {
  .qa-db-form-grid { grid-template-columns: 1fr; }
}
@media (max-width: 960px) {
  .qa-db-explorer { grid-template-columns: 1fr; }
}
@media (max-width: 720px) {
  .qa-drawer, .qa-drawer-wide, .qa-drawer-flow { width: 100vw; }
  .qa-modal { width: 100%; }
  .qa-drawer-body, .qa-drawer-head { padding-left: 18px; padding-right: 18px; }
  .qa-modal-mask { padding: 12px; }
  .qa-modal { max-height: calc(100vh - 24px); }
  .qa-modal-title, .qa-modal-desc, .qa-modal-foot { padding-left: 18px; padding-right: 18px; }
  .qa-modal > :not(.qa-modal-title):not(.qa-modal-desc):not(.qa-modal-foot) { margin-left: 18px; margin-right: 18px; }
}
@media (max-width: 360px) {
  .qa-defect-fields { grid-template-columns: minmax(0,1fr); gap: 2px 0; }
  .qa-defect-fields dt { margin-top: 8px; }
  .qa-defect-fields dt:first-child { margin-top: 0; }
  .qa-defect-fields dd { margin: 0 0 6px; }
}
@keyframes qa-shimmer { 0% { background-position:200% 0; } 100% { background-position:-200% 0; } }
@media (max-width: 960px) {
  .qa-split-workbench { grid-template-columns: minmax(0, 1fr); }
  .qa-split-pane-resp { position: static; }
}
@media (max-width: 1024px) {
  .qa-sql-workbench { grid-template-columns: minmax(0, 1fr); }
  .qa-sql-sidebar { max-height: 260px; }
}
@media (max-width: 640px) {
  .qa-device-preview-card { flex-direction: column; align-items: stretch; }
  .qa-phone-bezel.is-compact { align-self: center; }
}
`

