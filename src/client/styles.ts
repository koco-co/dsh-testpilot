/**
 * dsh-testpilot Web Client 全局样式表。
 */

export const STYLE_ID = 'testpilot-style'

export const CSS_TEXT = `

.qa-page { display:flex; flex-direction:column; gap:16px; padding:20px 24px 32px; height:100%; overflow:auto; color:var(--dsh-color-text, var(--dsw-alias-label-primary,#1f2328)); font-size:13px; }
.qa-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; }
.qa-title { font-size:18px; font-weight:600; margin:0; }
.qa-sub { margin:4px 0 0; color:var(--dsh-color-text-secondary, var(--dsw-alias-label-secondary,#6b7280)); font-size:12px; }
.qa-badge-version { font-size:11px; padding:2px 8px; border-radius:999px; background:var(--dsw-alias-state-business-tertiary,#eef4fb); color:var(--dsw-alias-state-business-primary,#247bbf); border:1px solid var(--dsw-alias-border-l3,#d5e5f5); }
.qa-tab { appearance:none; border:0; background:transparent; padding:8px 14px; font-size:13px; color:var(--dsw-alias-label-secondary,#6b7280); border-bottom:2px solid transparent; cursor:pointer; }
.qa-tab:hover { color:var(--dsw-alias-label-primary,#1f2328); }
.qa-tab-active { color:var(--dsw-alias-state-business-primary,#247bbf); border-bottom-color:var(--dsw-alias-state-business-primary,#247bbf); font-weight:600; }
.qa-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px; }
.qa-kpis { display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:12px; }
.qa-card { border:1px solid var(--dsw-alias-border-l2,#e5e7eb); border-radius:10px; padding:14px 16px; background:var(--dsw-alias-bg-base,#fff); }
.qa-card h3 { margin:0 0 6px; font-size:12px; font-weight:500; color:var(--dsw-alias-label-secondary,#6b7280); }
.qa-num { font-size:26px; font-weight:600; line-height:1.1; }
.qa-dash-grid { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
.qa-progress-body { padding:14px 16px; display:flex; flex-direction:column; gap:10px; }
.qa-progress-row { display:flex; flex-direction:column; gap:6px; }
.qa-progress-label { display:flex; justify-content:space-between; gap:12px; font-size:12px; color:var(--dsw-alias-label-secondary,#4b5563); }
.qa-progress { height:8px; background:var(--dsw-alias-border-l1,#eef2f7); border-radius:999px; overflow:hidden; }
.qa-progress-fill { height:100%; background:var(--dsw-alias-state-business-primary,#247bbf); border-radius:999px; }
.qa-trend-chart { display:flex; flex-direction:column; gap:8px; padding:10px 14px 4px; }
.qa-sev-list { display:flex; flex-direction:column; gap:8px; }
.qa-sev-row { display:flex; align-items:center; gap:8px; }
.qa-sev-name { width:44px; font-size:12px; color:var(--dsw-alias-label-secondary,#5a6472); }
.qa-sev-bar { flex:1; height:8px; border-radius:999px; background:var(--dsw-alias-border-l1,#eef2f7); overflow:hidden; }
.qa-sev-bar > div { height:100%; border-radius:999px; }
.qa-sev-num { width:26px; text-align:right; font-variant-numeric:tabular-nums; font-size:12px; color:var(--dsw-alias-label-secondary,#5a6472); }
.qa-ai-launcher { position:fixed; right:28px; bottom:28px; z-index:40; border-radius:999px; padding:10px 18px; box-shadow:0 6px 24px rgba(0,0,0,.18); }
.qa-ai-answer { white-space:pre-wrap; background:var(--dsw-alias-card-fill-hover,#f7f9fc); border:1px solid var(--dsw-alias-border-l2,#e3e9f2); border-radius:8px; padding:10px 12px; font-size:13px; line-height:1.65; color:var(--dsw-alias-label-primary,#26303d); max-height:420px; overflow:auto; }
.qa-doc-editor { display:flex; flex-direction:column; gap:10px; }
pre.qa-doc-editor { display:block; margin:0; max-width:100%; white-space:pre-wrap; overflow-wrap:anywhere; word-break:break-word; font-family:inherit; font-size:13px; line-height:1.65; color:var(--dsw-alias-label-primary,#161616); }
pre.qa-mono.qa-doc-editor { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; }
.qa-doc-editor textarea { min-height:340px; font-family:inherit; }
.qa-panel { border:1px solid var(--dsw-alias-border-l2,#e5e7eb); border-radius:10px; background:var(--dsw-alias-bg-base,#fff); overflow:hidden; }
.qa-panel-head { display:flex; align-items:center; justify-content:space-between; padding:12px 16px; border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3); gap:12px; }
.qa-panel-head h3 { margin:0; font-size:13px; font-weight:600; }
.qa-table { width:100%; border-collapse:collapse; font-size:12px; }
.qa-table th { text-align:left; padding:9px 16px; color:var(--dsw-alias-label-secondary,#6b7280); font-weight:500; background:var(--dsw-alias-card-fill,#fafbfc); border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3); white-space:nowrap; }
.qa-table td { padding:10px 16px; border-bottom:1px solid var(--dsw-alias-border-l1,#f2f4f7); vertical-align:top; }
.qa-table tr:last-child td { border-bottom:0; }
.qa-mono { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); }
.qa-badge { display:inline-block; font-size:11px; padding:1px 8px; border-radius:999px; border:1px solid transparent; }
.qa-badge-draft { background:#fff7e6; color:#b45309; border-color:#fde3b3; }
.qa-badge-confirmed { background:#ecfdf5; color:#047857; border-color:#b7ebd4; }
.qa-badge-deprecated { background:#f3f4f6; color:var(--dsw-alias-label-secondary,#6b7280); border-color:var(--dsw-alias-border-l2,#e5e7eb); }
.qa-btn { appearance:none; border:1px solid var(--dsw-alias-border-l2,#d5d9e0); background:var(--dsw-alias-bg-base,#fff); color:var(--dsw-alias-label-primary,#1f2328); font-size:12px; padding:5px 12px; border-radius:7px; cursor:pointer; }
.qa-btn:hover { background:var(--dsw-alias-card-fill-hover,#f7f9fc); }
.qa-btn-primary { background:var(--dsw-alias-state-business-primary,#247bbf); border-color:var(--dsw-alias-state-business-primary,#247bbf); color:var(--dsw-alias-bg-base,#fff); }
.qa-btn-primary:hover { background:var(--dsw-alias-button-primary-hover,#1f6cab); }
.qa-btn:disabled { opacity:.5; cursor:not-allowed; }
.qa-form { display:flex; flex-direction:column; gap:10px; padding:14px 16px; border-top:1px dashed var(--dsw-alias-border-l2,#e5e7eb); background:var(--dsw-alias-card-fill,#fbfcfe); }
.qa-field { display:flex; flex-direction:column; gap:4px; }
.qa-field label { font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); }
.qa-field input, .qa-field textarea, .qa-field select { font:inherit; font-size:12px; padding:7px 9px; border:1px solid var(--dsw-alias-border-l2,#d5d9e0); border-radius:7px; background:var(--dsw-alias-bg-base,#fff); color:inherit; }
.qa-field textarea { min-height:64px; resize:vertical; }
.qa-row { display:flex; gap:8px; align-items:flex-end; flex-wrap:wrap; }
.qa-form-actions { display:flex; gap:8px; justify-content:flex-end; }
.qa-empty { padding:28px 16px; text-align:center; color:var(--dsw-alias-label-tertiary,#9ca3af); font-size:12px; }
.qa-error { border:1px solid #fecaca; background:#fef2f2; color:#b91c1c; padding:8px 12px; border-radius:8px; font-size:12px; }
.qa-hint { color:var(--dsw-alias-label-secondary,#6b7280); font-size:12px; line-height:1.7; }
.qa-chip { display:inline-flex; align-items:center; gap:4px; font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); }
/* 模块页外壳：顶部标题区 + 模块内二级导航 + 右侧内容区（7 个平级入口） */
.qa-module { display:flex; flex-direction:column; height:100%; min-height:0; color:var(--dsh-color-text, var(--dsw-alias-label-primary,#1f2328)); font-size:13px; }
.qa-module-head { flex:0 0 auto; padding:20px 24px 14px; border-bottom:1px solid var(--dsw-alias-border-l1,#eceef2); }
.qa-module-title { margin:0; font-size:19px; font-weight:600; }
.qa-module-body { display:flex; flex:1 1 auto; min-height:0; }
.qa-subnav { flex:0 0 218px; width:218px; display:flex; flex-direction:column; gap:16px; padding:16px 10px 20px; border-right:1px solid var(--dsw-alias-border-l1,#eceef2); background:var(--dsw-alias-card-fill,#fbfcfd); overflow:auto; }
.qa-subnav-group { display:flex; flex-direction:column; gap:2px; }
.qa-subnav-title { display:flex; align-items:center; gap:6px; padding:0 10px 6px; font-size:11px; font-weight:600; color:var(--dsw-alias-label-tertiary,#8a94a6); }
.qa-subnav-eyebrow { font-size:9px; font-weight:700; letter-spacing:.12em; color:var(--dsw-alias-label-tertiary,#a3abba); }
.qa-subnav-item { appearance:none; border:0; background:transparent; text-align:left; padding:7px 10px; border-radius:7px; font-size:13px; line-height:1.2; color:var(--dsw-alias-label-secondary,#3f4756); cursor:pointer; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.qa-subnav-item:hover { background:var(--dsw-alias-interactive-bg-hover,#eef3fa); color:var(--dsw-alias-label-primary,#1f2328); }
.qa-subnav-item-active { background:var(--dsw-alias-state-business-tertiary,#e8f2fc); color:var(--dsw-alias-state-business-primary,#247bbf); font-weight:600; }
.qa-subnav-bottom { margin-top:auto; padding-top:10px; border-top:1px dashed var(--dsw-alias-border-l2,#e2e6ec); }
.qa-content { flex:1 1 auto; min-width:0; overflow:auto; padding:18px 24px 32px; }
.qa-content-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; margin:0 0 14px; }
.qa-content-title { margin:0; font-size:15px; font-weight:600; }
.qa-content-sub { margin:4px 0 0; color:var(--dsh-color-text-secondary, var(--dsw-alias-label-secondary,#6b7280)); font-size:12px; }
.qa-stack { display:flex; flex-direction:column; gap:12px; }
.qa-placeholder { border:1px dashed var(--dsw-alias-border-l2,#dbe0e8); border-radius:10px; background:var(--dsw-alias-card-fill,#fbfcfe); padding:40px 20px; text-align:center; color:var(--dsw-alias-label-tertiary,#8a94a6); font-size:12px; }
.qa-defect-blank { width:100%; height:100%; }
/* 接口管理：KPI / 筛选 / 行操作 / 详情抽屉 */
.qa-filter-bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding:12px 16px; border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3); background:var(--dsw-alias-card-fill,#fbfcfe); }
.qa-input, .qa-select { font:inherit; font-size:12px; padding:7px 9px; border:1px solid var(--dsw-alias-border-l2,#d5d9e0); border-radius:7px; background:var(--dsw-alias-bg-base,#fff); color:inherit; }
.qa-input:focus, .qa-select:focus { outline:none; border-color:var(--dsw-alias-state-business-primary,#9dc3e6); box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary,#247bbf) 15%, transparent); }
.qa-filter-search { flex:1 1 220px; min-width:160px; }
.qa-filter-bar .qa-select { max-width:180px; }
.qa-table-actions { display:flex; gap:6px; align-items:center; }
.qa-table-actions .qa-btn { padding:3px 9px; }
.qa-badge-failed { background:#fef2f2; color:#b91c1c; border-color:#fecaca; }
.qa-drawer-mask { position:fixed; inset:0; z-index:1200; background:rgba(0,0,0,.32); display:flex; justify-content:flex-end; }
.qa-drawer { width:420px; max-width:100vw; height:100%; background:var(--dsw-alias-bg-base,#fff); display:flex; flex-direction:column; box-shadow:-10px 0 30px rgba(0,0,0,.12); }
.qa-drawer-wide { width:560px; }
.qa-drawer-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; padding:16px 18px; border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3); }
.qa-drawer-title { margin:0; font-size:15px; font-weight:600; }
.qa-drawer-actions { display:flex; align-items:center; gap:8px; flex-shrink:0; }
.qa-drawer-body { flex:1 1 auto; min-height:0; overflow:auto; padding:16px 18px 28px; display:flex; flex-direction:column; gap:14px; }
.qa-drawer-foot { display:flex; align-items:center; justify-content:flex-end; gap:8px; padding:16px 24px; border-top:.5px solid var(--dsw-alias-border-l2,#dedede); background:var(--dsw-alias-bg-layer-2,#fff); }
/* 抽屉内长表单两列网格：整行字段用 qa-form-2col-full 跨列 */
.qa-form-2col { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:12px 16px; align-items:start; }
.qa-form-2col-full { grid-column:1 / -1; }
@media (max-width:560px) { .qa-form-2col { grid-template-columns:minmax(0,1fr); } }
.qa-drawer-section { border:1px solid var(--dsw-alias-border-l1,#eef0f3); border-radius:10px; padding:12px 14px; display:flex; flex-direction:column; gap:8px; background:var(--dsw-alias-bg-base,#fff); }
.qa-drawer-section h4 { margin:0; font-size:12px; font-weight:600; color:var(--dsw-alias-label-secondary,#374151); }
.qa-kv { display:grid; grid-template-columns:88px minmax(0,1fr); gap:6px 10px; margin:0; font-size:12px; align-items:start; }
.qa-kv dt { color:var(--dsw-alias-label-secondary,#6b7280); }
.qa-kv dd { margin:0; word-break:break-word; }
.qa-content .qa-kv code { display:inline-block; justify-self:start; width:fit-content; max-width:100%; padding:2px 6px; border-radius:4px; background:rgba(6,6,6,.05); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.qa-code { margin:0; padding:8px 10px; border:1px solid var(--dsw-alias-border-l1,#eef0f3); border-radius:8px; background:var(--dsw-alias-card-fill,#fafbfc); font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11px; line-height:1.5; color:var(--dsw-alias-label-secondary,#4b5563); overflow:auto; max-height:220px; white-space:pre-wrap; word-break:break-all; }
.qa-break { word-break:break-word; }
.qa-assert-row { display:flex; gap:8px; padding:6px 0; border-bottom:1px dashed var(--dsw-alias-border-l1,#eef0f3); font-size:11px; align-items:flex-start; }
.qa-assert-row:last-child { border-bottom:0; }
.qa-pass { color:#047857; font-weight:600; }
.qa-fail { color:#b91c1c; font-weight:600; }
.qa-drawer .qa-table { font-size:11px; }
.qa-drawer .qa-table th, .qa-drawer .qa-table td { padding:6px 8px; }
.qa-drawer .qa-empty { padding:14px 8px; }
.qa-exec-box { display:flex; flex-direction:column; gap:8px; padding:10px 12px; border-radius:var(--dsw-radius-md,12px); border:.5px solid transparent; transition:background .18s ease, border-color .18s ease, box-shadow .18s ease; }
.qa-exec-running { background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#247bbf) 6%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-business-primary,#247bbf) 24%, transparent); }
.qa-exec-passed { background:color-mix(in srgb, var(--dsw-alias-state-success-primary,#16a34a) 5%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary,#16a34a) 22%, transparent); }
.qa-exec-failed { background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 5%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 22%, transparent); }
/* 执行结束后高亮 2 秒，帮助用户定位到刚出现的结果 */
.qa-exec-flash { animation:qa-flash 2s ease-out; }
@keyframes qa-flash { 0% { box-shadow:0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-business-primary,#247bbf) 45%, transparent); } 70% { box-shadow:0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-business-primary,#247bbf) 18%, transparent); } 100% { box-shadow:0 0 0 0 transparent; } }
/* 运行详情：AI 失败归因 + 缺陷闭环 */
.qa-analysis-actions { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.qa-analysis-panel { border:1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 24%, var(--dsw-alias-border-l2,#e5e7eb)); border-radius:10px; background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 4%, var(--dsw-alias-bg-layer-2,#fff)); padding:12px 14px; display:flex; flex-direction:column; gap:10px; }
.qa-analysis-title { font-size:12px; font-weight:600; color:var(--dsw-alias-state-business-primary,#d97757); }
.qa-analysis-cause { display:flex; align-items:center; gap:6px; font-size:12px; color:var(--dsw-alias-label-secondary,#475569); }
.qa-cause { padding:1px 8px; border-radius:999px; background:var(--dsw-alias-border-l1,#eef2f7); color:var(--dsw-alias-label-secondary,#334155); font-weight:600; }
.qa-cause-case { background:color-mix(in srgb, #f59e0b 16%, transparent); color:color-mix(in srgb, #b45309 82%, var(--dsw-alias-label-primary,#161616)); }
.qa-cause-env { background:color-mix(in srgb, #3b82f6 16%, transparent); color:color-mix(in srgb, #1d4ed8 82%, var(--dsw-alias-label-primary,#161616)); }
.qa-cause-product { background:color-mix(in srgb, #ef4444 16%, transparent); color:color-mix(in srgb, #b91c1c 82%, var(--dsw-alias-label-primary,#161616)); }
.qa-analysis-summary { margin:0; font-size:12px; line-height:1.7; color:var(--dsw-alias-label-primary,#1f2328); }
.qa-analysis-block { display:flex; flex-direction:column; gap:4px; }
.qa-analysis-block h5 { margin:0; font-size:11px; font-weight:600; color:var(--dsw-alias-label-secondary,#6b7280); }
.qa-analysis-text { margin:0; font-size:12px; line-height:1.7; color:var(--dsw-alias-label-secondary,#374151); white-space:pre-wrap; word-break:break-word; }
.qa-analysis-list { margin:0; padding-left:18px; display:flex; flex-direction:column; gap:4px; font-size:12px; line-height:1.6; color:var(--dsw-alias-label-secondary,#374151); }
.qa-analysis-muted { font-size:12px; color:var(--dsw-alias-label-tertiary,#9ca3af); line-height:1.7; }
.qa-analysis-foot { font-size:11px; color:var(--dsw-alias-label-tertiary,#9ca3af); border-top:1px dashed #e3eaf3; padding-top:8px; }
.qa-defect-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.qa-defect-id { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; font-weight:600; color:#b91c1c; }
.qa-defect-status { font-size:11px; padding:1px 8px; border-radius:999px; border:1px solid transparent; }
.qa-defect-status-open { background:color-mix(in srgb, #f59e0b 14%, transparent); color:color-mix(in srgb, #b45309 84%, var(--dsw-alias-label-primary,#161616)); border-color:color-mix(in srgb, #f59e0b 30%, transparent); }
.qa-defect-status-in_progress { background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 12%, transparent); color:var(--dsw-alias-state-business-primary,#d97757); border-color:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 28%, transparent); }
.qa-defect-status-resolved { background:color-mix(in srgb, #16a34a 13%, transparent); color:color-mix(in srgb, #047857 84%, var(--dsw-alias-label-primary,#161616)); border-color:color-mix(in srgb, #16a34a 28%, transparent); }
.qa-defect-status-closed { background:color-mix(in srgb, var(--dsw-alias-label-secondary,#6b7280) 11%, transparent); color:var(--dsw-alias-label-secondary,#6b7280); border-color:var(--dsw-alias-border-l2,#e5e7eb); }
.qa-defect-title { margin:0; font-size:12px; line-height:1.6; color:var(--dsw-alias-label-primary,#1f2328); }
.qa-defect-fields { display:grid; grid-template-columns:max-content minmax(0,1fr); gap:5px 10px; margin:0; font-size:12px; align-items:start; }
.qa-defect-fields dt { color:var(--dsw-alias-label-secondary,#6b7280); white-space:nowrap; }
.qa-defect-fields dd { margin:0; word-break:break-word; }
.qa-defect-steps { margin:0; padding-left:18px; display:flex; flex-direction:column; gap:3px; font-size:11px; line-height:1.6; color:var(--dsw-alias-label-secondary,#4b5563); }
.qa-defect-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.qa-defect-meta { font-size:11px; color:var(--dsw-alias-label-tertiary,#9ca3af); }
.qa-defect-row-badge { appearance:none; margin-left:6px; padding:1px 7px; border:1px solid color-mix(in srgb, #ef4444 30%, transparent); border-radius:999px; background:color-mix(in srgb, #ef4444 12%, transparent); color:color-mix(in srgb, #b91c1c 84%, var(--dsw-alias-label-primary,#161616)); font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:10px; line-height:1.6; cursor:pointer; }
.qa-defect-row-badge:hover { background:color-mix(in srgb, #ef4444 20%, transparent); }
.qa-sev { font-size:11px; padding:1px 8px; border-radius:999px; border:1px solid transparent; white-space:nowrap; }
.qa-sev-blocker { background:color-mix(in srgb, #ef4444 14%, transparent); color:color-mix(in srgb, #b91c1c 86%, var(--dsw-alias-label-primary,#161616)); border-color:color-mix(in srgb, #ef4444 30%, transparent); }
.qa-sev-critical { background:color-mix(in srgb, #f97316 14%, transparent); color:color-mix(in srgb, #c2410c 86%, var(--dsw-alias-label-primary,#161616)); border-color:color-mix(in srgb, #f97316 30%, transparent); }
.qa-sev-normal { background:color-mix(in srgb, #3b82f6 14%, transparent); color:color-mix(in srgb, #1d4ed8 86%, var(--dsw-alias-label-primary,#161616)); border-color:color-mix(in srgb, #3b82f6 30%, transparent); }
.qa-sev-minor { background:color-mix(in srgb, var(--dsw-alias-label-secondary,#6b7280) 11%, transparent); color:var(--dsw-alias-label-secondary,#4b5563); border-color:var(--dsw-alias-border-l2,#e5e7eb); }
.qa-btn-sm { padding:3px 9px; font-size:11px; border-radius:6px; }
/* 测试概览：回放趋势 / 结果分布 */
.qa-chart-grid { display:grid; grid-template-columns:minmax(0,1.45fr) minmax(260px,1fr); gap:12px; }
.qa-chart-body { padding:14px 16px 12px; display:flex; flex-direction:column; gap:10px; }
.qa-legend { display:flex; align-items:center; gap:16px; font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); }
.qa-legend-item { display:inline-flex; align-items:center; gap:5px; }
.qa-legend-dot { width:8px; height:8px; border-radius:2px; display:inline-block; }
.qa-legend-dot-pass { background:var(--dsw-alias-state-success-primary,#34a86b); }
.qa-legend-dot-fail { background:var(--dsw-alias-state-error-primary,#ef4444); }
/* v1.2：模块资产页（规范/业务流程/夹具/套件/计划/待澄清/覆盖审计）通用样式 */
.qa-toolbar { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding:10px 12px; border:1px solid var(--dsw-alias-border-l1,#eef0f3); border-radius:10px; background:var(--dsw-alias-bg-base,#fff); }
.qa-toolbar-info { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.qa-toolbar-actions { display:flex; align-items:center; gap:8px; }
.qa-gap-list { margin:0; padding-left:18px; display:flex; flex-direction:column; gap:4px; font-size:12px; color:var(--dsw-alias-label-secondary,#4b5563); }
.qa-check-list { display:flex; flex-direction:column; gap:6px; max-height:220px; overflow:auto; border:1px solid var(--dsw-alias-border-l1,#eef0f3); border-radius:8px; padding:10px 12px; }
.qa-check-item { font-size:12px; color:var(--dsw-alias-label-secondary,#374151); display:flex; align-items:center; gap:6px; }
.qa-pill { display:inline-block; font-size:10px; font-weight:600; padding:1px 8px; border-radius:999px; border:1px solid transparent; }
.qa-pill-green { background:color-mix(in srgb, #16a34a 13%, transparent); color:color-mix(in srgb, #047857 84%, var(--dsw-alias-label-primary,#161616)); border-color:color-mix(in srgb, #16a34a 28%, transparent); }
.qa-pill-amber { background:color-mix(in srgb, #f59e0b 14%, transparent); color:color-mix(in srgb, #b45309 84%, var(--dsw-alias-label-primary,#161616)); border-color:color-mix(in srgb, #f59e0b 30%, transparent); }
.qa-pill-gray { background:color-mix(in srgb, var(--dsw-alias-label-secondary,#6b7280) 11%, transparent); color:var(--dsw-alias-label-secondary,#6b7280); border-color:var(--dsw-alias-border-l2,#e5e7eb); }
.qa-success { padding:8px 12px; border-radius:8px; font-size:12px; background:color-mix(in srgb, #16a34a 12%, transparent); color:color-mix(in srgb, #047857 86%, var(--dsw-alias-label-primary,#161616)); border:1px solid color-mix(in srgb, #16a34a 28%, transparent); }
.qa-legend-dot-idle { background:var(--dsw-alias-border-l2,#d5d9e0); }
.qa-bars { display:flex; align-items:stretch; gap:8px; padding:4px 2px 0; }
.qa-bar-col { flex:1 1 0; min-width:0; display:flex; flex-direction:column; align-items:center; gap:4px; }
.qa-bar-total { font-size:10px; color:var(--dsw-alias-label-tertiary,#9ca3af); line-height:1; height:12px; }
.qa-bar-track { height:130px; width:100%; max-width:46px; display:flex; align-items:flex-end; }
.qa-bar-stack { width:100%; display:flex; flex-direction:column-reverse; min-height:2px; border-radius:3px 3px 1px 1px; overflow:hidden; }
.qa-bar-pass { background:var(--dsw-alias-state-success-primary,#34a86b); }
.qa-bar-fail { background:var(--dsw-alias-state-error-primary,#ef4444); }
.qa-bar-label { font-size:10px; color:var(--dsw-alias-label-tertiary,#9ca3af); white-space:nowrap; }
.qa-donut-body { display:flex; align-items:center; gap:18px; padding:18px 16px; flex-wrap:wrap; }
.qa-donut-legend { display:flex; flex-direction:column; gap:8px; font-size:12px; }
/* 用例节点流：步骤编排 + 执行进度流水（逐节点结果） */
.qa-drawer-flow { width:520px; }
.qa-flow { display:flex; flex-direction:column; }
.qa-flow-item { display:flex; gap:10px; }
.qa-flow-rail { flex:0 0 28px; display:flex; flex-direction:column; align-items:center; }
.qa-flow-node { flex:0 0 auto; width:26px; height:26px; border-radius:999px; display:flex; align-items:center; justify-content:center; font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11px; font-weight:600; background:var(--dsw-alias-state-business-tertiary,#eef4fb); color:var(--dsw-alias-state-business-primary,#247bbf); border:1px solid var(--dsw-alias-border-l3,#d5e5f5); }
.qa-flow-node-pass { background:#ecfdf5; color:#047857; border-color:#b7ebd4; }
.qa-flow-node-fail { background:#fef2f2; color:#b91c1c; border-color:#fecaca; }
.qa-flow-connector { width:1px; flex:1 1 auto; min-height:10px; background:var(--dsw-alias-border-l2,#e5e7eb); }
.qa-flow-body { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:6px; padding-bottom:12px; }
.qa-flow-line { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.qa-flow-title { font-size:12px; font-weight:600; }
.qa-flow-meta { font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); }
.qa-flow-toggle { appearance:none; border:0; background:transparent; padding:0; font-size:11px; color:var(--dsw-alias-state-business-primary,#247bbf); cursor:pointer; }
.qa-flow-detail { display:flex; flex-direction:column; gap:8px; padding:8px 10px; border:1px dashed var(--dsw-alias-border-l2,#e2e6ec); border-radius:8px; background:var(--dsw-alias-card-fill,#fbfcfe); }
.qa-flow-actions { display:flex; gap:4px; margin-left:auto; }
.qa-flow-actions .qa-btn { padding:2px 8px; }
.qa-step-editor { display:flex; flex-direction:column; gap:8px; padding:10px 12px; border:1px solid var(--dsw-alias-border-l1,#eef0f3); border-radius:8px; background:var(--dsw-alias-card-fill,#fbfcfe); }
.qa-step-editor-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.qa-step-grid { display:grid; grid-template-columns:minmax(0,1.3fr) minmax(0,1fr); gap:8px; }
.qa-run-summary { display:flex; align-items:center; gap:14px; flex-wrap:wrap; }
.qa-run-total { font-size:18px; font-weight:600; }
/* TestPilot：单入口 = 顶部模块菜单 + 模块标题 + 左侧子菜单 */
.qa-workbench-top { flex:0 0 auto; display:flex; align-items:flex-end; gap:4px; padding:0 20px; border-bottom:1px solid var(--dsw-alias-border-l1,#eceef2); background:var(--dsw-alias-card-fill,#fbfcfd); }
.qa-topnav { display:flex; align-items:flex-end; gap:2px; flex-wrap:wrap; min-width:0; }
.qa-topnav-item { appearance:none; border:0; background:transparent; padding:10px 12px 9px; font-size:13px; line-height:1.2; color:var(--dsw-alias-label-secondary,#3f4756); cursor:pointer; border-bottom:2px solid transparent; }
.qa-topnav-item:hover { color:var(--dsw-alias-label-primary,#1f2328); background:var(--dsw-alias-interactive-bg-hover,#eef3fa); }
.qa-topnav-item-active { color:var(--dsw-alias-state-business-primary,#247bbf); border-bottom-color:var(--dsw-alias-state-business-primary,#247bbf); font-weight:600; }
.qa-topnav-settings { margin-left:auto; }
.qa-content-blank { padding:0; }
/* 设置：顶部菜单 / 左侧子菜单开关 */
.qa-settings-rows { display:flex; flex-direction:column; }
.qa-settings-row { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:10px 16px; border-bottom:1px solid var(--dsw-alias-border-l1,#f2f4f7); }
.qa-settings-row:last-child { border-bottom:0; }
.qa-settings-label { display:flex; flex-direction:column; gap:2px; min-width:0; }
.qa-settings-name { font-size:12px; font-weight:500; }
.qa-settings-hint { font-size:11px; color:var(--dsw-alias-label-tertiary,#8a94a6); }
.qa-settings-group { border-top:1px solid var(--dsw-alias-border-l1,#eef0f3); }
.qa-settings-group:first-child { border-top:0; }
.qa-settings-group-head { padding:9px 16px 3px; font-size:11px; font-weight:600; color:var(--dsw-alias-label-tertiary,#8a94a6); background:var(--dsw-alias-card-fill,#fafbfc); }
.qa-settings-empty { padding:8px 16px 12px; font-size:11px; color:var(--dsw-alias-label-tertiary,#9ca3af); }
.qa-switch { appearance:none; flex:0 0 auto; width:36px; height:20px; padding:0; border:1px solid var(--dsw-alias-border-l3,#cbd2db); border-radius:999px; background:var(--dsw-alias-border-l2,#e5e7eb); position:relative; cursor:pointer; transition:background .15s ease; }
.qa-switch-on { background:var(--dsw-alias-state-business-primary,#247bbf); border-color:var(--dsw-alias-state-business-primary,#247bbf); }
.qa-switch:disabled { opacity:.45; cursor:not-allowed; }
.qa-switch-thumb { position:absolute; top:1px; left:1px; width:16px; height:16px; border-radius:50%; background:var(--dsw-alias-switch-thumb,#fff); transition:left .15s ease; box-shadow:0 1px 2px rgba(0,0,0,.12); }
.qa-switch-on .qa-switch-thumb { left:17px; }
/* 接口管理：视频卡片行 */
.qa-api-list { display:flex; flex-direction:column; }
.qa-api-row { display:flex; flex-direction:column; gap:10px; padding:13px 16px; border-bottom:1px solid var(--dsw-alias-border-l1,#f2f4f7); }
.qa-api-row:last-child { border-bottom:0; }
.qa-api-row-top { display:flex; align-items:flex-start; gap:16px; }
.qa-api-main { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:6px; }
.qa-api-line { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.qa-api-name { font-size:13px; font-weight:500; }
.qa-api-source { font-size:11px; color:var(--dsw-alias-label-tertiary,#8a94a6); }
.qa-api-meta { display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; }
.qa-api-actions { display:flex; align-items:center; gap:12px; flex:0 0 auto; padding-top:2px; }
.qa-link { appearance:none; border:0; background:transparent; padding:2px 0; font-size:12px; color:var(--dsw-alias-state-business-primary,#247bbf); cursor:pointer; }
.qa-link:hover { text-decoration:underline; }
.qa-link:disabled { color:var(--dsw-alias-label-tertiary,#9ca3af); cursor:not-allowed; text-decoration:none; }
.qa-method { display:inline-block; font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:10px; font-weight:700; letter-spacing:.04em; padding:1px 6px; border-radius:4px; border:1px solid transparent; }
.qa-method-get { background:#ecfdf5; color:#047857; border-color:#b7ebd4; }
.qa-method-post { background:var(--dsw-alias-state-business-tertiary,#eef4fb); color:var(--dsw-alias-state-business-primary,#247bbf); border-color:var(--dsw-alias-border-l3,#d5e5f5); }
.qa-method-put { background:#fff7e6; color:#b45309; border-color:#fde3b3; }
.qa-method-patch { background:#f5f3ff; color:#6d28d9; border-color:#ddd6fe; }
.qa-method-delete { background:#fef2f2; color:#b91c1c; border-color:#fecaca; }
.qa-method-other { background:#f3f4f6; color:var(--dsw-alias-label-secondary,#6b7280); border-color:var(--dsw-alias-border-l2,#e5e7eb); }
.qa-inline-debug { margin:0; padding:12px 14px; border:1px dashed var(--dsw-alias-border-l2,#dbe0e8); border-radius:8px; background:var(--dsw-alias-card-fill,#fbfcfe); display:flex; flex-direction:column; gap:10px; }
/* 接口依赖图谱：KPI / 接口目录 / 参数流向 / 全局拓扑 / 映射清单 */
.qa-deps-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; }
.qa-deps-kpi-warn { border-color:#fde3b3; background:#fffdf7; }
.qa-deps-kpi-warn .qa-num { color:#b45309; }
.qa-deps-loading { color:var(--dsw-alias-label-tertiary,#8a94a6); font-size:12px; }
.qa-deps-error-body { display:flex; flex-direction:column; align-items:flex-start; gap:10px; padding:16px; }
.qa-deps-toolbar { border:1px solid var(--dsw-alias-border-l2,#e5e7eb); border-radius:10px; background:var(--dsw-alias-card-fill,#fbfcfe); }
.qa-deps-layout { display:grid; grid-template-columns:270px minmax(0,1fr); gap:12px; align-items:start; }
.qa-deps-catalog { position:sticky; top:0; overflow:hidden; }
.qa-deps-catalog-filter { padding:10px 12px; border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3); background:var(--dsw-alias-card-fill,#fbfcfe); }
.qa-deps-catalog-select { width:100%; }
.qa-deps-catalog-list { display:flex; flex-direction:column; max-height:600px; overflow:auto; }
.qa-deps-catalog-item { appearance:none; border:0; border-bottom:1px solid var(--dsw-alias-border-l1,#f2f4f7); background:var(--dsw-alias-bg-base,#fff); text-align:left; padding:10px 12px; display:flex; flex-direction:column; gap:4px; cursor:pointer; font:inherit; color:inherit; }
.qa-deps-catalog-item:last-child { border-bottom:0; }
.qa-deps-catalog-item:hover { background:var(--dsw-alias-card-fill-hover,#f7f9fc); }
.qa-deps-catalog-item-active { background:var(--dsw-alias-state-business-tertiary,#e8f2fc); box-shadow:inset 3px 0 0 var(--dsw-alias-state-business-primary,#247bbf); }
.qa-deps-catalog-line { display:flex; align-items:center; gap:6px; min-width:0; }
.qa-deps-catalog-path { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11px; color:var(--dsw-alias-label-primary,#1f2328); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.qa-deps-catalog-name { font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.qa-deps-catalog-meta { font-size:10px; color:var(--dsw-alias-label-tertiary,#8a94a6); }
.qa-deps-catalog-muted { font-size:10px; color:var(--dsw-alias-label-tertiary,#9ca3af); }
.qa-deps-main { min-width:0; }
.qa-deps-tabs { display:flex; align-items:center; gap:2px; padding:0 12px; border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3); background:var(--dsw-alias-card-fill,#fbfcfe); }
.qa-deps-graph { position:relative; height:520px; overflow:hidden; background-color:var(--dsw-alias-card-fill,#fbfcfe); background-image:radial-gradient(var(--dsw-alias-border-l2,#e2e8f0) 1px, transparent 1px); background-size:18px 18px; cursor:grab; user-select:none; touch-action:none; }
.qa-deps-graph-dragging { cursor:grabbing; }
.qa-deps-graph-svg { display:block; width:100%; height:100%; }
.qa-deps-node { cursor:pointer; }
.qa-deps-node-active .qa-deps-node-card { stroke:var(--dsw-alias-state-business-primary,#247bbf); stroke-width:2; }
.qa-deps-node:focus { outline:none; }
.qa-deps-node:focus-visible .qa-deps-node-card { stroke:var(--dsw-alias-state-business-primary,#247bbf); stroke-width:2; stroke-dasharray:4 3; }
.qa-deps-graph-toolbar { position:absolute; top:10px; left:12px; display:flex; gap:4px; z-index:1; }
.qa-deps-graph-toolbar .qa-btn { padding:3px 8px; font-size:11px; background:rgba(255,255,255,.94); }
.qa-deps-legend { position:absolute; left:12px; bottom:10px; z-index:1; display:flex; align-items:center; gap:10px; padding:3px 8px; border-radius:8px; background:rgba(255,255,255,.94); border:1px solid var(--dsw-alias-border-l1,#e9e9e9); }
.qa-deps-legend-item { display:flex; align-items:center; gap:4px; font-size:11px; color:var(--dsw-alias-label-secondary,#70696b); }
.qa-deps-legend-dot { display:inline-flex; align-items:center; justify-content:center; min-width:34px; height:15px; padding:0 4px; border-radius:4px; font-size:9.5px; font-weight:700; }
.qa-deps-graph-empty { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; padding:0 24px; color:var(--dsw-alias-label-tertiary,#9ca3af); font-size:12px; pointer-events:none; }
.qa-deps-graph-count { position:absolute; right:12px; bottom:10px; padding:2px 8px; border:1px solid var(--dsw-alias-border-l2,#e5e7eb); border-radius:6px; background:rgba(255,255,255,.9); color:var(--dsw-alias-label-secondary,#6b7280); font-size:11px; pointer-events:none; }
.qa-deps-flow { display:flex; flex-direction:column; gap:12px; padding:14px 16px; }
.qa-deps-flow-group { border:1px solid var(--dsw-alias-border-l1,#eef0f3); border-radius:9px; overflow:hidden; }
.qa-deps-flow-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:9px 12px; background:var(--dsw-alias-card-fill,#fbfcfe); border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3); }
.qa-deps-flow-name { min-width:0; font-size:12px; font-weight:600; overflow-wrap:anywhere; }
.qa-deps-flow-count { margin-left:auto; font-size:11px; color:var(--dsw-alias-label-tertiary,#8a94a6); }
.qa-deps-flow-rows { display:flex; flex-direction:column; }
.qa-deps-flow-row { display:grid; grid-template-columns:minmax(110px,1fr) 20px minmax(0,1.6fr) auto minmax(90px,1fr); align-items:center; gap:8px; padding:8px 12px; border-bottom:1px solid var(--dsw-alias-border-l1,#f5f7fa); font-size:11px; }
.qa-deps-flow-row:last-child { border-bottom:0; }
.qa-deps-flow-row .qa-mono { overflow-wrap:anywhere; }
.qa-deps-flow-target { display:flex; align-items:center; gap:6px; min-width:0; }
.qa-deps-flow-target .qa-mono { overflow-wrap:anywhere; }
.qa-deps-arrow { text-align:center; color:var(--dsw-alias-label-tertiary,#9ca3af); }
.qa-deps-param-in { display:inline-block; padding:1px 6px; border-radius:4px; border:1px solid var(--dsw-alias-border-l2,#e5e7eb); background:#f3f4f6; color:var(--dsw-alias-label-secondary,#4b5563); font-size:10px; font-weight:600; }
.qa-deps-param-in-path { background:var(--dsw-alias-state-business-tertiary,#eef4fb); border-color:var(--dsw-alias-border-l3,#d5e5f5); color:var(--dsw-alias-state-business-primary,#247bbf); }
.qa-deps-param-in-query { background:#ecfdf5; border-color:#b7ebd4; color:#047857; }
.qa-deps-param-in-header { background:#fff7e6; border-color:#fde3b3; color:#b45309; }
.qa-deps-param-in-body { background:#f5f3ff; border-color:#ddd6fe; color:#6d28d9; }
.qa-deps-node-ref { display:flex; align-items:center; gap:6px; min-width:0; }
.qa-deps-node-ref .qa-mono { white-space:nowrap; }
.qa-deps-basis { max-width:280px; color:var(--dsw-alias-label-secondary,#6b7280); overflow-wrap:anywhere; }
.qa-deps-table-wrap { overflow-x:auto; }
.qa-deps-table-wrap .qa-table { min-width:860px; font-size:11px; }
.qa-deps-table-wrap .qa-table th, .qa-deps-table-wrap .qa-table td { padding:7px 8px; white-space:nowrap; }
.qa-deps-table-wrap .qa-badge { white-space:nowrap; }
.qa-deps-table-wrap .qa-table td.qa-deps-basis { min-width:170px; white-space:normal; overflow-wrap:anywhere; }
/* Web 自动化：脚本列表 / 脚本编辑 / 执行证据 */
.qa-web-list { display:flex; flex-direction:column; }
.qa-web-row { display:flex; flex-direction:column; gap:8px; padding:13px 16px; border-bottom:1px solid var(--dsw-alias-border-l1,#f2f4f7); }
.qa-web-row:last-child { border-bottom:0; }
.qa-web-row-top { display:flex; align-items:flex-start; gap:16px; }
.qa-web-main { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:6px; }
.qa-web-line { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.qa-web-name { font-size:13px; font-weight:600; }
.qa-web-desc { font-size:12px; color:var(--dsw-alias-label-secondary,#6b7280); line-height:1.6; overflow-wrap:anywhere; }
.qa-web-meta { display:flex; align-items:center; gap:14px; flex-wrap:wrap; font-size:11px; color:var(--dsw-alias-label-tertiary,#8a94a6); }
.qa-web-actions { display:flex; align-items:center; gap:10px; flex:0 0 auto; padding-top:2px; }
.qa-web-editor { width:100%; min-height:380px; box-sizing:border-box; font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; line-height:1.6; padding:10px 12px; border:1px solid var(--dsw-alias-border-l2,#d5d9e0); border-radius:8px; background:var(--dsw-alias-card-fill,#fbfcfe); color:var(--dsw-alias-label-primary,#1f2328); resize:vertical; }
.qa-web-editor:focus { outline:none; border-color:var(--dsw-alias-state-business-primary,#9dc3e6); box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary,#247bbf) 15%, transparent); }
.qa-web-editor-meta { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
.qa-check { display:flex; align-items:center; gap:6px; font-size:12px; color:var(--dsw-alias-label-secondary,#374151); }
.qa-check input { margin:0; }
.qa-evidence-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:12px; }
.qa-evidence-item { border:1px solid var(--dsw-alias-border-l1,#eef0f3); border-radius:9px; background:var(--dsw-alias-card-fill,#fbfcfe); overflow:hidden; display:flex; flex-direction:column; }
.qa-evidence-img { display:block; width:100%; height:auto; background:var(--dsw-alias-bg-base,#fff); }
.qa-evidence-caption { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:7px 10px; font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); border-top:1px solid var(--dsw-alias-border-l1,#eef0f3); }
/* 运行中心：异步执行状态 / 取消 / 后台执行 */
.qa-badge-queued { background:#eef2ff; color:#4338ca; border-color:#c7d2fe; }
.qa-badge-running { background:#eff6ff; color:#1d4ed8; border-color:#bfdbfe; }
.qa-badge-canceled { background:#f3f4f6; color:var(--dsw-alias-label-secondary,#6b7280); border-color:var(--dsw-alias-border-l2,#e5e7eb); }
.qa-btn-danger { color:#b91c1c; border-color:#fecaca; background:var(--dsw-alias-bg-base,#fff); }
.qa-btn-danger:hover:not(:disabled) { background:#fef2f2; border-color:#fca5a5; }
.qa-table-actions .qa-btn-danger { color:#b91c1c; }
.qa-run-live { display:flex; flex-direction:column; gap:8px; padding:12px 16px; }
.qa-run-live-row { display:flex; align-items:center; gap:10px; flex-wrap:wrap; padding:8px 10px; border:1px solid var(--dsw-alias-border-l1,#eef0f3); border-radius:8px; background:var(--dsw-alias-card-fill,#fbfcfe); }
.qa-run-live-id { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11px; color:var(--dsw-alias-label-secondary,#374151); }
.qa-run-live-name { flex:1 1 auto; min-width:120px; font-size:12px; color:var(--dsw-alias-label-secondary,#374151); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.qa-run-live-time { font-size:11px; color:var(--dsw-alias-label-tertiary,#8a94a6); }
.qa-run-live-notice { margin:0 16px 12px; font-size:12px; color:#9a3412; background:#fff7ed; border:1px solid #fed7aa; border-radius:8px; padding:8px 10px; }
.qa-run-poll-note { font-size:11px; color:var(--dsw-alias-label-tertiary,#8a94a6); }
@media (max-width: 980px) {
  .qa-chart-grid { grid-template-columns:1fr; }
  .qa-drawer, .qa-drawer-wide, .qa-drawer-flow { width:100vw; }
  .qa-step-grid { grid-template-columns:1fr; }
  .qa-deps-layout { grid-template-columns:1fr; }
  .qa-deps-catalog { position:static; }
  .qa-deps-graph { height:420px; }
  .qa-deps-flow-row { grid-template-columns:1fr; }
}

/* ===== DSH 原生视觉对齐：Claude 主题 token + 原生控件几何（v1.9） ===== */
.qa-module, .qa-page { color:var(--dsw-alias-label-primary,#161616); font-size:13px; -webkit-font-smoothing:antialiased; }
.qa-workbench-top { align-items:center; gap:12px; padding:10px 24px; background:transparent; border-bottom:1px solid var(--dsw-alias-border-l1,#e9e9e9); }
.qa-topnav { align-items:center; gap:2px; padding:2px; border-radius:14px; background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 5%, transparent); }
.qa-topnav-item { height:30px; padding:0 12px; border:0; border-radius:12px; font-size:14px; font-weight:500; line-height:20px; color:var(--dsw-alias-label-secondary,#70696b); }
.qa-topnav-item:hover { color:var(--dsw-alias-label-primary,#161616); background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 5%, transparent); }
.qa-topnav-item-active { color:var(--dsw-alias-label-primary,#161616); background:var(--dsw-alias-bg-layer-3,#fff); box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l3,#cfcfcf); font-weight:500; }
.qa-topnav-settings { height:32px; padding:0 12px; border-radius:12px; border:.5px solid var(--dsw-alias-border-l3,#cfcfcf); background:var(--dsw-alias-bg-base,#fff); color:var(--dsw-alias-label-secondary,#70696b); font-weight:500; }
.qa-topnav-settings:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.08)); color:var(--dsw-alias-label-primary,#161616); }
.qa-module-head { padding:20px 24px 12px; border-bottom:0; }
.qa-module-title { font-size:20px; font-weight:500; letter-spacing:0; color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav { flex:0 0 208px; width:208px; padding:14px 10px 20px; gap:18px; border-right:1px solid var(--dsw-alias-border-l1,#e9e9e9); background:transparent; }
.qa-subnav-title { padding:0 10px 4px; font-size:11px; font-weight:500; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-subnav-eyebrow { font-size:9px; letter-spacing:.14em; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-subnav-item { height:30px; padding:0 10px; border-radius:8px; font-size:13px; color:var(--dsw-alias-label-secondary,#70696b); display:flex; align-items:center; }
.qa-subnav-item:hover { background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 6%, transparent); color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav-item-active { background:var(--dsw-specific-sidebar-nav-item-active,#ebeef2); color:var(--dsw-alias-label-primary,#161616); font-weight:500; }
.qa-content { padding:16px 24px 32px; }
.qa-content-head { margin:0 0 14px; align-items:flex-start; }
.qa-content-title { font-size:17px; font-weight:500; color:var(--dsw-alias-label-primary,#161616); }
.qa-content-sub { margin-top:4px; color:var(--dsw-alias-label-secondary,#70696b); font-size:12.5px; }
/* ===== v1.10 原生视觉对齐 =====
   数值来源：DSH 官方 primitives CSS（_button_1ulci/_input_14sgc/_field_181ew/_pill_rs966/
   _switch_1ik0f/_modal_1ytzq/_toast_af3m1）与内置「插件」「自动化任务」页实测；
   颜色一律走 --dsw-alias-* 主题变量，暗色主题自动跟随。 */
.qa-content { max-width:1280px; margin:0 auto; width:100%; padding:22px 28px 76px; box-sizing:border-box; }
.qa-content-title { font-size:20px; font-weight:500; line-height:1.3; color:var(--dsw-alias-label-primary,#161616); }
.qa-nowrap { white-space:nowrap; }
.qa-clamp-2 { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.qa-content-sub { margin-top:6px; color:var(--dsw-alias-label-secondary,#70696b); font-size:13px; line-height:1.65; }
.qa-content-sub { display:flex; align-items:flex-start; gap:4px; max-width:min(100%, 960px); }
.qa-content-sub-text { flex:1 1 auto; min-width:0; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; text-overflow:ellipsis; }
.qa-content-sub .qa-info-tip { flex:0 0 auto; margin-left:0; margin-top:2px; }
.qa-module-head { padding:22px 28px 10px; max-width:1280px; margin:0 auto; width:100%; box-sizing:border-box; }
.qa-module { font-size:14px; line-height:22px; }
.qa-module-title { font-size:20px; font-weight:500; line-height:1.3; letter-spacing:0; color:var(--dsw-alias-label-primary,#161616); }
/* 按钮：原生 md 36px/12 圆角/14px，sm 28px/8 圆角/12px；次级按钮为发丝描边 */
.qa-btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; height:36px; padding:0 14px; border:0; border-radius:var(--dsw-radius-md,12px); background:transparent; color:var(--dsw-alias-label-primary,#161616); font-size:14px; font-weight:400; line-height:22px; white-space:nowrap; cursor:pointer; box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l3,#cfcfcf); transition:background .12s ease, box-shadow .12s ease; }
.qa-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.08)); }
.qa-btn:active:not(:disabled) { background:var(--dsw-alias-interactive-bg-active,rgba(6,6,6,.12)); }
.qa-btn-primary { background:var(--dsw-alias-button-primary-fill,#d97757); color:var(--dsw-alias-label-primary-foreground,#fff); box-shadow:none; }
.qa-btn-primary:hover:not(:disabled) { background:var(--dsw-alias-button-primary-hover,#c46343); }
.qa-btn-danger { color:var(--dsw-alias-state-error-primary,#ec1313); box-shadow:inset 0 0 0 .5px color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 45%, transparent); }
.qa-btn-danger:hover:not(:disabled) { background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 8%, transparent); }
.qa-btn-sm { height:28px; padding:0 10px; font-size:12px; line-height:18px; border-radius:var(--dsw-radius-sm,8px); }
.qa-btn:disabled { opacity:.4; cursor:not-allowed; }
.qa-btn:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary,#d97757); outline-offset:2px; }
.qa-file-btn { position:relative; overflow:hidden; cursor:pointer; }
.qa-table-actions { gap:6px; }
.qa-table .qa-btn, .qa-table-actions .qa-btn, .qa-drawer .qa-table .qa-btn { height:28px; padding:0 10px; font-size:12px; border-radius:var(--dsw-radius-sm,8px); margin:0; }
.qa-link { color:var(--dsw-alias-link,#bf6446); font-size:13px; border-radius:6px; }
.qa-link:hover { text-decoration:underline; }
/* 输入控件：原生 field 34px/12 圆角/发丝边框/13px；聚焦仅变强调色边框 */
.qa-input, .qa-select, .qa-field input, .qa-field select, .qa-field textarea, .qa-toolbar input, .qa-toolbar select { height:34px; border-radius:var(--dsw-radius-md,12px); border:.5px solid var(--dsw-alias-border-l4,#d9dde3); background:var(--dsw-alias-bg-layer-1,#fff); color:var(--dsw-alias-label-primary,#161616); font-size:13px; line-height:1.5; padding:0 12px; }
.qa-field textarea, .qa-input.qa-textarea { height:auto; min-height:88px; padding:10px 12px; line-height:1.65; }
.qa-input:hover, .qa-select:hover, .qa-field input:hover, .qa-field select:hover, .qa-field textarea:hover, .qa-toolbar input:hover, .qa-toolbar select:hover { border-color:var(--dsw-alias-border-l3,#cfcfcf); }
.qa-input:focus, .qa-select:focus, .qa-field input:focus, .qa-field select:focus, .qa-field textarea:focus, .qa-toolbar input:focus, .qa-toolbar select:focus { outline:none; border-color:var(--dsw-alias-state-business-primary,#d97757); box-shadow:none; }
.qa-input::placeholder, .qa-field input::placeholder, .qa-field textarea::placeholder { color:var(--dsw-alias-label-dimmed,#b2acae); }
.qa-field { gap:6px; }
.qa-field label { font-size:13px; font-weight:500; color:var(--dsw-alias-label-primary,#161616); }
.qa-form { background:var(--dsw-alias-bg-layer-1,#fafafa); border-top:.5px solid var(--dsw-alias-border-l2,#dedede); padding:16px 18px; border-radius:12px; }
/* 卡片 / 面板：原生 radius-lg 16px + 发丝描边；KPI 数字 28/500 */
.qa-card { border-radius:var(--dsw-radius-xl,20px); border:.5px solid var(--dsw-alias-settings-card-stroke,#00000029); background:var(--dsw-alias-bg-layer-2,#fff); padding:14px 16px; min-width:0; }
.qa-card h3 { font-size:13px; font-weight:500; color:var(--dsw-alias-label-secondary,#70696b); margin-bottom:6px; }
.qa-num { font-size:clamp(18px, 3vw, 28px); font-weight:500; letter-spacing:-.02em; font-variant-numeric:tabular-nums; color:var(--dsw-alias-label-primary,#161616); white-space:nowrap; }
.qa-panel { border-radius:var(--dsw-radius-xl,20px); border:.5px solid var(--dsw-alias-settings-card-stroke,#00000029); background:var(--dsw-alias-bg-layer-2,#fff); }
.qa-panel-head { padding:14px 18px; border-bottom:.5px solid var(--dsw-alias-border-l2,#dedede); }
.qa-panel-head h3 { font-size:14px; font-weight:500; }
/* 表格：表头 12/500 secondary + 浅底，行 13px、44px 高、发丝分隔、悬停 3% 着色 */
.qa-table { font-size:13px; }
.qa-table th { height:38px; padding:0 16px; font-size:12px; font-weight:500; color:var(--dsw-alias-label-secondary,#70696b); background:var(--dsw-alias-bg-layer-1,#fafafa); border-bottom:.5px solid var(--dsw-alias-border-l2,#dedede); }
.qa-table td { padding:10px 16px; color:var(--dsw-alias-label-primary,#161616); border-bottom:.5px solid var(--dsw-alias-border-l1,#e9e9e9); vertical-align:middle; line-height:1.55; }
.qa-table tbody tr:last-child td { border-bottom:0; }
.qa-table tbody tr:hover td { background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 3%, transparent); }
.qa-mono { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; color:var(--dsw-alias-label-secondary,#70696b); }
/* 徽标 / 胶囊：原生 pill 24px、999 圆角、12px；语义色全部 token 化 */
.qa-badge, .qa-pill, .qa-sev, .qa-defect-status { display:inline-flex; align-items:center; gap:4px; height:20px; padding:0 7px; border-radius:999px; border:0; font-size:11px; font-weight:500; line-height:1; white-space:nowrap; }
.qa-badge { display:inline-flex; }
.qa-badge-draft { background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#f59e0b) 14%, transparent); color:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#f59e0b) 72%, var(--dsw-alias-label-primary,#161616)); }
.qa-badge-confirmed { background:color-mix(in srgb, var(--dsw-alias-state-success-primary,#22c55e) 14%, transparent); color:color-mix(in srgb, var(--dsw-alias-state-success-primary,#22c55e) 66%, var(--dsw-alias-label-primary,#161616)); }
.qa-badge-deprecated { background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 7%, transparent); color:var(--dsw-alias-label-secondary,#70696b); }
.qa-badge-failed { background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 12%, transparent); color:var(--dsw-alias-state-error-primary,#ec1313); }
.qa-badge-running { background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 14%, transparent); color:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 78%, var(--dsw-alias-label-primary,#161616)); }
.qa-badge-queued { background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 7%, transparent); color:var(--dsw-alias-label-secondary,#70696b); }
.qa-badge-canceled { background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 7%, transparent); color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-badge-version { display:inline-flex; align-items:center; height:24px; padding:0 8px; border-radius:999px; font-size:12px; background:var(--dsw-alias-state-business-tertiary,#f6ded7); color:var(--dsw-alias-state-business-primary,#d97757); border:0; }
.qa-tag { display:inline-flex; align-items:center; gap:4px; height:24px; padding:0 8px; border-radius:999px; background:var(--dsw-alias-bg-layer-2,#f3f4f6); color:var(--dsw-alias-label-secondary,#70696b); font-size:12px; }
/* 进度 / 图表 */
.qa-progress { height:6px; border-radius:999px; background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 8%, transparent); }
.qa-progress-fill { background:var(--dsw-alias-state-business-primary,#d97757); }
.qa-sev-bar { height:6px; border-radius:999px; background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 8%, transparent); }
/* 筛选栏 / 工具条 */
.qa-filter-bar { padding:12px 16px; background:var(--dsw-alias-bg-layer-1,#fafafa); border-bottom:.5px solid var(--dsw-alias-border-l1,#e9e9e9); gap:8px; flex-wrap:wrap; }
.qa-toolbar { border-radius:var(--dsw-radius-lg,16px); border:.5px solid var(--dsw-alias-border-l2,#dedede); background:var(--dsw-alias-bg-layer-2,#fff); }
/* 抽屉：原生面板 28px 圆角 + 突出阴影，标题 16/500 */
.qa-drawer-mask { background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 28%, transparent); }
.qa-drawer { width:480px; background:var(--dsw-alias-bg-layer-2,#fff); border-left:.5px solid var(--dsw-alias-border-l2,#dedede); box-shadow:var(--dsw-elevation-prominent,0 24px 60px rgba(0,0,0,.18)); }
.qa-drawer-wide { width:680px; }
.qa-drawer-flow { width:600px; }
.qa-drawer-head { padding:20px 24px; border-bottom:.5px solid var(--dsw-alias-border-l2,#dedede); }
.qa-drawer-title { font-size:16px; font-weight:500; line-height:24px; }
.qa-drawer-body { padding:18px 24px 32px; }
.qa-drawer-section { border:.5px solid var(--dsw-alias-border-l2,#dedede); border-radius:var(--dsw-radius-md,12px); padding:14px 16px; }
.qa-drawer-section h4 { font-size:13px; font-weight:500; color:var(--dsw-alias-label-secondary,#70696b); }
/* 模态：原生 dialog 560 宽/28 圆角/突出阴影；遮罩模糊 */
.qa-modal-mask { position:fixed; inset:0; z-index:1300; background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 22%, transparent); backdrop-filter:blur(2px); display:flex; align-items:center; justify-content:center; padding:24px; }
.qa-modal { width:min(560px,100%); max-height:calc(100vh - 48px); overflow:auto; background:var(--dsw-alias-bg-layer-2,#fff); border-radius:var(--dsw-radius-panel,28px); box-shadow:var(--dsw-elevation-prominent,0 24px 60px rgba(0,0,0,.18)); padding:0 0 20px; display:flex; flex-direction:column; gap:0; }
.qa-modal-title { margin:0; padding:22px 24px 0; font-size:16px; font-weight:500; line-height:24px; color:var(--dsw-alias-label-primary,#161616); }
.qa-modal-desc { margin:8px 0 0; padding:0 24px; font-size:13px; color:var(--dsw-alias-label-secondary,#70696b); line-height:1.7; }
.qa-modal > :not(.qa-modal-title):not(.qa-modal-desc):not(.qa-modal-foot) { margin:16px 24px 0; }
.qa-modal-foot { display:flex; justify-content:flex-end; gap:8px; padding:20px 24px 0; }
/* Toast：原生位于顶部居中，16 圆角、14px、lv3 阴影 */
.qa-toast { position:fixed; top:40px; left:50%; transform:translateX(-50%); background:var(--dsw-alias-toast-bg,#353638); color:var(--dsw-alias-toast-label,#fff); padding:12px 16px; border-radius:var(--dsw-radius-lg,16px); font-size:14px; line-height:22px; box-shadow:var(--dsw-shadow-lv3,0 12px 32px rgba(0,0,0,.2)); z-index:2000; max-width:min(640px,calc(100vw - 48px)); }
.qa-toast-error { background:var(--dsw-alias-state-error-primary,#ec1313); }
.qa-toast-right { left:auto; right:24px; transform:none; top:24px; max-width:min(420px,calc(100vw - 48px)); }
/* 全局 APK 拖拽投放层（#147）：瞬态半透明遮罩 + 中央提示卡片，pointer-events:none 让 drop 落到根容器 */
.qa-apk-drop-mask { position:fixed; inset:0; z-index:1800; background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 28%, transparent); backdrop-filter:blur(3px); display:flex; align-items:center; justify-content:center; padding:24px; pointer-events:none; }
.qa-apk-drop-card { width:min(440px,100%); background:var(--dsw-alias-bg-layer-2,#fff); border:2px dashed var(--dsw-alias-brand-primary,#d96b43); border-radius:var(--dsw-radius-panel,24px); padding:28px 24px; text-align:center; box-shadow:var(--dsw-elevation-prominent,0 24px 60px rgba(0,0,0,.18)); display:flex; flex-direction:column; gap:8px; align-items:center; }
.qa-apk-drop-card.qa-apk-drop-reject { border-color:var(--dsw-alias-state-error-primary,#ec1313); }
.qa-apk-drop-title { font-size:15px; font-weight:600; color:var(--dsw-alias-label-primary,#161616); }
.qa-apk-drop-desc { font-size:13px; color:var(--dsw-alias-label-secondary,#70696b); line-height:1.6; }
/* 空态：图标 + 14/500 标题 + 13 说明 + CTA（对齐内置「自动化任务」空态） */
.qa-empty { display:flex; flex-direction:column; align-items:center; gap:8px; padding:48px 16px; text-align:center; color:var(--dsw-alias-label-tertiary,#91888b); font-size:13px; }
.qa-empty-icon { color:var(--dsw-alias-label-tertiary,#91888b); opacity:.9; line-height:0; }
.qa-empty-title { font-size:14px; font-weight:500; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-empty-desc { font-size:13px; color:var(--dsw-alias-label-tertiary,#91888b); line-height:1.7; max-width:460px; }
.qa-empty-action { margin-top:6px; }
.qa-empty-state { display:flex; flex-direction:column; align-items:center; gap:8px; padding:48px 16px; text-align:center; }
.qa-empty-title, .qa-empty-desc, .qa-empty-action { display:block; }
/* 覆盖审计/覆盖率这类「没有缺口」属于好消息，不用空态图标，避免新手误读成缺数据。 */
.qa-positive-state { display:flex; align-items:center; gap:8px; padding:14px 4px; }
.qa-loading { display:inline-flex; align-items:center; gap:8px; color:var(--dsw-alias-label-tertiary,#91888b); font-size:13px; }
.qa-spinner { width:14px; height:14px; border-radius:50%; border:2px solid var(--dsw-alias-border-l2,#dedede); border-top-color:var(--dsw-alias-state-business-primary,#d97757); animation:qa-spin .7s linear infinite; }
@keyframes qa-spin { to { transform:rotate(360deg); } }
.qa-placeholder { border:.5px solid var(--dsw-alias-border-l2,#dedede); border-radius:var(--dsw-radius-lg,16px); background:var(--dsw-alias-bg-layer-1,#fafafa); padding:48px 20px; color:var(--dsw-alias-label-tertiary,#91888b); font-size:13px; }
.qa-hint { color:var(--dsw-alias-label-secondary,#70696b); font-size:13px; line-height:1.65; }
.qa-error { border:.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 35%, transparent); background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 7%, transparent); color:var(--dsw-alias-state-error-primary,#ec1313); padding:8px 12px; border-radius:var(--dsw-radius-md,12px); font-size:13px; }
.qa-success { background:color-mix(in srgb, var(--dsw-alias-state-success-primary,#22c55e) 10%, transparent); color:color-mix(in srgb, var(--dsw-alias-state-success-primary,#22c55e) 70%, var(--dsw-alias-label-primary,#161616)); border:.5px solid color-mix(in srgb, var(--dsw-alias-state-success-primary,#22c55e) 32%, transparent); border-radius:var(--dsw-radius-md,12px); }
.qa-ai-answer { background:var(--dsw-alias-bg-layer-1,#fafafa); border:.5px solid var(--dsw-alias-border-l2,#dedede); border-radius:var(--dsw-radius-lg,16px); color:var(--dsw-alias-label-primary,#161616); }
.qa-followup-actions { display:flex; flex-wrap:wrap; gap:8px; padding:0 16px 6px; }
.qa-planned-links { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
.qa-quick-links { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
/* DSH 原生风格自定义下拉选择（替换原生 <select>） */
.qa-select-wrap { position:relative; display:inline-flex; min-width:132px; max-width:100%; }
.qa-field > .qa-select-wrap, .qa-form > label > .qa-select-wrap { width:100%; }
.qa-select-trigger {
  width:100%; height:34px; padding:0 10px 0 12px; border-radius:var(--dsw-radius-md,12px);
  border:.5px solid var(--dsw-alias-border-l4,#d0d0d0); background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-base,#fff));
  color:var(--dsw-alias-label-primary,#161616); font:inherit; font-size:13px; line-height:1;
  display:inline-flex; align-items:center; justify-content:space-between; gap:8px; cursor:pointer;
  text-align:left; transition:border-color .12s ease, background .12s ease; box-sizing:border-box;
}
.qa-select-trigger:hover:not(:disabled) { border-color:var(--dsw-alias-border-l3,#b5b5b5); background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.03)); }
.qa-select-trigger:focus-visible, .qa-select-trigger[aria-expanded="true"] { border-color:var(--dsw-alias-state-business-primary,#d97757); outline:none; }
.qa-select-trigger:disabled { opacity:.45; cursor:not-allowed; }
.qa-select-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; flex:1; }
.qa-select-chevron { flex:0 0 auto; color:var(--dsw-alias-label-secondary,#70696b); transition:transform .14s ease; }
.qa-select-trigger[aria-expanded="true"] .qa-select-chevron { transform:rotate(180deg); }
.qa-select-menu {
  position:absolute; top:calc(100% + 6px); left:0; min-width:100%; width:max-content; max-width:340px; max-height:280px;
  overflow-y:auto; z-index:1050; padding:6px; border-radius:var(--dsw-radius-lg,16px);
  background:var(--dsw-alias-bg-layer-2,#fff);
  box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px rgba(0,0,0,.16), 0 4px 16px rgba(0,0,0,.08), 0 0 24px rgba(0,0,0,.06));
  display:flex; flex-direction:column; gap:2px; box-sizing:border-box;
}
.qa-select-menu-up { top:auto; bottom:calc(100% + 6px); }
.qa-select-search { position:sticky; top:0; z-index:1; padding:2px 2px 6px; background:inherit; }
.qa-select-search-input { width:100%; height:32px; box-sizing:border-box; font-size:13px; }
.qa-select-empty { padding:10px 8px; font-size:12px; color:var(--dsw-alias-label-tertiary,#91888b); text-align:center; }
.qa-select-option {
  width:100%; border:0; border-radius:10px; padding:8px 10px; background:transparent;
  color:var(--dsw-alias-label-primary,#161616); font:inherit; font-size:13px; line-height:1.4;
  display:flex; align-items:center; justify-content:space-between; gap:10px; text-align:left; cursor:pointer;
  transition:background .1s ease;
}
.qa-select-option:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.06)); }
.qa-select-option-active { background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 10%, transparent); font-weight:500; }
.qa-select-option:disabled { opacity:.42; cursor:not-allowed; }
.qa-select-check { flex:0 0 auto; color:var(--dsw-alias-state-business-primary,#d97757); }
/* 实验性标签：对齐 DSH 内置「插件」页样式 */
.qa-exp-badge {
  display:inline-flex; align-items:center; height:18px; padding:0 6px; border-radius:999px;
  font-size:10.5px; font-weight:500; line-height:1; letter-spacing:.01em; flex:0 0 auto;
  background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#f59e0b) 14%, transparent);
  color:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#f59e0b) 78%, var(--dsw-alias-label-primary,#161616));
}
/* 左侧二级导航：父菜单加粗主色可折叠，子菜单缩进次色，层级清晰 */
.qa-subnav-group { display:flex; flex-direction:column; gap:2px; margin-bottom:10px; }
.qa-subnav-title {
  width:100%; border:0; background:transparent; padding:6px 8px; border-radius:8px;
  display:flex; align-items:center; justify-content:space-between; gap:6px; cursor:pointer;
  font:inherit; font-size:13.5px; font-weight:600; color:var(--dsw-alias-label-primary,#161616);
  text-align:left; transition:background .12s ease;
}
.qa-subnav-title:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.05)); }
.qa-subnav-title-chevron { flex:0 0 auto; color:var(--dsw-alias-label-secondary,#70696b); transition:transform .14s ease; }
.qa-subnav-title-collapsed .qa-subnav-title-chevron { transform:rotate(-90deg); }
.qa-subnav-item {
  display:flex; align-items:center; justify-content:space-between; gap:6px;
  padding:0 10px 0 22px; font-size:13px; font-weight:400; color:var(--dsw-alias-label-secondary,#70696b);
}
.qa-subnav-item-active { font-weight:500; color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav-item-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
/* 系统设置「TestPilot」父子树状列表 */
.qa-tree-wrap { width:100%; max-width:100%; min-width:0; box-sizing:border-box; overflow-x:hidden; }
.qa-tree-wrap .qa-input { width:100%; max-width:100%; box-sizing:border-box; }
.qa-tree-card { width:100%; box-sizing:border-box; border:.5px solid var(--dsw-alias-border-l2,#dedede); border-radius:14px; background:var(--dsw-alias-bg-layer-2,#fff); overflow:hidden; }
.qa-topnav { flex-wrap:nowrap !important; overflow-x:auto; scrollbar-width:none; max-width:100%; }
.qa-topnav::-webkit-scrollbar { display:none; }
.qa-workbench-top-inset { padding-left:var(--qa-traffic-inset) !important; }
.qa-workbench-top-left { container-type:inline-size; container-name:qa-top; }
@container qa-top (max-width: 820px) {
  .qa-topnav-item { padding:0 7px !important; font-size:12.5px !important; gap:4px; }
}
@container qa-top (max-width: 640px) {
  .qa-topnav-item:not(.qa-topnav-item-active) .qa-topnav-label { display:none; }
  .qa-topnav-item-active { background:var(--dsw-alias-bg-layer-2,#fff); border:.5px solid var(--dsw-alias-border-l2,#dedede); }
}
.qa-topnav-item { white-space:nowrap; flex:0 0 auto; padding:0 10px !important; font-size:13.5px !important; }
.qa-tree-parent { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:12px 14px; border-bottom:.5px solid var(--dsw-alias-border-l1,#e9e9e9); }
.qa-tree-parent:last-child { border-bottom:0; }
.qa-tree-parent-btn { display:flex; align-items:center; gap:8px; border:0; background:transparent; padding:0; cursor:pointer; color:var(--dsw-alias-label-primary,#161616); font:inherit; font-size:14px; font-weight:600; flex:1; text-align:left; min-width:0; }
.qa-tree-parent-meta { font-size:12px; font-weight:400; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-tree-children { background:var(--dsw-alias-bg-layer-1,#fafafa); padding:4px 14px 8px 34px; display:flex; flex-direction:column; gap:2px; border-bottom:.5px solid var(--dsw-alias-border-l1,#e9e9e9); }
.qa-tree-child { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:7px 0; font-size:13px; color:var(--dsw-alias-label-secondary,#70696b); }
/* 快速开始引导卡片：宽松舒展排版 + 同级主标题 */
.qa-qs-section { display:flex; flex-direction:column; gap:16px; margin-bottom:12px; }
.qa-qs-grid { display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:16px; }
@media (max-width: 1180px) { .qa-qs-grid { grid-template-columns:repeat(2, minmax(0, 1fr)); } }
.qa-qs-card {
  display:flex; flex-direction:column; gap:12px; padding:20px; border-radius:var(--dsw-radius-lg,16px);
  border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2,#dedede));
  background:var(--dsw-alias-bg-layer-2,#fff); text-align:left; cursor:pointer; transition:border-color .14s ease, background .14s ease;
  min-height:142px; box-sizing:border-box;
}
.qa-qs-card:hover { border-color:var(--dsw-alias-state-business-primary,#d97757); background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 3%, var(--dsw-alias-bg-layer-2,#fff)); }
.qa-qs-card-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.qa-qs-card-title { font-size:14.5px; font-weight:600; color:var(--dsw-alias-label-primary,#161616); }
.qa-qs-card-tag { font-size:11px; padding:2px 8px; border-radius:999px; background:var(--dsw-alias-state-business-tertiary,#f6ded7); color:var(--dsw-alias-state-business-primary,#d97757); font-weight:500; flex:0 0 auto; }
.qa-qs-card-desc { font-size:13px; line-height:1.65; color:var(--dsw-alias-label-secondary,#70696b); flex:1; }
.qa-qs-card-cta { font-size:13px; font-weight:500; color:var(--dsw-alias-state-business-primary,#d97757); margin-top:2px; }
.qa-major-heading { font-size:20px; font-weight:600; line-height:1.35; color:var(--dsw-alias-label-primary,#161616); margin:0; display:flex; align-items:center; gap:8px; }
.qa-section-heading { font-size:20px; font-weight:600; line-height:1.35; color:var(--dsw-alias-label-primary,#161616); margin:16px 0 4px; display:flex; align-items:center; gap:8px; }
.qa-btn-icon { display:inline-flex; align-items:center; justify-content:center; flex:0 0 auto; }
.qa-btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; }
/* 顶部栏左右分区 + 侧边栏收起按钮 + 全局工作区切换器 */
.qa-workbench-top-left { display:flex; align-items:center; gap:8px; min-width:0; flex:1; }
.qa-workbench-top-right { display:flex; align-items:center; gap:8px; flex:0 0 auto; }
.qa-subnav-toggle {
  width:30px; height:30px; padding:0; border-radius:8px; border:.5px solid transparent;
  background:transparent; color:var(--dsw-alias-label-secondary,#70696b);
  display:inline-flex; align-items:center; justify-content:center; cursor:pointer; flex:0 0 auto;
  transition:background .12s ease, color .12s ease, border-color .12s ease;
}
.qa-subnav-toggle:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.06)); color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav-toggle:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary,#d97757); outline-offset:1px; }
.qa-workbench-top { min-height:52px; align-items:center !important; -webkit-app-region:drag; }
.qa-workbench-top button, .qa-workbench-top a, .qa-workbench-top nav, .qa-workbench-top input, .qa-workbench-top select, .qa-workbench-top .qa-workspace-select { -webkit-app-region:no-drag; }
.qa-workbench-top-left { gap:10px; }
.qa-workbench-top-tight .qa-topnav-item:not(.qa-topnav-item-active) .qa-topnav-label { display:none; }
.qa-workbench-top-tight .qa-topnav-item:not(.qa-topnav-item-active) { padding:0 9px !important; }
.qa-workbench-top-tight .qa-topnav-item-active { background:var(--dsw-alias-bg-layer-2,#fff); border:.5px solid var(--dsw-alias-border-l2,#dedede); }
.qa-subnav-head { display:flex; align-items:center; justify-content:space-between; gap:6px; padding:0 4px 8px 8px; min-height:30px; margin-bottom:4px; border-bottom:.5px solid var(--dsw-alias-border-l1,#e9e9e9); }
.qa-subnav-head-title { font-size:12px; font-weight:600; color:var(--dsw-alias-label-secondary,#70696b); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.qa-workspace-select .qa-select-wrap { min-width:156px; max-width:220px; }
.qa-workspace-select .qa-select-trigger { height:32px; border-radius:10px; font-size:12.5px; }
.qa-help-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  color: var(--dsw-alias-label-secondary, #5c5c5c);
  text-decoration: none;
  flex: none;
}
.qa-help-link:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(6, 6, 6, 0.05));
  color: var(--dsw-alias-label-primary, #161616);
}
.qa-help-link:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--dsw-alias-state-business-primary, #d97757);
}
.qa-workbench-top-compact .qa-help-link {
  width: 44px;
  height: 44px;
  border-radius: 12px;
}
.qa-workspace-select .qa-select-menu { right:0; left:auto; }
.qa-workspace-select .qa-select-menu { max-width:280px; }
.qa-ws-row { position:relative; display:flex; align-items:center; }
.qa-ws-row .qa-select-option { flex:1; min-width:0; }
.qa-ws-remove { position:absolute; right:6px; width:22px; height:22px; border:0; border-radius:8px; background:transparent; color:var(--dsw-alias-label-tertiary,#91888b); display:none; align-items:center; justify-content:center; cursor:pointer; }
.qa-ws-row:hover .qa-ws-remove, .qa-ws-remove:focus-visible { display:inline-flex; }
.qa-ws-remove:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.08)); color:var(--dsw-alias-state-error-primary,#ec1313); }
.qa-ws-stale { cursor:default; opacity:.6; }
.qa-ws-stale-tag { flex:0 0 auto; margin-right:24px; font-size:11px; color:var(--dsw-alias-state-error-primary,#ec1313); }
.qa-ws-registry { padding:14px 16px; display:flex; flex-direction:column; gap:10px; }
.qa-ws-registry-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
.qa-ws-registry-title { font-size:14px; font-weight:500; color:var(--dsw-alias-label-primary,#161616); }
.qa-ws-registry-row { display:flex; align-items:center; gap:10px; padding:8px 4px; border-top:.5px solid var(--dsw-alias-border-l2,#dedede); }
.qa-ws-registry-row > .qa-ws-picker-text { flex:1; }
.qa-ws-registry-row-stale { opacity:.7; }
.qa-ws-divider { height:.5px; margin:4px 2px; background:var(--dsw-alias-border-l2,#dedede); }
.qa-ws-add { justify-content:flex-start; color:var(--dsw-alias-state-business-primary,#d97757); }
.qa-ws-picker { display:flex; flex-direction:column; gap:10px; }
.qa-ws-picker-list { max-height:300px; overflow-y:auto; display:flex; flex-direction:column; gap:2px; }
.qa-ws-picker-item { display:flex; align-items:center; gap:10px; padding:8px 10px; border-radius:10px; cursor:pointer; }
.qa-ws-picker-item:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.05)); }
.qa-ws-picker-item > input[type="checkbox"] { width:16px; height:16px; flex:0 0 auto; accent-color:var(--dsw-alias-state-business-primary,#d97757); }
.qa-ws-picker-text { display:flex; flex-direction:column; min-width:0; }
.qa-ws-picker-title { font-size:13px; color:var(--dsw-alias-label-primary,#161616); }
.qa-ws-picker-path { font-size:12px; color:var(--dsw-alias-label-tertiary,#91888b); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.qa-table .qa-select-wrap { max-width:220px; }
.qa-settings-rows { display:flex; flex-direction:column; }
/* 开关：原生 36x20、拇指 16、强调色开启 */
.qa-switch { position:relative; flex:0 0 auto; width:36px; height:20px; padding:2px; border:0; border-radius:999px; background:var(--dsw-alias-border-l3,#cfcfcf); cursor:pointer; transition:background .12s ease; }
.qa-switch:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary,#d97757); outline-offset:2px; }
.qa-switch-on { background:var(--dsw-alias-brand-primary,var(--dsw-alias-button-primary-fill,#d97757)); }
.qa-switch:disabled { opacity:.4; cursor:not-allowed; }
.qa-switch-thumb { position:absolute; top:2px; left:2px; width:16px; height:16px; border-radius:50%; background:var(--dsw-alias-label-primary-foreground,#fff); transition:left .12s ease; }
.qa-switch-on .qa-switch-thumb { left:18px; }
/* 分段控制 / 标签页：原生容器 30px + 2px 内边距、白底药丸 */
.qa-tabs, .qa-seg { display:inline-flex; gap:2px; align-items:center; padding:2px; border-radius:14px; background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 5%, var(--dsw-alias-bg-base,#fff)); width:max-content; }
.qa-tab, .qa-seg-item { height:30px; padding:0 12px; border:0; border-radius:var(--dsw-radius-md,12px); background:transparent; color:var(--dsw-alias-label-secondary,#70696b); font-size:14px; font-weight:500; line-height:1; cursor:pointer; }
.qa-tab:hover, .qa-seg-item:hover { color:var(--dsw-alias-label-primary,#161616); }
.qa-tab-active, .qa-seg-item-active { background:var(--dsw-alias-bg-base,#fff); color:var(--dsw-alias-state-business-primary,#d97757); box-shadow:0 0 0 1px color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 55%, transparent), 0 1px 2px rgba(0,0,0,.06); }
.qa-tab-active { font-weight:600; }
.qa-seg-item-active { font-weight:500; }
.qa-deps-tabs { border-bottom:.5px solid var(--dsw-alias-border-l1,#e9e9e9); background:transparent; gap:4px; padding:6px 12px; }
/* 表格内容细节 */
.qa-kpis-5 { grid-template-columns:repeat(5, minmax(0, 1fr)); }
@media (max-width: 1240px) { .qa-kpis-5 { grid-template-columns:repeat(3, minmax(0, 1fr)); } }
.qa-table td:last-child { white-space:nowrap; }
.qa-table td .qa-row { flex-wrap:nowrap; }
/* 卡片模式下行的操作按钮组允许换行，避免多按钮在 350px 内容区溢出 1–2px。 */
[data-qa-cards="1"] .qa-table td .qa-row { flex-wrap:wrap; }
.qa-table td.qa-mono { white-space:nowrap; }
.qa-ellipsis { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
.qa-table td.qa-col-name { min-width:180px; max-width:200px; }
.qa-api-meta { display:flex; align-items:center; gap:8px; margin-top:3px; flex-wrap:wrap; row-gap:2px; justify-content:flex-start; }
.qa-table td.qa-col-title { max-width:none; }
.qa-table td.qa-table-actions { white-space:nowrap; }
.qa-table th.qa-nowrap, .qa-table td.qa-nowrap { white-space:nowrap; width:1%; }
.qa-table td.qa-col-method { max-width:240px; }
.qa-table td.qa-col-method .qa-mono { display:inline-block; max-width:160px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; vertical-align:middle; }
.qa-content .qa-table th, .qa-content .qa-table td { padding:10px 12px; }
.qa-table-fixed { table-layout:fixed; width:100%; }
.qa-content .qa-table .qa-table-actions .qa-btn { padding:0 8px; }
.qa-content .qa-table .qa-table-actions { gap:4px; }
.qa-kpi-note { font-size:12px; color:var(--dsw-alias-label-tertiary,#91888b); line-height:1.6; }
/* 使用流程卡（测试概览） */
.qa-flow-steps { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; }
.qa-flow-step { display:flex; flex-direction:column; gap:6px; padding:16px 18px; border:.5px solid var(--dsw-alias-border-l2,#dedede); border-radius:var(--dsw-radius-lg,16px); background:var(--dsw-alias-bg-layer-2,#fff); }
.qa-flow-step-no { width:24px; height:24px; border-radius:999px; background:var(--dsw-alias-state-business-tertiary,#f6ded7); color:var(--dsw-alias-state-business-primary,#d97757); font-size:12px; font-weight:600; display:inline-flex; align-items:center; justify-content:center; }
.qa-flow-step-title { font-size:14px; font-weight:500; color:var(--dsw-alias-label-primary,#161616); }
.qa-flow-step-desc { font-size:13px; color:var(--dsw-alias-label-tertiary,#91888b); line-height:1.6; }
.qa-flow-step-value { font-size:22px; font-weight:500; color:var(--dsw-alias-label-primary,#161616); line-height:1.2; }
@media (max-width: 1100px) { .qa-flow-steps { grid-template-columns:repeat(2,minmax(0,1fr)); } }
/* 推迟页（视频有、外部依赖未就绪）：诚实说明原因与当前可用替代 */
.qa-planned { display:flex; flex-direction:column; gap:14px; padding:24px; }
.qa-planned-head { display:flex; align-items:center; gap:10px; }
.qa-planned-kicker { font-size:13px; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-planned-reason { margin:0; font-size:13px; line-height:1.8; color:var(--dsw-alias-label-secondary,#70696b); }
.qa-planned-now { border:.5px solid var(--dsw-alias-border-l2,#dedede); border-radius:var(--dsw-radius-md,12px); background:var(--dsw-alias-bg-layer-1,#fafafa); padding:14px 16px; }
.qa-planned-now strong { display:block; font-size:13px; font-weight:500; color:var(--dsw-alias-label-secondary,#70696b); margin-bottom:6px; }
.qa-planned-now ul { margin:0; padding-left:18px; display:flex; flex-direction:column; gap:4px; }
.qa-planned-now li { font-size:13px; line-height:1.7; color:var(--dsw-alias-label-primary,#161616); }

/* 面板头与工具栏：标题不换行，操作区允许换行（窄屏不挤压标题） */
.qa-panel-head { flex-wrap:wrap; row-gap:8px; }
.qa-panel-head h3 { white-space:nowrap; }
.qa-table-actions { flex-wrap:wrap; row-gap:6px; }
.qa-table td.qa-table-actions { flex-wrap:nowrap; row-gap:6px; }
/* 行操作按钮组：直接操作与「更多」菜单保持单行，菜单浮层向右对齐，避免把行高撑大。 */
.qa-row-actions { display:inline-flex; align-items:center; gap:6px; max-width:100%; }
.qa-row-actions-more { position:relative; display:inline-flex; }
.qa-row-actions-more-btn-open { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.06)); }
.qa-table tbody > tr > td.qa-row-actions-host-open { z-index:6 !important; }
.qa-row-actions-menu {
  position:absolute; top:calc(100% + 4px); right:0; z-index:30; min-width:172px;
  padding:4px; border-radius:10px; border:.5px solid var(--dsw-alias-border-l1,#e9e9e9);
  background:var(--dsw-alias-bg-overlay,#fff); box-shadow:0 8px 24px rgba(0,0,0,.12);
  display:flex; flex-direction:column; gap:2px;
}
.qa-row-actions-item {
  display:flex; align-items:center; width:100%; min-height:30px; padding:5px 9px;
  border:0; border-radius:8px; background:transparent; color:var(--dsw-alias-label-primary,#161616);
  font:inherit; font-size:12.5px; text-align:left; white-space:nowrap; cursor:pointer;
}
.qa-row-actions-menu-up { top:auto; bottom:calc(100% + 4px); }
.qa-row-actions-item:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.05)); }
.qa-row-actions-item:disabled { color:var(--dsw-alias-label-tertiary,#91888b); cursor:not-allowed; }
.qa-row-actions-item-danger { color:var(--dsw-alias-label-danger,#c62828); }

/* #50：面板头操作区占满剩余宽度，搜索框按可用宽度伸缩，主按钮固定在右侧，避免把按钮挤到第二行 */
.qa-panel-head > .qa-panel-head-actions { flex:1 1 auto; min-width:0; flex-wrap:nowrap; justify-content:flex-end; align-items:center; }
.qa-panel-head > .qa-panel-head-actions > .qa-search-wrap-grow,
.qa-panel-head > .qa-panel-head-actions > .qa-filter-search { flex:1 1 240px; min-width:140px; max-width:360px; }
.qa-panel-head > .qa-panel-head-actions > .qa-btn { flex:0 0 auto; }
/* #76：缺陷列表筛选条独立成行，面板头只保留标题与「导出/新建」，主操作不再被挤到第二行左侧 */
.qa-panel-filters { display:flex; align-items:center; flex-wrap:wrap; gap:8px; row-gap:8px; padding:12px 16px; border-bottom:.5px solid var(--dsw-alias-border-l1,#e9e9e9); }
/* 极窄内容区：面板头标题与操作分行、操作行内允许换行，不出现横向滚动 */
.qa-content[data-qa-w="xs"] .qa-panel-head > .qa-panel-head-actions { flex-wrap:wrap; }
/* #51：待澄清工具条内搜索框/状态下拉/主按钮保持同一水平基线，主按钮不悬在两行之间 */
.qa-toolbar-spread { flex-wrap:nowrap; }
.qa-toolbar-spread > .qa-toolbar-info { flex:1 1 auto; min-width:0; flex-wrap:nowrap; }
.qa-toolbar-spread > .qa-toolbar-info .qa-search-wrap-grow,
.qa-toolbar-spread > .qa-toolbar-info > .qa-input.qa-filter-search { flex:1 1 240px; max-width:360px; min-width:140px; }
.qa-toolbar-spread > .qa-toolbar-info > .qa-select-wrap,
.qa-toolbar-spread > .qa-toolbar-info > .qa-select { flex:0 0 auto; }
.qa-toolbar-spread > .qa-btn { flex:0 0 auto; }
/* 极窄内容区：搜索与下拉同一行，主按钮单独靠右一行，不出现横向滚动 */
.qa-content[data-qa-w="xs"] .qa-toolbar-spread { flex-wrap:wrap; }
.qa-content[data-qa-w="xs"] .qa-toolbar-spread > .qa-toolbar-info { flex:1 1 100%; flex-wrap:wrap; gap:8px; }
.qa-content[data-qa-w="xs"] .qa-toolbar-spread > .qa-toolbar-info .qa-search-wrap-grow,
.qa-content[data-qa-w="xs"] .qa-toolbar-spread > .qa-toolbar-info > .qa-input.qa-filter-search { flex:1 1 90px; min-width:90px; max-width:none; }
.qa-content[data-qa-w="xs"] .qa-toolbar-spread > .qa-btn { margin-left:auto; }
/* 遗留内联表单统一成 DS 控件：label 直挂的 input/select/textarea 自动套原生样式 */
.qa-form > label { display:flex; flex-direction:column; gap:6px; font-size:13px; font-weight:500; color:var(--dsw-alias-label-primary,#161616); }
.qa-form > label > input:not(.qa-input):not([type="checkbox"]):not([type="radio"]),
.qa-form > label > select:not(.qa-select),
.qa-form > label > textarea {
  width:100%; box-sizing:border-box; font:inherit; font-size:13px; font-weight:400;
  color:var(--dsw-alias-label-primary,#161616); background:var(--dsw-alias-bg-layer-1,#fff);
  border:.5px solid var(--dsw-alias-border-l4,#d0d0d0); border-radius:var(--dsw-radius-md,12px);
  padding:0 12px; height:34px; outline:none; transition:border-color .15s ease;
}
.qa-form > label > textarea { height:auto; min-height:140px; padding:9px 12px; line-height:1.65; resize:vertical; font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.qa-form > label > input:focus,
.qa-form > label > select:focus,
.qa-form > label > textarea:focus { border-color:var(--dsw-alias-state-business-primary,#d97757); }
.qa-form > label > input::placeholder,
.qa-form > label > textarea::placeholder { color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-form-actions > button:not(.qa-btn) { height:36px; padding:0 14px; border:0; border-radius:var(--dsw-radius-md,12px); background:var(--dsw-alias-button-primary-fill,#d97757); color:var(--dsw-alias-label-primary-foreground,#fff); font-size:14px; font-weight:500; cursor:pointer; }
.qa-form-actions > button:not(.qa-btn):disabled { opacity:.4; cursor:not-allowed; }
/* Field / Drawer 里未显式带 class 的控件也套原生样式，避免遗留裸控件 */
.qa-field > input:not(.qa-input):not([type="checkbox"]):not([type="radio"]),
.qa-field > select:not(.qa-select),
.qa-field > textarea,
.qa-drawer label > input:not(.qa-input):not([type="checkbox"]):not([type="radio"]),
.qa-drawer label > select:not(.qa-select),
.qa-drawer label > textarea {
  width:100%; box-sizing:border-box; font:inherit; font-size:13px; font-weight:400;
  color:var(--dsw-alias-label-primary,#161616); background:var(--dsw-alias-bg-layer-1,#fff);
  border:.5px solid var(--dsw-alias-border-l4,#d0d0d0); border-radius:var(--dsw-radius-md,12px);
  padding:0 12px; height:34px; outline:none; transition:border-color .15s ease;
}
.qa-field > textarea, .qa-drawer label > textarea { height:auto; min-height:120px; padding:9px 12px; line-height:1.65; resize:vertical; font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.qa-field > input:focus, .qa-field > select:focus, .qa-field > textarea:focus,
.qa-drawer label > input:focus, .qa-drawer label > select:focus, .qa-drawer label > textarea:focus { border-color:var(--dsw-alias-state-business-primary,#d97757); }
.qa-drawer label { display:block; margin:12px 0 6px; font-size:13px; font-weight:500; color:var(--dsw-alias-label-primary,#161616); }
.qa-drawer label > input[type="checkbox"], .qa-drawer label > input[type="radio"] { width:16px; height:16px; margin-right:6px; accent-color:var(--dsw-alias-state-business-primary,#d97757); }
/* 侧边对象列表（数据库表/视图、模块清单等） */
.qa-list-nav { display:flex; flex-direction:column; gap:2px; padding:8px; }
.qa-list-nav-item { display:flex; align-items:center; justify-content:space-between; gap:8px; width:100%; height:34px; padding:0 10px; border:0; border-radius:var(--dsw-radius-sm,8px); background:transparent; color:var(--dsw-alias-label-primary,#161616); font-size:13px; text-align:left; cursor:pointer; }
.qa-list-nav-item:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.06)); }
.qa-list-nav-item-active { background:var(--dsw-specific-sidebar-nav-item-active,#ebeef2); font-weight:500; }
.qa-list-nav-type { font-size:12px; color:var(--dsw-alias-label-tertiary,#91888b); }

/* 原生约定：输入类控件聚焦只把描边换成强调色，不额外画 focus ring */
.qa-input:focus, .qa-select:focus, .qa-field input:focus, .qa-field textarea:focus, .qa-field select:focus, .qa-form input:focus, .qa-form select:focus, .qa-form textarea:focus, .qa-drawer input:focus, .qa-drawer select:focus, .qa-drawer textarea:focus { box-shadow:none; outline:none; border-color:var(--dsw-alias-state-business-primary,#d97757); }
.qa-page-head { margin:0; }
.qa-page-head-text { flex:1 1 auto; min-width:0; }
.qa-page-actions { display:flex; align-items:center; gap:8px; flex-wrap:nowrap; flex:0 0 auto; }
.qa-page-actions .qa-seg { flex:0 0 auto; }
@media (max-width: 1100px) { .qa-page-head { flex-wrap:wrap; } .qa-page-actions { flex-wrap:wrap; } }
.qa-flow-step-actions { display:flex; flex-wrap:wrap; gap:6px; margin-top:auto; padding-top:4px; }
.qa-flow-step-actions .qa-btn { min-width:0; }
.qa-followup-panel-head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
/* v1.16：缺陷看板与追溯矩阵 */
.qa-kanban { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:12px; padding:14px 16px; }
@media (max-width:1180px) { .qa-kanban { grid-template-columns:repeat(2, minmax(0,1fr)); } }
.qa-kanban-col { display:flex; flex-direction:column; gap:8px; min-width:0; background:var(--dsw-alias-card-fill,#fafafa); border:0.5px solid var(--dsw-alias-border-l1,#e9e9e9); border-radius:14px; padding:10px; }
.qa-kanban-col-head { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:0 2px 6px; border-bottom:0.5px solid var(--dsw-alias-border-l1,#e9e9e9); }
.qa-kanban-col-title { display:flex; align-items:center; gap:6px; font-size:13px; font-weight:500; color:var(--dsw-alias-label-primary,#161616); }
.qa-kanban-count { min-width:20px; height:20px; padding:0 6px; border-radius:999px; background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.06)); color:var(--dsw-alias-label-secondary,#70696b); font-size:11px; display:inline-flex; align-items:center; justify-content:center; }
.qa-kanban-cards { display:flex; flex-direction:column; gap:8px; min-height:44px; }
.qa-kanban-card { display:flex; flex-direction:column; gap:6px; padding:10px 12px; border-radius:12px; cursor:pointer; border:0.5px solid var(--dsw-alias-border-l2,#e9e9e9); background:var(--dsw-alias-bg-base,#fff); transition:border-color .15s ease, box-shadow .15s ease; }
.qa-kanban-card:hover { border-color:var(--dsw-alias-border-l3,#cfcfcf); box-shadow:0 1px 2px rgba(0,0,0,.04); }
.qa-kanban-card-head { display:flex; align-items:center; justify-content:space-between; gap:6px; }
.qa-kanban-card-id { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11px; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-kanban-title { font-size:13px; line-height:18px; color:var(--dsw-alias-label-primary,#161616); cursor:pointer; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
.qa-kanban-title:hover { color:var(--dsw-alias-link,#bf6446); }
.qa-kanban-meta { display:flex; align-items:center; flex-wrap:wrap; gap:6px; font-size:11px; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-kanban-actions { display:flex; align-items:center; flex-wrap:wrap; gap:4px; }
.qa-kanban-empty { padding:14px 8px; text-align:center; font-size:12px; color:var(--dsw-alias-label-tertiary,#91888b); border:1px dashed var(--dsw-alias-border-l2,#e9e9e9); border-radius:10px; }
.qa-trace-summary { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }
@media (max-width:1180px) { .qa-trace-summary { grid-template-columns:repeat(2,minmax(0,1fr)); } }
.qa-trace-docs { max-width:220px; color:var(--dsw-alias-label-secondary,#70696b); font-size:12px; }
.qa-trace-bar { display:flex; align-items:center; gap:8px; min-width:150px; }
.qa-trace-bar-track { flex:1 1 auto; height:6px; border-radius:999px; background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.06)); overflow:hidden; }
.qa-trace-bar-fill { height:100%; border-radius:999px; background:var(--dsw-alias-state-business-primary,#d97757); }
.qa-trace-unattributed { background:var(--dsw-alias-card-fill,#fafafa); }
.qa-trace-table-wrap { overflow-x:auto; }
    .qa-content::-webkit-scrollbar { width:10px; height:10px; }
.qa-content::-webkit-scrollbar-thumb { background:var(--dsw-alias-scrollbar-bg-l1,#e5e5e5); border-radius:999px; border:3px solid transparent; background-clip:content-box; }
.qa-content::-webkit-scrollbar-track { background:transparent; }

/* ===== v1.17 导航图标、独立快速开始、响应式表格、Tooltip、抽屉/弹窗与数据库配置 ===== */
.qa-module, .qa-module-body, .qa-content, .qa-stack, .qa-panel { min-width:0; max-width:100%; box-sizing:border-box; }
.qa-module-body { overflow:hidden; }
.qa-content { overflow-y:auto; overflow-x:hidden; }
.qa-panel { overflow:visible; }
.qa-panel-head { border-top-left-radius:inherit; border-top-right-radius:inherit; }
.qa-table-scroll { width:100%; max-width:100%; overflow-x:auto; overflow-y:visible; -webkit-overflow-scrolling:touch; }
.qa-table-scroll::-webkit-scrollbar { height:8px; }
.qa-table-scroll::-webkit-scrollbar-thumb { background:var(--dsw-alias-scrollbar-bg-l1,#d8dce2); border-radius:999px; }
.qa-table-scroll > .qa-table { width:100%; min-width:760px; }
.qa-table-scroll > .qa-table.qa-table-fixed { table-layout:auto; min-width:820px; }
.qa-table-scroll > .qa-table.qa-table-fixed.qa-table-cols-fixed { table-layout:fixed; min-width:820px; }
.qa-drawer .qa-table-scroll > .qa-table { min-width:100%; }

/* #62 长列表：表体内部滚动 + 表头吸顶 + 操作列右侧吸附 + 分页 */
.qa-content .qa-table-scroll {
  max-height: calc(100vh - 240px);
  overflow-y: auto;
}
.qa-content .qa-table thead th {
  position: sticky;
  top: 0;
  z-index: 3;
  background: var(--dsw-alias-bg-layer-1, #fafafa);
}
.qa-content .qa-table [data-qa-actions="1"] {
  position: sticky;
  right: 0;
  z-index: 2;
  background: var(--dsw-alias-bg-layer-2, #fff);
  box-shadow: -8px 0 12px -12px rgba(0, 0, 0, 0.25);
}
.qa-content .qa-table thead th[data-qa-actions="1"] {
  z-index: 4;
  background: var(--dsw-alias-bg-layer-1, #fafafa);
}
.qa-content .qa-table tbody tr:hover td[data-qa-actions="1"] {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #161616) 3%, var(--dsw-alias-bg-layer-2, #fff));
}
.qa-content .qa-table-frame[data-qa-cards="1"] [data-qa-actions="1"] {
  position: static;
  box-shadow: none;
}
.qa-pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 4px 2px;
}
.qa-pager .qa-hint {
  margin: 0;
}

/* 顶部栏视觉平衡与图标 */
.qa-workbench-top { padding:10px 20px; gap:14px; background:var(--dsw-alias-bg-base,#fff); }
.qa-topnav { gap:4px; padding:3px; border-radius:12px; }
.qa-topnav-item { display:inline-flex; align-items:center; gap:6px; height:32px; padding:0 12px !important; border-radius:9px; font-size:13.5px !important; transition:background .12s ease, color .12s ease, box-shadow .12s ease; }
.qa-nav-ico { flex:0 0 auto; opacity:.78; }
.qa-topnav-item-active .qa-nav-ico, .qa-subnav-item-active .qa-nav-ico { opacity:1; }

/* 左侧边栏：紧凑父级间距 + 独立父级「快速开始」（无图标）+ 子菜单左侧图标 */
.qa-subnav { gap:4px !important; padding:12px 10px 16px !important; }
.qa-subnav-group { gap:1px !important; margin-bottom:6px !important; }
.qa-subnav-title { padding:5px 8px !important; }
.qa-subnav-parent-link {
  width:100%; border:0; background:transparent; padding:7px 10px; border-radius:9px; margin-bottom:4px;
  display:flex; align-items:center; justify-content:space-between; gap:8px; cursor:pointer;
  font:inherit; font-size:13.5px; font-weight:600; color:var(--dsw-alias-label-primary,#161616);
  text-align:left; transition:background .12s ease, color .12s ease;
}
.qa-subnav-parent-link:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.05)); }
.qa-subnav-parent-link-active { background:var(--dsw-specific-sidebar-nav-item-active,#ebeef2); color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav-item-main { display:inline-flex; align-items:center; gap:7px; min-width:0; overflow:hidden; }
.qa-subnav-item { padding:0 10px 0 18px; }
.qa-core-pill { display:inline-flex; align-items:center; height:18px; padding:0 7px; border-radius:999px; font-size:11px; font-weight:500; background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 12%, transparent); color:var(--dsw-alias-state-business-primary,#d97757); }

/* 搜索框图标容器 */
.qa-search-wrap { position:relative; display:inline-flex; align-items:center; min-width:0; }
.qa-search-wrap-grow { flex:1 1 220px; min-width:160px; }
.qa-search-ico { position:absolute; left:11px; color:var(--dsw-alias-label-tertiary,#91888b); pointer-events:none; z-index:1; }
.qa-search-input { padding-left:32px !important; width:100%; box-sizing:border-box; height:34px; border-radius:var(--dsw-radius-md,12px); border:.5px solid var(--dsw-alias-border-l4,#d9dde3); background:var(--dsw-alias-bg-layer-1,#fff); font-size:13px; color:var(--dsw-alias-label-primary,#161616); }

/* DSH 风格 Tooltip（简洁文案 + 无底色纯 i 图标，悬停展开详细说明） */
.qa-info-tip { position:relative; display:inline-flex; align-items:center; vertical-align:middle; margin-left:5px; outline:none; }
.qa-info-tip-btn {
  width:18px; height:18px; border-radius:999px; display:inline-flex; align-items:center; justify-content:center;
  background:transparent; color:var(--dsw-alias-label-tertiary,#8c8c8c); cursor:help; transition:color .12s ease;
}
.qa-info-tip:hover .qa-info-tip-btn, .qa-info-tip:focus-within .qa-info-tip-btn {
  background:transparent; color:var(--dsw-alias-label-primary,#161616);
}
.qa-info-tip-pop {
  position:fixed; left:0; top:0; z-index:1400; width:max-content; max-width:min(340px, calc(100vw - 24px));
  padding:10px 14px; border-radius:10px; background:#232325; color:#fff;
  font-size:12.5px; font-weight:400; line-height:1.6; white-space:normal; text-align:left;
  box-shadow:0 10px 28px rgba(0,0,0,.22); pointer-events:none; opacity:0; transform:translateY(-2px);
  transition:opacity .14s ease, transform .14s ease;
}
.qa-info-tip:hover .qa-info-tip-pop, .qa-info-tip:focus-within .qa-info-tip-pop { opacity:1; transform:translateY(0); }

/* 快速开始单大方框步骤引导（参考视频使用流程卡片） */
.qa-qs-box {
  border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2,#dedede));
  border-radius:16px; background:var(--dsw-alias-bg-layer-2,#fff); padding:20px 24px;
  display:flex; flex-direction:column; gap:18px; margin-bottom:16px;
}
.qa-qs-box-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
.qa-qs-box-head > div { flex:1 1 auto; min-width:0; }
.qa-qs-box-title { margin:0; font-size:15px; font-weight:600; color:var(--dsw-alias-label-primary,#161616); }
.qa-qs-box-sub { margin:4px 0 0; font-size:12.5px; color:var(--dsw-alias-label-tertiary,#8c8c8c); }
.qa-qs-box-toggle {
  flex:0 0 auto; white-space:nowrap;
  border:0; background:transparent; cursor:pointer; font:inherit; font-size:13px; font-weight:500;
  color:var(--dsw-alias-state-business-primary,#d97757); padding:2px 6px; border-radius:6px;
}
.qa-qs-box-toggle:hover { background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 8%, transparent); }
.qa-qs-steps-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:20px 28px; }
.qa-qs-steps-grid-3 { grid-template-columns:repeat(3, minmax(0, 1fr)); }
@media (max-width: 1020px) { .qa-qs-steps-grid, .qa-qs-steps-grid-3 { grid-template-columns:1fr; } }
.qa-qs-step-item {
  display:flex; align-items:flex-start; justify-content:space-between; gap:12px; min-width:0;
  padding:4px 0;
}
.qa-qs-step-main { display:flex; align-items:flex-start; gap:12px; min-width:0; flex:1; }
.qa-qs-step-badge {
  width:24px; height:24px; border-radius:999px; flex:0 0 auto; margin-top:1px;
  border:1px solid var(--dsw-alias-border-l3,#d5d9e0); background:var(--dsw-alias-bg-layer-1,#fafafa);
  color:var(--dsw-alias-label-secondary,#555); font-size:12px; font-weight:600;
  display:inline-flex; align-items:center; justify-content:center;
}
.qa-qs-step-item-first .qa-qs-step-badge {
  border-color:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 45%, transparent);
  background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 12%, transparent);
  color:var(--dsw-alias-state-business-primary,#d97757);
}
.qa-qs-step-body { display:flex; flex-direction:column; gap:6px; min-width:0; flex:1; }
.qa-qs-step-title { font-size:14px; font-weight:600; color:var(--dsw-alias-label-primary,#161616); line-height:1.4; }
.qa-qs-step-desc { font-size:12.5px; color:var(--dsw-alias-label-secondary,#70696b); line-height:1.55; }
.qa-qs-step-actions { display:flex; align-items:center; flex-wrap:wrap; gap:10px; margin-top:4px; }
.qa-qs-step-link {
  border:0; background:transparent; padding:0; cursor:pointer; font:inherit; font-size:13px; font-weight:500;
  color:var(--dsw-alias-state-business-primary,#d97757);
}
.qa-qs-step-link:hover { text-decoration:underline; }
.qa-qs-step-link:disabled { opacity:.45; cursor:not-allowed; }
.qa-qs-step-chevron { flex:0 0 auto; margin-top:6px; color:var(--dsw-alias-label-tertiary,#b2b7be); }
.qa-qs-step-status {
  display:inline-flex; align-items:center; gap:6px; align-self:flex-start;
  font-size:12px; color:var(--dsw-alias-label-tertiary,#8c8c8c); line-height:1.5;
  padding:1px 8px; border-radius:999px; border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);
  background:var(--dsw-alias-bg-layer-1,#fafafa);
}
.qa-qs-aux {
  display:flex; align-items:center; flex-wrap:wrap; gap:10px; margin:-6px 0 18px; padding:0 2px;
  font-size:12.5px; color:var(--dsw-alias-label-tertiary,#8c8c8c);
}
.qa-qs-aux-label { font-weight:600; color:var(--dsw-alias-label-secondary,#555); }
.qa-qs-aux-link {
  border:0; background:transparent; padding:0; cursor:pointer; font:inherit; font-size:12.5px;
  color:var(--dsw-alias-state-business-primary,#d97757);
}
.qa-qs-aux-link:hover { text-decoration:underline; }
.qa-qs-aux-hint { color:var(--dsw-alias-label-tertiary,#b2b7be); }

/* 报错分级：可跳转业务错误条 + 表单行内校验 */
.qa-alert-bar {
  display:flex; align-items:center; justify-content:space-between; gap:14px; flex-wrap:wrap;
  padding:12px 16px; border-radius:12px;
  border:1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary,#dc2626) 28%, transparent);
  background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#dc2626) 6%, var(--dsw-alias-bg-base,#fff));
  color:color-mix(in srgb, var(--dsw-alias-state-error-primary,#dc2626) 85%, #111);
  font-size:13px; line-height:1.55;
}
.qa-alert-main { display:flex; align-items:center; gap:9px; min-width:0; flex:1 1 240px; }
.qa-alert-ico { flex:0 0 auto; }
.qa-alert-text { word-break:break-word; }
.qa-alert-jump {
  flex:0 0 auto; height:30px; padding:0 12px; border-radius:8px; cursor:pointer; font:inherit; font-size:12.5px; font-weight:500;
  border:1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary,#dc2626) 34%, transparent);
  background:var(--dsw-alias-bg-base,#fff); color:var(--dsw-alias-state-error-primary,#b91c1c);
  transition:background .12s ease, border-color .12s ease;
}
.qa-alert-jump:hover { background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#dc2626) 9%, var(--dsw-alias-bg-base,#fff)); }
.qa-input-err { border-color:var(--dsw-alias-state-error-primary,#dc2626) !important; background:color-mix(in srgb, #dc2626 3%, var(--dsw-alias-bg-layer-1,#fff)) !important; }
.qa-field-err { font-size:12px; color:var(--dsw-alias-state-error-primary,#dc2626); margin-top:3px; line-height:1.4; }
.qa-field-warn { font-size:12px; color:#b45309; margin-top:3px; line-height:1.4; }
/* 断言与变量提取编辑器：接口详情与节点流步骤复用 */
.qa-rules-editor { display:flex; flex-direction:column; gap:8px; }
.qa-rules-head { display:flex; flex-direction:column; gap:3px; }
.qa-rules-subhead { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.qa-rule-list { display:flex; flex-direction:column; gap:8px; }
.qa-rule-item { border:.5px solid var(--dsw-alias-border-l1,#e9e9e9); border-radius:10px; padding:10px 12px; background:var(--dsw-alias-bg-layer-1,#fff); }
.qa-rule-grid { display:grid; grid-template-columns:140px minmax(130px,1.25fr) minmax(110px,1fr) minmax(110px,1fr) auto; gap:8px; align-items:end; }
.qa-rule-grid-extract { grid-template-columns:minmax(120px,160px) 140px minmax(180px,1fr) auto; }
.qa-rule-item .qa-field label { font-size:12px; }
@media (max-width: 900px) { .qa-rule-grid, .qa-rule-grid-extract { grid-template-columns:1fr 1fr; } }


/* 弹窗与抽屉交互规范：标准右侧全高滑入抽屉 + 头部关闭按钮 */
@keyframes qaDrawerIn { from { transform:translateX(28px); opacity:.65; } to { transform:translateX(0); opacity:1; } }
@keyframes qaModalIn { from { transform:scale(.97); opacity:.7; } to { transform:scale(1); opacity:1; } }
.qa-drawer-mask { position:fixed !important; top:0 !important; right:0 !important; bottom:0 !important; left:0 !important; height:100vh !important; width:100vw !important; align-items:stretch !important; backdrop-filter:blur(2px); }
.qa-drawer { height:100% !important; max-height:100vh !important; overflow:hidden !important; border-radius:0 !important; animation:qaDrawerIn .18s cubic-bezier(.16,1,.3,1); }
.qa-drawer-head { flex:0 0 auto; }
.qa-drawer-body { flex:1 1 auto; min-height:0; overflow-y:auto; padding:18px 24px 32px; }
.qa-modal { animation:qaModalIn .14s cubic-bezier(.16,1,.3,1); max-height:calc(100vh - 48px); display:flex; flex-direction:column; }
.qa-modal-wide { width:min(620px, calc(100vw - 48px)); }
.qa-modal-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:10px; }
.qa-modal-body { overflow:auto; min-height:0; }
.qa-dialog-close {
  width:32px; height:32px; border-radius:8px; border:0; background:transparent; cursor:pointer; flex:0 0 auto;
  display:inline-grid; place-items:center; color:var(--dsw-alias-label-secondary,#70696b);
  transition:background .12s ease, color .12s ease;
}
.qa-dialog-close:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.07)); color:var(--dsw-alias-label-primary,#161616); }
.qa-dialog-close:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary,#d97757); outline-offset:1px; }

/* 数据库配置（复刻视频 19:35 布局） */
.qa-db-kind-group { display:flex; gap:8px; flex-wrap:wrap; }
.qa-db-kind-btn {
  height:34px; padding:0 14px; border-radius:10px; font:inherit; font-size:13px; font-weight:500; cursor:pointer;
  border:1px solid var(--dsw-alias-border-l3,#d5d9e0); background:var(--dsw-alias-bg-base,#fff); color:var(--dsw-alias-label-secondary,#555);
  display:inline-flex; align-items:center; gap:6px; transition:border-color .12s ease, color .12s ease, background .12s ease;
}
.qa-db-kind-btn-active {
  border-color:var(--dsw-alias-state-business-primary,#d97757);
  background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 8%, var(--dsw-alias-bg-base,#fff));
  color:var(--dsw-alias-state-business-primary,#d97757);
}
.qa-db-form-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:12px; }
@media (max-width: 640px) { .qa-db-form-grid { grid-template-columns:1fr; } }
.qa-db-pass-wrap { position:relative; display:flex; align-items:center; }
.qa-db-pass-wrap input { width:100%; padding-right:52px; box-sizing:border-box; }
.qa-db-pass-toggle {
  position:absolute; right:8px; border:0; background:transparent; cursor:pointer; font-size:12px;
  color:var(--dsw-alias-state-business-primary,#d97757); padding:2px 6px; border-radius:6px;
}
.qa-db-explorer { display:grid; grid-template-columns:250px minmax(0, 1fr); gap:16px; align-items:start; }
@media (max-width: 960px) { .qa-db-explorer { grid-template-columns:1fr; } }
.qa-db-tree-card {
  border:.5px solid var(--dsw-alias-border-l2,#dedede); border-radius:14px; background:var(--dsw-alias-bg-layer-2,#fff);
  padding:12px; display:flex; flex-direction:column; gap:10px; max-height:640px; overflow:hidden;
}
.qa-db-tree-list { overflow:auto; display:flex; flex-direction:column; gap:2px; min-height:120px; }
.qa-db-tree-item {
  width:100%; border:0; background:transparent; padding:7px 10px; border-radius:8px; text-align:left; cursor:pointer;
  font:inherit; font-size:13px; color:var(--dsw-alias-label-secondary,#555);
  display:flex; align-items:center; gap:8px; transition:background .12s ease, color .12s ease;
}
.qa-db-tree-item:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.05)); color:var(--dsw-alias-label-primary,#161616); }
.qa-db-tree-item-active { background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 10%, transparent); color:var(--dsw-alias-state-business-primary,#d97757); font-weight:500; }
.qa-sql-editor-wrap {
  display:grid; grid-template-columns:40px minmax(0, 1fr); border:.5px solid var(--dsw-alias-border-l3,#d5d9e0);
  border-radius:12px; overflow:hidden; background:var(--dsw-alias-bg-layer-1,#fff);
}
.qa-sql-gutter {
  padding:10px 8px; text-align:right; font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);
  font-size:12px; line-height:1.65; color:var(--dsw-alias-label-tertiary,#9aa0a6); white-space:pre;
  background:var(--dsw-alias-card-fill,#fafafa); border-right:.5px solid var(--dsw-alias-border-l1,#eceef2); user-select:none;
}
.qa-sql-textarea {
  border:0 !important; border-radius:0 !important; min-height:170px; width:100%; box-sizing:border-box;
  padding:10px 12px; font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);
  font-size:13px; line-height:1.65; resize:vertical; background:transparent; color:inherit; outline:none;
}
.qa-method-pill {
  display:inline-flex; align-items:center; justify-content:center; padding:1px 6px; border-radius:5px;
  font-size:10.5px; font-weight:700; letter-spacing:.03em; font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);
  line-height:1.5; white-space:nowrap;
}
.qa-method-get { background:color-mix(in srgb, #16a34a 13%, transparent); color:color-mix(in srgb, #047857 86%, var(--dsw-alias-label-primary,#161616)); border:1px solid color-mix(in srgb, #16a34a 30%, transparent); }
.qa-method-post { background:color-mix(in srgb, #3b82f6 13%, transparent); color:color-mix(in srgb, #1d4ed8 86%, var(--dsw-alias-label-primary,#161616)); border:1px solid color-mix(in srgb, #3b82f6 30%, transparent); }
.qa-method-put, .qa-method-patch { background:color-mix(in srgb, #f59e0b 14%, transparent); color:color-mix(in srgb, #b45309 86%, var(--dsw-alias-label-primary,#161616)); border:1px solid color-mix(in srgb, #f59e0b 30%, transparent); }
.qa-method-delete { background:color-mix(in srgb, #ef4444 13%, transparent); color:color-mix(in srgb, #b91c1c 86%, var(--dsw-alias-label-primary,#161616)); border:1px solid color-mix(in srgb, #ef4444 30%, transparent); }
.qa-method-fix { background:color-mix(in srgb, #8b5cf6 13%, transparent); color:color-mix(in srgb, #6d28d9 86%, var(--dsw-alias-label-primary,#161616)); border:1px solid color-mix(in srgb, #8b5cf6 30%, transparent); }
.qa-method-wait { background:color-mix(in srgb, var(--dsw-alias-label-secondary,#6b7280) 11%, transparent); color:var(--dsw-alias-label-secondary,#4b5563); border:1px solid var(--dsw-alias-border-l2,#e5e7eb); }
.qa-flow-chain { display:flex; align-items:center; flex-wrap:wrap; gap:5px; margin-top:5px; }
.qa-flow-chip {
  display:inline-flex; align-items:center; gap:4px; padding:2px 7px; border-radius:6px;
  background:var(--dsw-alias-bg-layer-1,#f8f9fb); border:1px solid var(--dsw-alias-border-l1,#e5e7eb);
  font-size:11.5px; color:var(--dsw-alias-label-secondary,#4b5563); max-width:220px;
}
.qa-flow-chip-text { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.qa-flow-arrow { color:var(--dsw-alias-label-tertiary,#9ca3af); font-size:11px; }
.qa-flow-connector { display:flex; justify-content:center; align-items:center; height:18px; color:var(--dsw-alias-label-tertiary,#9ca3af); font-size:12px; user-select:none; }
.qa-fixture-card {
  border:1px dashed color-mix(in srgb, #8b5cf6 42%, var(--dsw-alias-border-l2,#e5e7eb)); background:color-mix(in srgb, #8b5cf6 6%, var(--dsw-alias-bg-layer-2,#fff)); border-radius:10px; padding:10px 12px;
  display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;
}
.qa-flow-line-clickable { cursor:pointer; border-radius:8px; padding:4px 6px; margin:-4px -6px; transition:background .12s ease; }
.qa-flow-line-clickable:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.04)); }
.qa-step-detail-tabs { display:flex; align-items:center; gap:6px; border-bottom:.5px solid var(--dsw-alias-border-l1,#e5e7eb); padding-bottom:8px; margin-bottom:10px; }
.qa-step-detail-tab {
  border:.5px solid transparent; background:transparent; color:var(--dsw-alias-label-secondary,#6b7280);
  padding:4px 10px; border-radius:7px; font:inherit; font-size:12px; font-weight:500; cursor:pointer;
}
.qa-step-detail-tab:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.05)); color:var(--dsw-alias-label-primary,#161616); }
.qa-step-detail-tab-active {
  background:var(--dsw-alias-bg-layer-2,#fff); border-color:var(--dsw-alias-border-l2,#d1d5db);
  color:var(--dsw-alias-label-primary,#161616); font-weight:600;
}
.qa-step-http-panel { display:flex; flex-direction:column; gap:8px; }
.qa-step-url-bar {
  display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:8px 10px; border-radius:8px;
  background:var(--dsw-alias-bg-layer-1,#f8f9fb); border:.5px solid var(--dsw-alias-border-l1,#e5e7eb); font-size:12.5px;
}
.qa-step-subhead { font-size:12px; font-weight:600; color:var(--dsw-alias-label-secondary,#4b5563); }
.qa-step-subhead-row { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:2px; }
.qa-step-kv-table th, .qa-step-kv-table td { padding:5px 8px !important; font-size:12px !important; }
.qa-step-pre { max-height:320px; overflow:auto; margin:0; font-size:12px; line-height:1.55; }

/* ===== 内容宽度断点：按 .qa-content 实测宽度分 xs(<640) / md(<900) / lg 三档 =====
   宿主侧边栏展开时，1024 视口的内容区只有约 515px；按视口写的 media 查询会漏判，
   因此页面内的多列布局统一由 ResizeObserver 写入的 data-qa-w 驱动（见 client.tsx WorkbenchPanel）。
   分档只作用在内容区内部：弹窗/抽屉仍是 fixed 覆盖层，不受影响。 */
/* 页面头部操作组：始终允许换行并限制在容器内，避免在窄内容区被右缘裁切 */
.qa-page-head { flex-wrap:wrap; row-gap:10px; }
.qa-page-head-text { flex:1 1 240px; }
.qa-page-actions { flex-wrap:wrap; max-width:100%; }
.qa-page-actions > .qa-select, .qa-page-actions > .qa-select-wrap { max-width:100%; }
.qa-toolbar-actions { flex-wrap:wrap; }
/* 页面级标签条：超出容器时自身横向滚动（不裁剪、不撑破父容器） */
.qa-tabs { max-width:100%; overflow-x:auto; overscroll-behavior-x:contain; scrollbar-width:none; }
.qa-tabs::-webkit-scrollbar { height:0; }
/* 抽屉内的页签：固定为不参与压缩的顶部区域，内容滚动时吸顶，避免被长内容压成 0 高 */
.qa-drawer-body > .qa-tabs { flex:0 0 auto; align-self:stretch; width:auto; max-width:none; position:sticky; top:-18px; z-index:5; padding-top:18px; padding-bottom:10px; background:var(--dsw-alias-bg-layer-2,#fff); }
.qa-deps-tabs { flex-wrap:nowrap; }

/* md：640–899px，两列/多列布局降档 */
.qa-content[data-qa-w="md"] .qa-deps-layout { grid-template-columns:230px minmax(0,1fr); }
.qa-content[data-qa-w="md"] .qa-deps-catalog { position:static; }
.qa-content[data-qa-w="md"] .qa-qs-steps-grid { grid-template-columns:repeat(2, minmax(0, 1fr)); gap:16px 18px; }
.qa-content[data-qa-w="md"] .qa-qs-steps-grid-3 { grid-template-columns:repeat(2, minmax(0, 1fr)); gap:16px 18px; }
.qa-content[data-qa-w="md"] .qa-kpis-5 { grid-template-columns:repeat(3, minmax(0, 1fr)); }
.qa-content[data-qa-w="md"] .qa-kanban { grid-template-columns:repeat(2, minmax(0, 1fr)); }
.qa-content[data-qa-w="md"] .qa-trace-summary { grid-template-columns:repeat(2, minmax(0, 1fr)); }
.qa-content[data-qa-w="md"] .qa-db-explorer { grid-template-columns:210px minmax(0, 1fr); }
.qa-content[data-qa-w="md"] .qa-chart-grid { grid-template-columns:1fr; }
.qa-content[data-qa-w="md"] .qa-step-grid { grid-template-columns:1fr; }

/* xs：<640px，单列堆叠 */
.qa-content[data-qa-w="xs"] .qa-page-actions { width:100%; justify-content:flex-start; }
.qa-content[data-qa-w="xs"] .qa-deps-layout { grid-template-columns:1fr; }
.qa-content[data-qa-w="xs"] .qa-deps-catalog { position:static; }
.qa-content[data-qa-w="xs"] .qa-deps-catalog-list { max-height:240px; }
.qa-content[data-qa-w="xs"] .qa-deps-flow-row { grid-template-columns:1fr; gap:6px; }
.qa-content[data-qa-w="xs"] .qa-deps-graph { height:420px; }
.qa-content[data-qa-w="xs"] .qa-qs-steps-grid,
.qa-content[data-qa-w="xs"] .qa-qs-steps-grid-3 { grid-template-columns:1fr; gap:14px; }
.qa-content[data-qa-w="xs"] .qa-kpis,
.qa-content[data-qa-w="xs"] .qa-kpis-5,
.qa-content[data-qa-w="xs"] .qa-grid:has(> .qa-card > .qa-num) { grid-template-columns:repeat(2, minmax(0, 1fr)) !important; gap:10px; }
.qa-content[data-qa-w="xs"] .qa-kpis > .qa-card,
.qa-content[data-qa-w="xs"] .qa-kpis-5 > .qa-card,
.qa-content[data-qa-w="xs"] .qa-grid:has(> .qa-card > .qa-num) > .qa-card { padding:10px 12px; min-width:0; overflow:hidden; }
.qa-content[data-qa-w="xs"] .qa-kpis .qa-num,
.qa-content[data-qa-w="xs"] .qa-kpis-5 .qa-num,
.qa-content[data-qa-w="xs"] .qa-grid:has(> .qa-card > .qa-num) .qa-num { font-size:18px; margin-top:4px; white-space:nowrap; }
.qa-content[data-qa-w="xs"] .qa-kpis .qa-hint,
.qa-content[data-qa-w="xs"] .qa-kpis-5 .qa-hint,
.qa-content[data-qa-w="xs"] .qa-grid:has(> .qa-card > .qa-num) .qa-hint { font-size:11px; line-height:1.35; }
.qa-content[data-qa-w="xs"] .qa-kanban { grid-template-columns:1fr; }
.qa-content[data-qa-w="xs"] .qa-trace-summary { grid-template-columns:1fr; }
.qa-content[data-qa-w="xs"] .qa-rule-grid,
.qa-content[data-qa-w="xs"] .qa-rule-grid-extract { grid-template-columns:1fr; }
.qa-content[data-qa-w="xs"] .qa-db-explorer { grid-template-columns:1fr; }
.qa-content[data-qa-w="xs"] .qa-db-form-grid { grid-template-columns:1fr; }
.qa-content[data-qa-w="xs"] .qa-chart-grid,
.qa-content[data-qa-w="xs"] .qa-step-grid,
.qa-content[data-qa-w="xs"] .qa-dash-grid { grid-template-columns:1fr; }
.qa-content[data-qa-w="xs"] .qa-kv { grid-template-columns:74px minmax(0, 1fr); }
.qa-content[data-qa-w="xs"] .qa-table-scroll > .qa-table { min-width:680px; }
.qa-content[data-qa-w="xs"] .qa-table-scroll > .qa-table.qa-table-fixed { min-width:720px; }

/* 子菜单自动图标栏：模块宽度不足时只保留图标，hover/无障碍标签给出全称，把横向空间让给内容区 */
.qa-subnav-rail { flex:0 0 auto; padding-top:10px; width:auto; min-width:52px; padding:10px 6px 14px !important; gap:6px !important; align-items:center; overflow:visible; }
.qa-subnav-rail .qa-subnav-rail-btn { display:inline-flex; align-items:center; justify-content:center; width:38px; height:32px; padding:0; border:0; border-radius:8px; background:transparent; color:var(--dsw-alias-label-secondary,#6b6b6b); cursor:pointer; }
.qa-subnav-rail .qa-subnav-rail-btn:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.06)); color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav-rail .qa-subnav-rail-btn:focus-visible,
.qa-subnav-rail .qa-subnav-rail-item:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary,#d97757); outline-offset:1px; }
.qa-subnav-rail-group { display:flex; flex-direction:column; align-items:center; gap:6px; width:100%; }
.qa-subnav-rail-item { display:inline-flex; align-items:center; justify-content:center; width:38px; height:38px; padding:0; border:0; border-radius:9px; background:transparent; color:var(--dsw-alias-label-secondary,#6b6b6b); cursor:pointer; }
.qa-subnav-rail-item:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.06)); color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav-rail-item.qa-subnav-item-active { background:var(--dsw-specific-sidebar-nav-item-active,#ebeef2); color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav-rail-item .qa-nav-ico { width:17px; height:17px; }

/* 宽表格：首列吸附；窄内容区自动折叠更新时间/创建时间/备注等低优先级列，可按表恢复 */
.qa-table-frame { position:relative; max-width:100%; }
.qa-table-scroll .qa-table thead th:first-child,
.qa-table-scroll .qa-table tbody td:first-child { position:sticky; left:0; z-index:1; box-shadow:inset -1px 0 0 var(--dsw-alias-border-l1,#e9e9e9); }
.qa-table-scroll .qa-table thead th:first-child { z-index:2; background:var(--dsw-alias-bg-layer-1,#fafafa); }
.qa-table-scroll .qa-table tbody td:first-child { background:var(--dsw-alias-bg-layer-2,#fff); }
.qa-table-scroll .qa-table tbody tr:hover td:first-child { background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 3%, var(--dsw-alias-bg-layer-2,#fff)); }
.qa-table-cols-toggle { display:none; align-items:center; gap:4px; margin-top:6px; padding:2px 8px; border-radius:6px; border:.5px solid var(--dsw-alias-border-l1,#e9e9e9); background:transparent; color:var(--dsw-alias-label-secondary,#70696b); font:inherit; font-size:12px; cursor:pointer; }
.qa-table-cols-toggle:hover { color:var(--dsw-alias-label-primary,#161616); background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.05)); }
.qa-table-cols-toggle-wrap { display:none; align-items:center; gap:4px; margin-top:6px; }
.qa-table-frame-foldable .qa-table-cols-toggle-wrap { display:inline-flex; }
.qa-table-cols-toggle-wrap .qa-table-cols-toggle { margin-top:0; }
.qa-table-frame-foldable .qa-table-cols-toggle { display:inline-flex; }
.qa-table-frame-foldable:not(.qa-table-cols-all) .qa-table [data-qa-optional] { display:none; }
/* 语义列（状态/优先级/结果等）按内容收缩成单行，避免被长文本列挤成竖排。 */
.qa-table th[data-qa-col-compact="1"], .qa-table td[data-qa-col-compact="1"] { width:1%; white-space:nowrap; }
/* 声明式列定义：显式 width 优先于紧凑列的 width:1%，保证编号/状态列宽度稳定。 */
.qa-table[data-qa-declared="1"] th[data-qa-col-compact="1"], .qa-table[data-qa-declared="1"] td[data-qa-col-compact="1"] { width:auto; }
.qa-table th[data-qa-col-align="center"], .qa-table td[data-qa-col-align="center"] { text-align:center; }
.qa-table th[data-qa-col-align="right"], .qa-table td[data-qa-col-align="right"] { text-align:right; font-variant-numeric:tabular-nums; }
/* 末列为「操作」时吸附右侧：横向滚动时操作按钮始终可见。 */
.qa-table-frame-actions .qa-table thead th:last-child,
.qa-table-frame-actions .qa-table tbody td:last-child { position:sticky; right:0; z-index:2; background:var(--dsw-alias-bg-layer-2,#fff); box-shadow:inset 1px 0 0 var(--dsw-alias-border-l1,#e9e9e9); }
.qa-table-frame-actions .qa-table thead th:last-child { z-index:3; background:var(--dsw-alias-bg-layer-1,#fafafa); }
.qa-table-frame-actions .qa-table tbody tr:hover td:last-child { background:color-mix(in srgb, var(--dsw-alias-label-primary,#161616) 3%, var(--dsw-alias-bg-layer-2,#fff)); }
/* 筛选条：宽内容区平铺；筛选条自身宽度 < 640px 时收为「筛选」按钮，展开后控件换行排列。 */
.qa-filter-bar-body { display:contents; }
.qa-filter-bar-toggle { display:none; align-items:center; gap:6px; height:30px; padding:0 10px; border-radius:8px; border:.5px solid var(--dsw-alias-border-l1,#e9e9e9); background:var(--dsw-alias-bg-layer-2,#fff); color:var(--dsw-alias-label-primary,#161616); font:inherit; font-size:12px; cursor:pointer; }
.qa-filter-bar-toggle:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.05)); }
.qa-filter-bar-caret { font-size:10px; color:var(--dsw-alias-label-secondary,#70696b); }
.qa-filter-bar-compact .qa-filter-bar-toggle { display:inline-flex; }
.qa-filter-bar-compact .qa-filter-bar-body { display:none; width:100%; flex-wrap:wrap; gap:8px; align-items:center; }
.qa-filter-bar-compact.qa-filter-bar-open .qa-filter-bar-body { display:flex; }
.qa-filter-bar-compact .qa-filter-bar-body .qa-select { flex:1 1 150px; max-width:none; }

/* 超窄内容区兜底：长路径/长标识不撑破容器，输入框允许收缩。 */
.qa-content .qa-hint { min-width:0; overflow-wrap:anywhere; }
.qa-content .qa-field { min-width:0; }
.qa-content .qa-input { min-width:0; }

/* 业务分析页两栏：左侧模块清单 260px，右侧内容自适应；窄内容区下改为单列。 */
.qa-analysis-layout { display:grid; grid-template-columns:260px minmax(0,1fr); gap:16px; align-items:start; }
.qa-content[data-qa-w="xs"] .qa-analysis-layout { grid-template-columns:1fr; }

/* 弹层宽度：以内容区实测宽度（--qa-content-w）为基准，并按内容档位收敛内部网格。
   窄内容区下弹层贴近内容区宽度，避免整块遮挡视线；宽内容区维持紧凑弹层，不抢占阅读上下文。 */
.qa-drawer { width:clamp(420px, var(--qa-content-w, 480px), 560px); }
.qa-drawer-wide { width:clamp(560px, var(--qa-content-w, 680px), 760px); }
.qa-drawer-flow { width:clamp(520px, var(--qa-content-w, 600px), 700px); }
.qa-modal-mask { padding:min(24px, 4vw); }
.qa-modal { width:min(560px, calc(100vw - 24px), var(--qa-content-w, 560px)); max-height:calc(100vh - 32px); }
.qa-content[data-qa-w="xs"] .qa-modal .qa-grid,
.qa-content[data-qa-w="xs"] .qa-drawer .qa-grid,
.qa-content[data-qa-w="xs"] .qa-modal .qa-db-form-grid,
.qa-content[data-qa-w="xs"] .qa-drawer .qa-db-form-grid,
.qa-content[data-qa-w="xs"] .qa-modal .qa-dash-grid,
.qa-content[data-qa-w="xs"] .qa-drawer .qa-dash-grid { grid-template-columns:1fr; }
@media (max-width: 720px) {
  .qa-drawer, .qa-drawer-wide, .qa-drawer-flow { width:100vw; }
  .qa-modal { width:100%; }
  .qa-drawer-body, .qa-drawer-head { padding-left:18px; padding-right:18px; }
  .qa-modal-mask { padding:12px; }
  .qa-modal { max-height:calc(100vh - 24px); }
  .qa-modal-title, .qa-modal-desc, .qa-modal-foot { padding-left:18px; padding-right:18px; }
  .qa-modal > :not(.qa-modal-title):not(.qa-modal-desc):not(.qa-modal-foot) { margin-left:18px; margin-right:18px; }
}

/* ===== xs 档宽表降级为卡片列表（#92） =====
   内容区 xs（<640px）且外框宽度 <640px 的宽表由 QaTableFrame 打上 data-qa-cards：
   表头隐藏，每行变为一张卡片，字段以「表头：值」纵向排列，操作按钮固定卡片底部并放大到
   44px 触控高度。这样主操作不依赖横向滚动即可触达，长文本也不会被挤成逐字换行。
   折叠列开关在卡片模式无意义：所有列都展示，由 CSS 覆盖折叠隐藏规则。 */
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] { max-width:none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] .qa-table-scroll { overflow:visible; padding:0; background:none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table {
  display:block; min-width:0 !important; width:100%; border:0; border-collapse:separate; border-spacing:0; background:none;
}
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table thead { display:none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody { display:flex; flex-direction:column; gap:10px; background:none; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr {
  display:flex; flex-wrap:wrap; align-items:flex-start; gap:6px 12px;
  padding:12px 14px; border:.5px solid var(--dsw-alias-border-l2,#dedede); border-radius:12px;
  background:var(--dsw-alias-bg-layer-2,#fff);
}
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr:hover { background:var(--dsw-alias-bg-layer-2,#fff); }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td {
  position:static !important; display:block; width:auto !important; max-width:100% !important; min-width:0;
  padding:0 !important; border:0 !important; box-shadow:none !important; background:transparent !important;
  white-space:normal !important; overflow:visible !important; overflow-wrap:anywhere; word-break:break-word;
  font-size:13px; line-height:1.5; color:var(--dsw-alias-label-primary,#161616);
}
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table [data-qa-optional] { display:block !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] .qa-table-cols-toggle { display:none !important; }
/* 勾选列与语义列（编号 / 状态 / 优先级等）按内容横排，其余字段各占一行。 */
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="check"] { order:-3; flex:0 0 auto; padding-top:1px !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="field"] { flex:1 1 100%; }
/* 语义列（状态 / 优先级 / 编号等）横排在同一行，减少卡片纵向高度。 */
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-col-compact="1"] { flex:0 1 auto; max-width:100% !important; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-col-compact="1"]::before { display:inline; margin:0 4px 0 0; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-label]::before {
  content:attr(data-qa-label) "："; margin-right:2px;
  font-size:11px; font-weight:500; color:var(--dsw-alias-label-tertiary,#91888b);
}
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="field"]::before { display:block; margin:0 0 2px; }
/* 操作列：卡片底部整行按钮，触控高度 ≥ 44px、间距 8px。 */
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] {
  flex:1 1 100%; display:flex !important; flex-wrap:wrap; align-items:center; gap:8px;
  margin-top:6px; padding-top:10px !important; border-top:.5px dashed var(--dsw-alias-border-l2,#dedede) !important;
}
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] .qa-row-actions { width:100%; flex-wrap:wrap; gap:8px; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] .qa-row-actions-menu { min-width:200px; }
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] .qa-btn,
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] button,
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] a[role="button"],
.qa-content[data-qa-w="xs"] .qa-table-frame[data-qa-cards] table.qa-table tbody > tr > td[data-qa-cell="actions"] a.qa-btn {
  min-height:44px; min-width:44px; flex:1 1 auto; justify-content:center; white-space:nowrap;
}
/* ===== 极窄内容区（模块宽度 < 706px）的模块 / 子页面选择器 =====
   该档位不渲染任何常驻子菜单（完整导航与图标栏都会挤占内容），由顶栏两个选择器替代：
   左侧「当前模块」+「当前子页面」按钮高 44px，保证触控目标；当前模块名与当前页面名始终可见。
   选择器使用居中模态框（只允许内部「关闭」按钮关闭，禁止遮罩点击），当前项高亮。 */
.qa-workbench-top-compact { align-items:center !important; gap:6px !important; padding:8px 10px !important; }
.qa-workbench-top-compact .qa-workbench-top-left { gap:4px; }
.qa-workbench-top-compact .qa-workbench-top-right { gap:4px; }
.qa-mobile-nav-sep { flex:0 0 auto; font-size:12px; color:var(--dsw-alias-label-tertiary,#91888b); user-select:none; }
.qa-mobile-nav-btn {
  min-width:0; height:40px; padding:0 8px;
  border-radius:10px; border:.5px solid var(--dsw-alias-border-l2,#dedede);
  background:var(--dsw-alias-bg-layer-2,#fff); color:var(--dsw-alias-label-primary,#161616);
  font:inherit; font-size:12.5px; line-height:1.2;
  display:inline-flex; align-items:center; justify-content:flex-start; gap:4px;
  cursor:pointer; box-sizing:border-box; transition:background .12s ease, border-color .12s ease;
}
.qa-mobile-module-picker {
  flex:0 1 auto; max-width:52%; font-weight:600;
  background:var(--dsw-alias-bg-layer-1,#f5f5f5);
}
.qa-mobile-page-picker { flex:1 1 0; min-width:72px; }
.qa-mobile-nav-btn:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.04)); border-color:var(--dsw-alias-border-l3,#b5b5b5); }
.qa-mobile-nav-btn:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary,#d97757); outline-offset:1px; }
.qa-mobile-nav-btn .qa-nav-ico { flex:0 0 auto; width:14px; height:14px; }
.qa-mobile-nav-btn-label { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:left; }
.qa-mobile-nav-caret { flex:0 0 auto; width:11px; height:11px; color:var(--dsw-alias-label-secondary,#70696b); }
/* 工作区切换器在极窄顶栏收为紧凑图标按钮（下拉菜单右对齐，从按钮左侧展开），当前名称进 tooltip/aria-label。 */
.qa-workspace-select .qa-select-trigger-icon { width:38px; height:40px !important; padding:0 !important; justify-content:center; border-radius:10px; }
.qa-workspace-select .qa-select-trigger-icon:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.05)); }
.qa-workbench-top-compact .qa-workspace-select .qa-select-wrap { min-width:38px; max-width:38px; }
/* 选择器弹层：纵向选项列表，每项 ≥44px，分组标题弱化 */
.qa-mobile-nav-list { display:flex; flex-direction:column; gap:2px; max-height:min(52vh, 420px); overflow-y:auto; }
.qa-mobile-nav-group { display:flex; flex-direction:column; gap:2px; }
.qa-mobile-nav-group + .qa-mobile-nav-group { margin-top:6px; }
.qa-mobile-nav-group-title { padding:8px 10px 4px; font-size:11px; font-weight:600; letter-spacing:.02em; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-mobile-nav-option {
  width:100%; min-height:44px; padding:6px 10px; border:0; border-radius:10px;
  background:transparent; color:var(--dsw-alias-label-primary,#161616); font:inherit; font-size:13.5px; line-height:1.35;
  display:flex; align-items:center; justify-content:space-between; gap:10px; text-align:left; cursor:pointer;
  transition:background .1s ease;
}
.qa-mobile-nav-option:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.06)); }
.qa-mobile-nav-option:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary,#d97757); outline-offset:-1px; }
.qa-mobile-nav-option-active { background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 10%, transparent); font-weight:600; }
.qa-mobile-nav-option-main { display:inline-flex; align-items:center; gap:8px; min-width:0; }
.qa-mobile-nav-option-main .qa-nav-ico { flex:0 0 auto; width:16px; height:16px; }
.qa-mobile-nav-option-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.qa-mobile-nav-option .qa-exp-badge { flex:0 0 auto; }
.qa-mobile-nav-check { flex:0 0 auto; color:var(--dsw-alias-state-business-primary,#d97757); }

/* #120 / #121：结果回流摘要卡（导入摘要与 AI 生成横幅共用同一套排版） */
.qa-summary { display:flex; flex-direction:column; gap:10px; padding:14px 16px; border:.5px solid var(--dsw-alias-border-l2,#dedede); border-radius:14px; background:var(--dsw-alias-bg-layer-2,#fff); }
.qa-summary-good { border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary,#16a34a) 30%, transparent); background:color-mix(in srgb, var(--dsw-alias-state-success-primary,#16a34a) 4%, var(--dsw-alias-bg-layer-2,#fff)); }
.qa-summary-warn { border-color:color-mix(in srgb, var(--dsw-alias-state-warning-primary,#d97706) 30%, transparent); background:color-mix(in srgb, var(--dsw-alias-state-warning-primary,#d97706) 4%, var(--dsw-alias-bg-layer-2,#fff)); }
.qa-summary-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
.qa-summary-heading { display:flex; flex-direction:column; gap:3px; min-width:0; }
.qa-summary-title { font-size:13px; font-weight:600; color:var(--dsw-alias-label-primary,#161616); }
.qa-summary-sub { font-size:12px; color:var(--dsw-alias-label-secondary,#70696b); overflow-wrap:anywhere; }
.qa-summary-metrics { display:flex; flex-wrap:wrap; gap:8px; }
.qa-summary-metric { flex:1 1 110px; min-width:96px; display:flex; flex-direction:column; gap:1px; padding:8px 10px; border-radius:10px; background:var(--dsw-alias-bg-layer-1,#fafafa); }
.qa-summary-metrics-compact .qa-summary-metric { flex:0 1 auto; min-width:64px; padding:5px 8px; }
.qa-summary-metric-value { font-size:18px; font-weight:600; line-height:1.15; color:var(--dsw-alias-label-primary,#161616); font-variant-numeric:tabular-nums; }
.qa-summary-metric-label { font-size:12px; color:var(--dsw-alias-label-secondary,#70696b); }
.qa-summary-metric-hint { font-size:11px; color:var(--dsw-alias-label-tertiary,#9a9a9a); }
.qa-summary-metric-good .qa-summary-metric-value { color:var(--dsw-alias-state-success-primary,#16a34a); }
.qa-summary-metric-warn .qa-summary-metric-value { color:var(--dsw-alias-state-warning-primary,#d97706); }
.qa-summary-metric-bad .qa-summary-metric-value { color:var(--dsw-alias-state-error-primary,#ec1313); }
.qa-summary-metric-muted .qa-summary-metric-value { color:var(--dsw-alias-label-secondary,#70696b); }
.qa-summary-notes { margin:0; padding-left:18px; display:flex; flex-direction:column; gap:3px; font-size:12px; color:var(--dsw-alias-label-secondary,#70696b); }
.qa-summary-actions { display:flex; flex-wrap:wrap; gap:8px; }
.qa-summary-row { display:flex; flex-direction:column; gap:6px; padding:10px 12px; border:.5px solid var(--dsw-alias-border-l1,#e9e9e9); border-radius:12px; background:var(--dsw-alias-bg-layer-1,#fafafa); }
.qa-summary-row-head { display:flex; flex-direction:column; gap:2px; min-width:0; }
.qa-summary-row-title { font-size:13px; font-weight:500; color:var(--dsw-alias-label-primary,#161616); overflow-wrap:anywhere; }
/* 列表工具栏里的「只看待确认」勾选项，与下拉/按钮同一行时保持垂直居中 */
.qa-check-inline { display:inline-flex; align-items:center; gap:6px; font-size:12px; color:var(--dsw-alias-label-secondary,#70696b); white-space:nowrap; cursor:pointer; }
.qa-check-inline input { margin:0; }

/* #94：极窄屏（≤360px）详情抽屉字段改为单列堆叠，标签在上、值在下，避免 5 字标签折行 */
@media (max-width: 360px) {
  .qa-defect-fields { grid-template-columns:minmax(0,1fr); gap:2px 0; }
  .qa-defect-fields dt { margin-top:8px; }
  .qa-defect-fields dt:first-child { margin-top:0; }
  .qa-defect-fields dd { margin:0 0 6px; }
}

/* ==========================================================================
   v2.0 Linear / Vercel / Raycast Precision Design System Layer
   ========================================================================== */

/* 1. 清晰排版层级：页面主标题 vs 区块标题 vs 侧边栏分组 */
.qa-major-heading, .qa-content-title { font-size:20px; font-weight:650; letter-spacing:-0.02em; line-height:1.3; }
.qa-section-heading { font-size:15px; font-weight:600; letter-spacing:-0.01em; line-height:1.35; margin:16px 0 4px; color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav-head-title { font-size:12.5px; font-weight:650; letter-spacing:0.01em; color:var(--dsw-alias-label-primary,#161616); }
.qa-subnav-title { font-size:11.5px; font-weight:600; letter-spacing:0.02em; color:var(--dsw-alias-label-tertiary,#8b8587); padding:5px 8px; }
.qa-subnav .qa-exp-badge {
  height:15px; padding:0 5px; font-size:9.5px; font-weight:500; opacity:.78;
  background:color-mix(in srgb, var(--dsw-alias-label-secondary,#70696b) 9%, transparent);
  color:var(--dsw-alias-label-secondary,#70696b);
  border:.5px solid color-mix(in srgb, var(--dsw-alias-border-l2,#dedede) 85%, transparent);
}

/* 2. 紧致圆角、微阴影与等宽数字 */
.qa-card, .qa-panel { border-radius:12px; transition:border-color .15s ease, box-shadow .15s ease; }
.qa-card { position:relative; overflow:hidden; }
.qa-card:hover { border-color:color-mix(in srgb, var(--dsw-alias-border-l3,#ccc) 90%, var(--dsw-alias-state-business-primary,#d97757)); }
.qa-num { font-variant-numeric:tabular-nums; letter-spacing:-0.02em; }
.qa-modal { border-radius:16px; box-shadow:0 20px 60px rgba(0,0,0,.18), 0 0 0 .5px var(--dsw-alias-border-l2,#dedede); }
.qa-qs-card { border-radius:12px; transition:border-color .15s ease, background .15s ease, transform .15s ease, box-shadow .15s ease; }
.qa-qs-card:hover { transform:translateY(-1px); box-shadow:0 6px 20px rgba(0,0,0,.05); }
.qa-table tbody tr { transition:background .1s ease; }
.qa-btn { transition:background .13s ease, border-color .13s ease, color .13s ease, box-shadow .13s ease; }
.qa-select-option-focused { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.07)); }
/* 修复 QaSelect 传入 className="qa-select" 时外层 wrapper 与内层 trigger 叠加双边框 */
.qa-select-wrap.qa-select { border:0 !important; padding:0 !important; height:auto !important; background:transparent !important; box-shadow:none !important; }

/* 3. 顶部栏：Cmd+K 命令面板入口 */
.qa-cmdk-trigger {
  display:inline-flex; align-items:center; gap:6px; height:32px; padding:0 10px;
  border-radius:9px; border:.5px solid var(--dsw-alias-border-l2,#dedede);
  background:var(--dsw-alias-bg-layer-2,#fff); color:var(--dsw-alias-label-secondary,#70696b);
  font:inherit; font-size:12px; cursor:pointer; white-space:nowrap; flex:0 0 auto;
  transition:border-color .14s ease, color .14s ease, background .14s ease;
}
.qa-cmdk-trigger:hover { border-color:var(--dsw-alias-border-l3,#c5c5c5); color:var(--dsw-alias-label-primary,#161616); background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.03)); }
.qa-kbd {
  display:inline-flex; align-items:center; justify-content:center; padding:1px 5px; border-radius:5px;
  font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size:10.5px; line-height:1.4;
  background:var(--dsw-alias-bg-layer-1,#f4f4f5); border:.5px solid var(--dsw-alias-border-l2,#dedede);
  color:var(--dsw-alias-label-secondary,#70696b);
}

/* 4. Raycast / Linear 风格全局命令面板 */
.qa-cmdk-mask { align-items:flex-start; padding-top:min(14vh, 110px); }
.qa-cmdk-dialog {
  width:min(580px, calc(100vw - 32px)); max-height:min(70vh, 520px);
  display:flex; flex-direction:column; overflow:hidden;
  border-radius:14px; border:.5px solid var(--dsw-alias-border-l2,#dedede);
  background:var(--dsw-alias-bg-layer-2,#fff);
  box-shadow:0 24px 64px rgba(0,0,0,.22), 0 0 0 .5px rgba(0,0,0,.04);
}
.qa-cmdk-head {
  display:flex; align-items:center; gap:10px; padding:12px 14px;
  border-bottom:.5px solid var(--dsw-alias-border-l1,#e9e9e9);
}
.qa-cmdk-search-ico { flex:0 0 auto; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-cmdk-input {
  flex:1 1 auto; min-width:0; border:0; outline:none; background:transparent;
  font:inherit; font-size:14px; color:var(--dsw-alias-label-primary,#161616);
}
.qa-cmdk-input::placeholder { color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-cmdk-body { flex:1 1 auto; overflow-y:auto; padding:8px; display:flex; flex-direction:column; gap:8px; }
.qa-cmdk-group { display:flex; flex-direction:column; gap:2px; }
.qa-cmdk-group-title { padding:4px 10px; font-size:11px; font-weight:600; color:var(--dsw-alias-label-tertiary,#91888b); letter-spacing:.02em; }
.qa-cmdk-item {
  width:100%; border:0; background:transparent; padding:8px 10px; border-radius:8px;
  display:flex; align-items:center; justify-content:space-between; gap:10px;
  cursor:pointer; text-align:left; font:inherit; color:var(--dsw-alias-label-primary,#161616);
  transition:background .1s ease;
}
.qa-cmdk-item-active { background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 10%, transparent); }
.qa-cmdk-item-main { display:flex; flex-direction:column; gap:1px; min-width:0; }
.qa-cmdk-item-label { font-size:13px; font-weight:500; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.qa-cmdk-item-sub { font-size:11.5px; color:var(--dsw-alias-label-secondary,#70696b); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.qa-cmdk-badge {
  flex:0 0 auto; font-size:10.5px; padding:2px 7px; border-radius:999px;
  background:var(--dsw-alias-bg-layer-1,#f4f4f5); color:var(--dsw-alias-label-secondary,#70696b);
}
.qa-cmdk-badge-ai {
  background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 14%, transparent);
  color:var(--dsw-alias-state-business-primary,#d97757); font-weight:500;
}
.qa-cmdk-empty { padding:28px 12px; text-align:center; font-size:13px; color:var(--dsw-alias-label-tertiary,#91888b); }
.qa-cmdk-foot {
  display:flex; align-items:center; gap:14px; padding:8px 14px;
  border-top:.5px solid var(--dsw-alias-border-l1,#e9e9e9);
  background:var(--dsw-alias-bg-layer-1,#fafafa);
  font-size:11px; color:var(--dsw-alias-label-tertiary,#91888b);
}

/* 5. Shimmer 骨架屏（替代加载时的空状态时钟图标） */
.qa-skeleton-wrap { padding:16px; display:flex; flex-direction:column; gap:10px; }
.qa-skeleton-bar {
  height:12px; border-radius:6px;
  background:linear-gradient(90deg, var(--dsw-alias-bg-layer-1,#f1f2f4) 25%, color-mix(in srgb, var(--dsw-alias-border-l1,#e5e7eb) 75%, var(--dsw-alias-bg-layer-1,#f1f2f4)) 50%, var(--dsw-alias-bg-layer-1,#f1f2f4) 75%);
  background-size:200% 100%; animation:qa-shimmer 1.4s ease infinite;
}
@keyframes qa-shimmer { 0% { background-position:200% 0; } 100% { background-position:-200% 0; } }
.qa-sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }

/* 6. 全局浮动 Toast */
.qa-toast-host {
  position:fixed; right:20px; bottom:20px; z-index:9999;
  display:flex; flex-direction:column; gap:8px; pointer-events:none; max-width:min(360px, calc(100vw - 32px));
}
.qa-toast-item {
  pointer-events:auto; display:flex; align-items:center; gap:8px; padding:10px 12px;
  border-radius:10px; border:.5px solid var(--dsw-alias-border-l2,#dedede);
  background:var(--dsw-alias-bg-layer-2,#fff); color:var(--dsw-alias-label-primary,#161616);
  box-shadow:0 8px 24px rgba(0,0,0,.12); font-size:12.5px; line-height:1.4;
}
.qa-toast-dot { width:7px; height:7px; border-radius:50%; flex:0 0 auto; background:var(--dsw-alias-state-business-primary,#d97757); }
.qa-toast-item-success .qa-toast-dot { background:var(--dsw-alias-state-success-primary,#16a34a); }
.qa-toast-item-error .qa-toast-dot { background:var(--dsw-alias-state-error-primary,#ef4444); }
.qa-toast-text { flex:1 1 auto; min-width:0; word-break:break-word; }
.qa-toast-close { border:0; background:transparent; color:var(--dsw-alias-label-tertiary,#91888b); cursor:pointer; font-size:15px; line-height:1; padding:0 2px; }
.qa-toast-close:hover { color:var(--dsw-alias-label-primary,#161616); }

/* 7. 接口左右分栏调试工作台 & 响应字段一键采纳 */
.qa-split-workbench {
  display:grid; grid-template-columns:minmax(0, 1fr) minmax(0, 1fr); gap:14px; align-items:start;
}
.qa-split-pane {
  min-width:0; display:flex; flex-direction:column; gap:10px;
}
.qa-split-pane-resp {
  position:sticky; top:0; min-width:0;
}
@media (max-width: 960px) {
  .qa-split-workbench { grid-template-columns:minmax(0, 1fr); }
  .qa-split-pane-resp { position:static; }
}
.qa-resp-picks {
  border:.5px solid var(--dsw-alias-border-l1,#e9e9e9); border-radius:10px;
  background:var(--dsw-alias-bg-layer-1,#fafafa); padding:8px 10px; display:flex; flex-direction:column; gap:6px;
}
.qa-resp-picks-head {
  display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; font-weight:500;
  color:var(--dsw-alias-label-secondary,#70696b);
}
.qa-resp-picks-list {
  display:flex; flex-direction:column; gap:4px; max-height:190px; overflow-y:auto;
}
.qa-resp-pick-row {
  display:flex; align-items:center; justify-content:space-between; gap:8px; padding:4px 6px; border-radius:6px;
  background:var(--dsw-alias-bg-layer-2,#fff); border:.5px solid var(--dsw-alias-border-l1,#ececec); font-size:11.5px;
}
.qa-resp-pick-meta { display:flex; align-items:center; gap:6px; min-width:0; flex:1 1 auto; overflow:hidden; }
.qa-resp-pick-path { font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-weight:500; color:var(--dsw-alias-label-primary,#161616); white-space:nowrap; }
.qa-resp-pick-val { color:var(--dsw-alias-label-tertiary,#91888b); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); }
.qa-resp-pick-actions { display:flex; align-items:center; gap:4px; flex:0 0 auto; }

/* 8. 数据库三栏一体 SQL 工作台 */
.qa-sql-workbench {
  display:grid; grid-template-columns:256px minmax(0, 1fr); gap:14px; align-items:start;
}
.qa-sql-sidebar {
  min-width:0; border:.5px solid var(--dsw-alias-border-l1,#e9e9e9); border-radius:12px;
  background:var(--dsw-alias-bg-layer-2,#fff); padding:10px; display:flex; flex-direction:column; gap:8px;
  max-height:calc(100vh - 210px); overflow-y:auto;
}
.qa-sql-sidebar-tabs { display:flex; gap:4px; padding:2px; border-radius:8px; background:var(--dsw-alias-bg-layer-1,#f4f4f5); }
.qa-sql-sidebar-tab {
  flex:1 1 0; border:0; background:transparent; padding:5px 8px; border-radius:6px; font:inherit; font-size:12px;
  color:var(--dsw-alias-label-secondary,#70696b); cursor:pointer; text-align:center;
}
.qa-sql-sidebar-tab.is-active {
  background:var(--dsw-alias-bg-layer-2,#fff); color:var(--dsw-alias-label-primary,#161616); font-weight:500;
  box-shadow:0 1px 2px rgba(0,0,0,.06);
}
.qa-sql-tree-list { display:flex; flex-direction:column; gap:3px; }
.qa-sql-tree-item {
  display:flex; align-items:center; justify-content:space-between; gap:6px; padding:5px 7px; border-radius:7px;
  font-size:12px; color:var(--dsw-alias-label-primary,#161616); cursor:pointer; border:0; background:transparent;
  width:100%; text-align:left; font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);
}
.qa-sql-tree-item:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.04)); }
.qa-sql-tree-item.is-open { background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#d97757) 8%, transparent); }
.qa-sql-tree-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; flex:1 1 auto; }
.qa-sql-tree-cols {
  margin:2px 0 4px 10px; padding-left:8px; border-left:1px solid var(--dsw-alias-border-l1,#e5e7eb);
  display:flex; flex-direction:column; gap:2px;
}
.qa-sql-tree-col {
  display:flex; align-items:center; justify-content:space-between; gap:6px; padding:3px 6px; border-radius:5px;
  border:0; background:transparent; cursor:pointer; font-size:11.5px; text-align:left; width:100%;
  color:var(--dsw-alias-label-secondary,#70696b); font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);
}
.qa-sql-tree-col:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(6,6,6,.04)); color:var(--dsw-alias-label-primary,#161616); }
.qa-sql-main { min-width:0; display:flex; flex-direction:column; gap:12px; }
@media (max-width: 1024px) {
  .qa-sql-workbench { grid-template-columns:minmax(0, 1fr); }
  .qa-sql-sidebar { max-height:260px; }
}

/* 9. Android 设备内嵌手机外框与预览卡片（#148） */
.qa-device-preview-card {
  display:flex; gap:14px; align-items:flex-start;
}
.qa-device-preview-info {
  flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:8px;
}
.qa-phone-bezel {
  display:flex; flex-direction:column; align-items:center;
  background:#18181b; border:1px solid rgba(255,255,255,.12);
  box-shadow:0 8px 22px rgba(0,0,0,.16), inset 0 1px 0 rgba(255,255,255,.08);
  box-sizing:border-box;
}
.qa-phone-bezel.is-compact {
  width:132px; flex:0 0 132px; border-radius:18px; padding:7px 5px 6px;
}
.qa-phone-bezel.is-workbench {
  width:100%; max-width:360px; margin:0 auto; border-radius:26px; padding:12px 8px 10px;
}
.qa-phone-notch {
  display:flex; align-items:center; justify-content:center; height:10px; margin-bottom:4px;
}
.qa-phone-bezel.is-workbench .qa-phone-notch {
  height:14px; margin-bottom:6px;
}
.qa-phone-speaker {
  width:34px; height:3px; border-radius:999px; background:rgba(255,255,255,.22);
}
.qa-phone-bezel.is-workbench .qa-phone-speaker {
  width:48px; height:4px;
}
.qa-phone-screen {
  width:100%; background:#09090b; border-radius:12px; overflow:hidden;
  display:flex; align-items:center; justify-content:center;
}
.qa-phone-bezel.is-workbench .qa-phone-screen {
  border-radius:18px;
}
.qa-phone-img {
  width:100%; height:auto; display:block; object-fit:contain; user-select:none;
}
.qa-phone-bezel.is-compact .qa-phone-img {
  max-height:248px;
}
.qa-phone-bezel.is-workbench .qa-phone-img {
  max-height:640px;
}
.qa-phone-img.is-interactive {
  cursor:crosshair; touch-action:none;
}
.qa-phone-placeholder {
  width:100%; aspect-ratio:9 / 19; display:flex; align-items:center; justify-content:center;
  padding:10px; text-align:center; font-size:11px; line-height:1.4;
  color:rgba(255,255,255,.65); box-sizing:border-box;
}
.qa-phone-chin {
  display:flex; align-items:center; justify-content:center; height:8px; margin-top:4px;
}
.qa-phone-bezel.is-workbench .qa-phone-chin {
  height:12px; margin-top:6px;
}
.qa-phone-homebar {
  width:38px; height:3px; border-radius:999px; background:rgba(255,255,255,.24);
}
.qa-phone-bezel.is-workbench .qa-phone-homebar {
  width:72px; height:4px;
}
@media (max-width: 640px) {
  .qa-device-preview-card { flex-direction:column; align-items:stretch; }
  .qa-phone-bezel.is-compact { align-self:center; }
}
.qa-error-card {
  max-width: 560px; margin: 24px auto; padding: 20px;
  border: 1px solid #fecaca; border-radius: 10px; background: #fffafa;
  color: #1f2937; box-sizing: border-box;
}
.qa-error-card-app { margin: 40px auto; }
.qa-error-card-head {
  display: flex; align-items: center; justify-content: space-between;
  gap: 8px; flex-wrap: wrap; margin-bottom: 10px;
}
.qa-error-card-badge {
  display: inline-flex; align-items: center; padding: 2px 8px;
  border-radius: 999px; background: #fee2e2; color: #991b1b;
  font-size: 12px; font-weight: 600;
}
.qa-error-card-code {
  font-size: 12px; color: #6b7280; background: #f3f4f6;
  padding: 2px 8px; border-radius: 6px; word-break: break-all;
}
.qa-error-card-title { margin: 0 0 6px; font-size: 16px; font-weight: 600; color: #111827; }
.qa-error-card-desc { margin: 0 0 16px; font-size: 13px; line-height: 1.5; color: #4b5563; }
.qa-error-card-actions { display: flex; flex-wrap: wrap; gap: 8px; }
`

