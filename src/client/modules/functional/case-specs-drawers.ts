/**
 * 用例规范页面的抽屉与弹窗集合：差异明细、AI 回复导入、草案编辑、批量重算与历史版本详情。
 * 从 case-specs.ts 拆出，降低单文件体积与维护冲突面。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { renderMarkdown } from '../../ui/markdown.js'
import { formatDate } from '../../../shared/utils.js'
import type {
  CaseSpecFieldValue,
  CaseSpecItem,
  CaseSpecSuggestionItem,
  EditableDraft,
  FieldKey,
  RegenImpact,
} from './case-specs.js'

export interface CaseSpecsOverlaysProps {
  CASE_SPEC_FIELD_KEYS: readonly FieldKey[]
  applySuggestions: (ids: string[], action: 'accept' | 'ignore') => Promise<void>
  confidenceText: (value: number | null) => string
  confirmSpecItem: (target: CaseSpecItem) => Promise<void>
  confirmedItems: CaseSpecItem[]
  draft: EditableDraft | null
  error: string | null
  fieldLabel: (key: string) => string
  history: CaseSpecItem | null
  importAiReply: () => void
  importError: string | null
  importOpen: boolean
  importText: string
  inspectSuggestion: CaseSpecSuggestionItem | null
  lowConfidence: (value: number | null) => boolean
  modulesLoad: { data: { items?: Array<{ id: string; name: string }> } | null }
  openManualDraft: (base?: CaseSpecItem | null, editExisting?: boolean) => void
  previewRegen: () => Promise<void>
  regenBusy: boolean
  regenCaseText: string
  regenError: string | null
  regenIds: string[]
  regenImpact: RegenImpact | null
  regenKind: 'module' | 'testpoint' | 'case'
  regenOpen: boolean
  regenTarget: string
  renderEvidence: (fieldKey: string) => JSX.Element | null
  runRegen: () => Promise<void>
  saveDraft: (andConfirm: boolean) => Promise<void>
  saving: boolean
  setDraft: (v: EditableDraft | null) => void
  setHistory: (v: CaseSpecItem | null) => void
  setImportError: (v: string | null) => void
  setImportOpen: (v: boolean) => void
  setImportText: (v: string) => void
  setInspectSuggestion: (v: CaseSpecSuggestionItem | null) => void
  setRegenCaseText: (v: string) => void
  setRegenError: (v: string | null) => void
  setRegenIds: (v: string[]) => void
  setRegenImpact: (v: RegenImpact | null) => void
  setRegenKind: (v: 'module' | 'testpoint' | 'case') => void
  setRegenOpen: (v: boolean) => void
  setRegenTarget: (v: string) => void
  testPointsLoad: { data: { items?: Array<{ id: string; title: string }> } | null }
  updateField: (key: string, patch: Partial<CaseSpecFieldValue>) => void
}

export function createCaseSpecsOverlays(kit: ClientKit) {
  const { React, h, Button, Drawer, DrawerSection, ErrorBanner, Field, Modal, Select } = kit

  function renderCaseSpecsOverlays(p: CaseSpecsOverlaysProps): JSX.Element {
    const {
      CASE_SPEC_FIELD_KEYS,
      applySuggestions,
      confidenceText,
      confirmSpecItem,
      confirmedItems,
      draft,
      error,
      fieldLabel,
      history,
      importAiReply,
      importError,
      importOpen,
      importText,
      inspectSuggestion,
      lowConfidence,
      modulesLoad,
      openManualDraft,
      previewRegen,
      regenBusy,
      regenCaseText,
      regenError,
      regenIds,
      regenImpact,
      regenKind,
      regenOpen,
      regenTarget,
      renderEvidence,
      runRegen,
      saveDraft,
      saving,
      setDraft,
      setHistory,
      setImportError,
      setImportOpen,
      setImportText,
      setInspectSuggestion,
      setRegenCaseText,
      setRegenError,
      setRegenIds,
      setRegenImpact,
      setRegenKind,
      setRegenOpen,
      setRegenTarget,
      testPointsLoad,
      updateField,
    } = p
    return h(
      React.Fragment,
      null,
      inspectSuggestion
        ? h(
            Drawer,
            {
              title: `规范差异明细 · ${inspectSuggestion.id}`,
              subtitle: `用例 ${inspectSuggestion.caseId} → 目标规范 ${inspectSuggestion.specId}（v${inspectSuggestion.specVersion}）`,
              wide: true,
              backdropDismiss: true,
              onClose: () => setInspectSuggestion(null),
              footer:
                inspectSuggestion.status === 'pending'
                  ? h(
                      'div',
                      { className: 'tp-drawer-foot-split' },
                      h(Button, { onClick: () => void applySuggestions([inspectSuggestion.id], 'ignore') }, '忽略'),
                      h(
                        Button,
                        { variant: 'primary', onClick: () => void applySuggestions([inspectSuggestion.id], 'accept') },
                        '接受建议',
                      ),
                    )
                  : h(
                      'div',
                      { className: 'tp-row tp-flex-end tp-w-full' },
                      h(Button, { onClick: () => setInspectSuggestion(null) }, '关闭'),
                    ),
            },
            inspectSuggestion.failureReason
              ? h(
                  'div',
                  { className: 'tp-callout tp-callout-danger' },
                  h('span', null, inspectSuggestion.failureReason),
                )
              : null,
            h(
              DrawerSection,
              { title: `字段级差异（${inspectSuggestion.changes.length} 项）` },
              inspectSuggestion.changes.length === 0
                ? h('div', { className: 'tp-hint' }, '无差异字段')
                : inspectSuggestion.changes.map((chg, idx) =>
                    h(
                      'div',
                      { key: idx, className: 'tp-drawer-section tp-p-3' },
                      h('strong', null, `${chg.label || fieldLabel(chg.field)}（${chg.field}）`),
                      renderMarkdown(h, String(chg.reason ?? '')),
                    ),
                  ),
            ),
          )
        : null,

      importOpen
        ? h(
            Modal,
            {
              title: '导入 AI 回复 JSON',
              description: '粘贴测试模式按 case-spec 技能输出的 JSON 回复，校验后生成可编辑草案。',
              onClose: () => {
                setImportOpen(false)
                setImportError(null)
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end tp-gap-2' },
                h(
                  Button,
                  {
                    onClick: () => {
                      setImportOpen(false)
                      setImportError(null)
                    },
                  },
                  '取消',
                ),
                h(Button, { variant: 'primary', onClick: importAiReply }, '解析为草案'),
              ),
            },
            h(ErrorBanner, { error: importError }),
            h(
              Field,
              { label: 'AI 回复内容' },
              h('textarea', {
                className: 'tp-input',
                rows: 12,
                value: importText,
                placeholder: '粘贴包含 fields / evidence 的 JSON 对象…',
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setImportText(event.target.value),
              }),
            ),
          )
        : null,

      draft
        ? h(
            Drawer,
            {
              title: draft.editId ? `编辑用例规范草稿 · ${draft.editId}` : '编辑用例规范草案',
              subtitle: `来源：${draft.model || '人工编辑'}；可勾选每个字段是否为必填项。`,
              wide: true,
              onClose: () => setDraft(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(Button, { onClick: () => setDraft(null), disabled: saving }, '取消'),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(
                    Button,
                    { onClick: () => void saveDraft(false), disabled: saving },
                    saving ? '保存中…' : '存为草稿',
                  ),
                  h(
                    Button,
                    { variant: 'primary', onClick: () => void saveDraft(true), disabled: saving },
                    saving ? '保存中…' : '保存并确认生效',
                  ),
                ),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              DrawerSection,
              { title: '规范标题与说明' },
              h(
                Field,
                { label: '规范标题' },
                h('input', {
                  className: 'tp-input',
                  value: draft.title,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                    setDraft({ ...draft, title: event.target.value }),
                }),
              ),
              h(
                Field,
                { label: '补充说明' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 3,
                  value: draft.notes,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) =>
                    setDraft({ ...draft, notes: event.target.value }),
                }),
              ),
              h(
                'p',
                { className: 'tp-hint tp-mb-0' },
                `解析置信度：${confidenceText(draft.confidence)}${lowConfidence(draft.confidence) ? '（建议补充样例或人工校对规则）' : ''}`,
              ),
            ),
            h(
              DrawerSection,
              { title: '字段规则与必填约束' },
              CASE_SPEC_FIELD_KEYS.map((key) =>
                h(
                  'div',
                  { key, style: { padding: '10px 0', borderBottom: '0.5px solid var(--tp-border-1)' } },
                  h(
                    'div',
                    { className: 'tp-row tp-flex-between tp-mb-1' },
                    h('strong', null, `${fieldLabel(key)}（${key}）`),
                    h(
                      'label',
                      { className: 'tp-check-inline' },
                      h('input', {
                        type: 'checkbox',
                        checked: Boolean(draft.fields[key]?.required),
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                          updateField(key, { required: e.target.checked }),
                      }),
                      h('span', null, '必填'),
                    ),
                  ),
                  h(
                    Field,
                    { label: '规则' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 2,
                      value: draft.fields[key]?.rule ?? '',
                      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) =>
                        updateField(key, { rule: event.target.value }),
                    }),
                  ),
                  h(
                    Field,
                    { label: '样例摘录' },
                    h('input', {
                      className: 'tp-input',
                      value: draft.fields[key]?.sample ?? '',
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                        updateField(key, { sample: event.target.value }),
                    }),
                  ),
                  renderEvidence(key),
                ),
              ),
            ),
            draft.evidence.length > 0
              ? h(
                  DrawerSection,
                  { title: '解析证据' },
                  draft.evidence.map((row, index) =>
                    h(
                      'p',
                      { key: index, className: 'tp-hint', style: { margin: '2px 0' } },
                      `${row.field ? `${fieldLabel(row.field)} · ` : ''}${row.file}：${row.excerpt}`,
                    ),
                  ),
                )
              : null,
          )
        : null,

      regenOpen
        ? h(
            Modal,
            {
              title: '批量重新生成规范差异建议',
              description: '先预览影响再生成差异建议；仅处理草稿用例，不覆盖已确认用例。',
              onClose: () => {
                if (!regenBusy) {
                  setRegenOpen(false)
                  setRegenImpact(null)
                  setRegenError(null)
                }
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end tp-gap-2' },
                h(
                  Button,
                  {
                    onClick: () => {
                      setRegenOpen(false)
                      setRegenImpact(null)
                      setRegenError(null)
                    },
                    disabled: regenBusy,
                  },
                  '取消',
                ),
                h(
                  Button,
                  { onClick: () => void previewRegen(), disabled: regenBusy },
                  regenBusy ? '处理中…' : '预览影响',
                ),
                h(
                  Button,
                  { variant: 'primary', onClick: () => void runRegen(), disabled: regenBusy || !regenImpact },
                  '生成差异建议',
                ),
              ),
            },
            h(ErrorBanner, { error: regenError }),
            h(
              Field,
              { label: '目标规范版本' },
              h(
                Select,
                {
                  className: 'tp-select',
                  value: regenTarget,
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                    setRegenTarget(e.target.value)
                    setRegenImpact(null)
                  },
                },
                h('option', { value: '' }, '请选择已确认版本'),
                ...confirmedItems.map((item) =>
                  h('option', { key: item.id, value: item.id }, `${item.id}（v${item.version}）${item.title}`),
                ),
              ),
            ),
            h(
              Field,
              { label: '范围类型' },
              h(
                Select,
                {
                  className: 'tp-select',
                  value: regenKind,
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                    setRegenKind(e.target.value as 'module' | 'testpoint' | 'case')
                    setRegenIds([])
                    setRegenImpact(null)
                  },
                },
                h('option', { value: 'module' }, '按模块'),
                h('option', { value: 'testpoint' }, '按测试点'),
                h('option', { value: 'case' }, '按现有用例（输入编号）'),
              ),
            ),
            regenKind === 'case'
              ? h(
                  Field,
                  { label: '用例编号（逗号 / 空格分隔，最多 100 个）' },
                  h('textarea', {
                    className: 'tp-input',
                    rows: 3,
                    value: regenCaseText,
                    placeholder: 'CASE-001, CASE-002',
                    onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                      setRegenCaseText(event.target.value)
                      setRegenImpact(null)
                    },
                  }),
                )
              : h(
                  Field,
                  { label: regenKind === 'module' ? '选择模块' : '选择测试点' },
                  h(
                    'div',
                    {
                      className: 'tp-p-2',
                      style: {
                        maxHeight: 180,
                        overflowY: 'auto',
                        border: '0.5px solid var(--tp-border-2)',
                        borderRadius: 'var(--tp-radius-md)',
                      },
                    },
                    (regenKind === 'module' ? (modulesLoad.data?.items ?? []) : (testPointsLoad.data?.items ?? [])).map(
                      (item) =>
                        h(
                          'label',
                          { key: item.id, className: 'tp-flex-row tp-gap-1', style: { padding: '3px 0' } },
                          h('input', {
                            type: 'checkbox',
                            checked: regenIds.includes(item.id),
                            onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                              setRegenImpact(null)
                              setRegenIds(
                                event.target.checked
                                  ? [...regenIds, item.id]
                                  : regenIds.filter((id: string) => id !== item.id),
                              )
                            },
                          }),
                          h(
                            'span',
                            null,
                            `${'name' in item ? (item as { name: string }).name : (item as { title: string }).title}（${item.id}）`,
                          ),
                        ),
                    ),
                  ),
                ),
            regenImpact
              ? h(
                  'div',
                  { className: 'tp-callout tp-callout-info' },
                  h(
                    'span',
                    null,
                    `预估：范围 ${regenImpact.scopeCount} 条，纳入 ${regenImpact.considering} 条；将生成 ${regenImpact.willCreate} 条建议；跳过已确认 ${regenImpact.skippedConfirmed} 条；无差异 ${regenImpact.aligned} 条。`,
                  ),
                )
              : null,
          )
        : null,

      history
        ? h(
            Drawer,
            {
              title: `用例规范 ${history.id}`,
              subtitle: `v${history.version} · ${history.status === 'confirmed' ? '已确认' : '草稿'} · 更新于 ${formatDate(history.updatedAt)}`,
              wide: true,
              backdropDismiss: true,
              onClose: () => setHistory(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  history.status === 'draft'
                    ? h(
                        Button,
                        {
                          size: 'sm',
                          onClick: () => {
                            const target = history
                            setHistory(null)
                            openManualDraft(target, true)
                          },
                        },
                        '编辑草稿',
                      )
                    : h(
                        Button,
                        {
                          size: 'sm',
                          onClick: () => {
                            const target = history
                            setHistory(null)
                            openManualDraft(target, false)
                          },
                        },
                        '基于此版新建草稿',
                      ),
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  history.status === 'draft'
                    ? h(
                        Button,
                        {
                          size: 'sm',
                          variant: 'primary',
                          onClick: () => {
                            const target = history
                            setHistory(null)
                            void confirmSpecItem(target)
                          },
                        },
                        '确认生效',
                      )
                    : null,
                  h(Button, { size: 'sm', onClick: () => setHistory(null) }, '关闭'),
                ),
              ),
            },
            h(
              DrawerSection,
              { title: '基本信息' },
              h('p', { className: 'tp-m-0 tp-fw-500' }, history.title),
              h(
                'p',
                { className: 'tp-hint tp-m-0' },
                `来源：${history.source === 'ai' ? 'AI 解析' : '人工整理'} · 置信度：${confidenceText(history.confidence)} · 样例文件：${history.sourceFiles.length} 个`,
              ),
              history.notes ? renderMarkdown(h, String(history.notes ?? '')) : null,
            ),
            h(
              DrawerSection,
              { title: '字段规范' },
              CASE_SPEC_FIELD_KEYS.map((key) =>
                h(
                  'div',
                  { key, style: { padding: '8px 0', borderBottom: '0.5px solid var(--tp-border-1)' } },
                  h(
                    'div',
                    { className: 'tp-row tp-flex-between' },
                    h('strong', null, fieldLabel(key)),
                    history.fields[key]?.required ? h('span', { className: 'tp-pill tp-pill-amber' }, '必填') : null,
                  ),
                  h('p', { style: { margin: '4px 0' } }, history.fields[key]?.rule || '—'),
                  history.fields[key]?.sample
                    ? h('p', { className: 'tp-hint tp-m-0' }, `样例：${history.fields[key]?.sample ?? ''}`)
                    : null,
                ),
              ),
            ),
          )
        : null,
    )
  }

  return { renderCaseSpecsOverlays }
}
