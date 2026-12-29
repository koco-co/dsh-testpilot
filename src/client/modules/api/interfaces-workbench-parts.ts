/**
 * 接口调试工作台子组件：KV/JSON 双模式编辑器、本机轻量 Mock 预览面板、cURL 导入弹窗与场景选择弹窗。
 * 由 src/client/modules/api/interfaces-workbench.ts 按职责拆分。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { createVarAutocomplete, type EnvVarSuggestion } from './env-var-autocomplete.js'
import { parseCurlCommands } from '../../../shared/curl.js'
import { copyText } from '../../ui/clipboard.js'

export function parseFlatJsonObject(text: string): Array<{ key: string; value: string }> | null {
  const trimmed = text.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const rows: Array<{ key: string; value: string }> = []
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v !== null && typeof v === 'object') return null
      rows.push({ key: k, value: v === undefined || v === null ? '' : String(v) })
    }
    return rows
  } catch {
    return null
  }
}

export interface MockPreviewData {
  mockPath: string
  status: number
  custom: boolean
  delayMs: number
  payload: unknown
}

export function createInterfacesWorkbenchParts(kit: ClientKit) {
  const { React, h, useState, useEffect, Button, Modal, ErrorBanner, Empty, Field, showToast } = kit
  const { VarAutocompleteField } = createVarAutocomplete(kit)

  function KvJsonEditor(props: {
    value: string
    onChange: (next: string) => void
    placeholder?: string
    rows?: number
    textareaRef?: React.RefObject<HTMLTextAreaElement | null>
    hasError?: boolean
    keyPlaceholder?: string
    valuePlaceholder?: string
    suggestions?: EnvVarSuggestion[]
  }): JSX.Element {
    const parsedRows = parseFlatJsonObject(props.value)
    const [mode, setMode] = useState<'kv' | 'json'>(() => (parsedRows !== null ? 'kv' : 'json'))
    const effectiveMode = parsedRows === null ? 'json' : mode
    const [draftRows, setDraftRows] = useState<Array<{ key: string; value: string }>>(() => parsedRows ?? [])
    const lastCommittedRef = React.useRef<string>(props.value)
    const pendingFocusIdxRef = React.useRef<number | null>(null)
    const keyInputRefs = React.useRef<Array<HTMLInputElement | null>>([])

    useEffect(() => {
      if (props.value === lastCommittedRef.current) return
      lastCommittedRef.current = props.value
      const nextParsed = parseFlatJsonObject(props.value)
      if (nextParsed !== null) setDraftRows(nextParsed)
    }, [props.value])

    useEffect(() => {
      const targetIdx = pendingFocusIdxRef.current
      if (targetIdx === null) return
      pendingFocusIdxRef.current = null
      keyInputRefs.current[targetIdx]?.focus()
    }, [draftRows.length])

    const rows = draftRows

    const commitRows = (nextRows: Array<{ key: string; value: string }>): void => {
      setDraftRows(nextRows)
      const obj: Record<string, string> = {}
      for (const r of nextRows) {
        const k = r.key.trim()
        if (k) obj[k] = r.value
      }
      const serialized = JSON.stringify(obj, null, 2)
      lastCommittedRef.current = serialized
      props.onChange(serialized)
    }

    const addEmptyRow = (): void => {
      const nextRows = [...rows, { key: '', value: '' }]
      pendingFocusIdxRef.current = nextRows.length - 1
      setDraftRows(nextRows)
    }

    return h(
      'div',
      { className: 'tp-kv-editor' },
      h(
        'div',
        { className: 'tp-kv-editor-head' },
        h(
          'div',
          { className: 'tp-seg', role: 'tablist', 'aria-label': '编辑模式' },
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': effectiveMode === 'kv',
              disabled: parsedRows === null,
              className: `tp-seg-item tp-kv-seg-btn${effectiveMode === 'kv' ? ' tp-seg-item-active' : ''}`,
              onClick: () => {
                if (parsedRows !== null) setDraftRows(parsedRows)
                setMode('kv')
              },
            },
            'KV 表格',
          ),
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': effectiveMode === 'json',
              className: `tp-seg-item tp-kv-seg-btn${effectiveMode === 'json' ? ' tp-seg-item-active' : ''}`,
              onClick: () => setMode('json'),
            },
            'JSON',
          ),
        ),
        effectiveMode === 'kv'
          ? h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: addEmptyRow }, '+ 添加项')
          : null,
      ),
      effectiveMode === 'kv'
        ? h(
            'div',
            { className: 'tp-kv-editor-rows' },
            rows.length === 0
              ? h('div', { className: 'tp-hint', style: { padding: '4px 2px' } }, '暂无条目，点击右上角「+ 添加项」或切换到 JSON 模式直接输入。')
              : rows.map((row, idx) =>
                  h(
                    'div',
                    { key: idx, className: 'tp-kv-editor-row' },
                    h('input', {
                      ref: (node: HTMLInputElement | null) => { keyInputRefs.current[idx] = node },
                      className: 'tp-input tp-mono',
                      value: row.key,
                      placeholder: props.keyPlaceholder ?? 'Key',
                      'aria-label': `键名 ${idx + 1}`,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                        const next = rows.slice()
                        next[idx] = { ...row, key: e.target.value }
                        commitRows(next)
                      },
                    }),
                    h(VarAutocompleteField, {
                      as: 'input',
                      className: 'tp-input tp-mono',
                      value: row.value,
                      placeholder: props.valuePlaceholder ?? 'Value',
                      ariaLabel: `值 ${idx + 1}`,
                      suggestions: props.suggestions ?? [],
                      onChange: (nextValue: string) => {
                        const next = rows.slice()
                        next[idx] = { ...row, value: nextValue }
                        commitRows(next)
                      },
                    }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm',
                        'aria-label': `删除第 ${idx + 1} 项`,
                        onClick: () => commitRows(rows.filter((_, i) => i !== idx)),
                      },
                      '×',
                    ),
                  ),
                ),
          )
        : h(VarAutocompleteField, {
            as: 'textarea',
            value: props.value,
            rows: props.rows ?? 3,
            textareaRef: props.textareaRef,
            className: props.hasError ? 'tp-input-err' : undefined,
            suggestions: props.suggestions ?? [],
            onChange: (nextValue: string) => props.onChange(nextValue),
            placeholder: props.placeholder,
          }),
    )
  }

  function MockPreviewPanel(props: {
    interfaceId: string
    interfacePath: string
    mockPreview: MockPreviewData | null
    mockBusy: boolean
    mockSaving: boolean
    mockStatusDraft: string
    mockDelayDraft: string
    mockBodyDraft: string
    onStatusChange: (value: string) => void
    onDelayChange: (value: string) => void
    onBodyChange: (value: string) => void
    onReload: () => void
    onSave: (clear: boolean) => void
    onCopied: (message: string) => void
  }): JSX.Element {
    const fullUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}${props.mockPreview?.mockPath ?? `/tp/api/mock${props.interfacePath.startsWith('/') ? props.interfacePath : `/${props.interfacePath}`}`}`
    return h(
      'div',
      { className: 'tp-surface-box', 'data-testid': 'interface-mock-panel', style: { marginTop: 10 } },
      h(
        'div',
        { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
        h(
          'div',
          { className: 'tp-row', style: { gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          h('strong', { style: { fontSize: 'var(--tp-fs-base)' } }, '本机轻量 Mock'),
          h(
            'span',
            { className: `tp-pill ${props.mockPreview?.custom ? 'tp-pill-amber' : 'tp-pill-green'}` },
            `HTTP ${props.mockPreview?.status ?? 200}${props.mockPreview?.delayMs ? ` · 延迟 ${props.mockPreview.delayMs}ms` : ''}${props.mockPreview?.custom ? ' · 自定义规则' : ' · 契约自动生成'}`,
          ),
          h('code', { className: 'tp-mono', style: { fontSize: 'var(--tp-fs-sm)' } }, fullUrl),
        ),
        h(
          'div',
          { className: 'tp-row', style: { gap: 6 } },
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              onClick: () => {
                void copyText(fullUrl).then((ok) => {
                  if (ok) props.onCopied('已复制本机 Mock 地址')
                })
              },
            },
            '复制 Mock 地址',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              disabled: props.mockBusy,
              onClick: props.onReload,
            },
            props.mockBusy ? '生成中…' : '重新生成',
          ),
        ),
      ),
      h(
        'div',
        { className: 'tp-row', style: { gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' } },
        h('input', {
          className: 'tp-input',
          style: { width: 130 },
          value: props.mockStatusDraft,
          placeholder: '状态码（默认 200）',
          'aria-label': 'Mock 自定义状态码',
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => props.onStatusChange(event.target.value),
        }),
        h('input', {
          className: 'tp-input',
          style: { width: 120 },
          value: props.mockDelayDraft,
          placeholder: '延迟 ms（0–30000）',
          'aria-label': 'Mock 弱网延迟毫秒',
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => props.onDelayChange(event.target.value),
        }),
        h('input', {
          className: 'tp-input',
          style: { flex: 1, minWidth: 220 },
          value: props.mockBodyDraft,
          placeholder: '自定义响应体 JSON（留空则按契约自动生成）',
          'aria-label': 'Mock 自定义响应体',
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => props.onBodyChange(event.target.value),
        }),
        h(
          'button',
          { type: 'button', className: 'tp-btn tp-btn-sm', disabled: props.mockSaving, onClick: () => props.onSave(false) },
          props.mockSaving ? '保存中…' : '保存 Mock 规则',
        ),
        h(
          'button',
          { type: 'button', className: 'tp-btn tp-btn-sm', disabled: props.mockSaving, onClick: () => props.onSave(true) },
          '恢复自动生成',
        ),
      ),
      h(
        'pre',
        { className: 'tp-code', style: { marginTop: 8, maxHeight: 200 } },
        props.mockPreview
          ? typeof props.mockPreview.payload === 'string'
            ? props.mockPreview.payload
            : JSON.stringify(props.mockPreview.payload, null, 2)
          : '正在生成 Mock 响应预览…',
      ),
    )
  }

  function ScenarioPickerModal(props: {
    titleTarget: string
    scenarios: Array<{ id: string; name: string }>
    onClose: () => void
    onSelect: (entry: { id: string; name: string }) => void
  }): JSX.Element {
    return h(
      Modal,
      {
        title: '选择生成用例的节点流',
        description: `${props.titleTarget} 被以下节点流引用，选择后进入生成用例流程。`,
        onClose: props.onClose,
        footer: h('div', { className: 'tp-row', style: { justifyContent: 'flex-end' } }, h(Button, { onClick: props.onClose }, '取消')),
      },
      props.scenarios.length === 0
        ? h(Empty, { text: '没有引用本接口的节点流。' })
        : h(
            'div',
            { className: 'tp-stack', style: { gap: 8 } },
            props.scenarios.map((entry) =>
              h(
                'button',
                {
                  key: entry.id,
                  type: 'button',
                  className: 'tp-card',
                  style: { textAlign: 'left', cursor: 'pointer', padding: '10px 12px' },
                  onClick: () => props.onSelect(entry),
                },
                h('div', { style: { fontWeight: 600 } }, entry.name),
                h('div', { className: 'tp-hint' }, entry.id),
              ),
            ),
          ),
    )
  }

  function CurlImportModal(props: {
    curlText: string
    curlError: string | null
    onTextChange: (next: string) => void
    onErrorChange: (next: string | null) => void
    onClose: () => void
    onApply: (parsed: { headers: Record<string, string>; body?: string; queryParams: Array<{ name: string; value: string }> }) => void
  }): JSX.Element {
    return h(
      Modal,
      {
        title: '粘贴 cURL 填充调试参数',
        description: '解析 curl 中的请求头、请求体与查询参数并自动填入调试面板，不会覆盖已确认接口定义。',
        onClose: props.onClose,
        footer: h(
          React.Fragment,
          null,
          h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '取消'),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-primary',
              disabled: !props.curlText.trim(),
              onClick: () => {
                const list = parseCurlCommands(props.curlText)
                if (list.length === 0) {
                  props.onErrorChange('未能识别有效的 cURL 命令，请检查格式（需包含 curl 与请求地址）。')
                  return
                }
                props.onApply(list[0])
                props.onClose()
                showToast.success('已解析 cURL 并填充到调试请求')
              },
            },
            '解析并填充',
          ),
        ),
      },
      props.curlError ? h(ErrorBanner, { error: props.curlError }) : null,
      h(
        Field,
        { label: 'cURL 命令' },
        h('textarea', {
          className: 'tp-input tp-textarea tp-mono',
          rows: 6,
          value: props.curlText,
          placeholder: "curl -X POST 'https://api.example.com/v1/login' -H 'Content-Type: application/json' -d '{\"username\":\"demo\"}'",
          onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
            props.onTextChange(e.target.value)
            if (props.curlError) props.onErrorChange(null)
          },
        }),
      ),
    )
  }

  return { KvJsonEditor, MockPreviewPanel, ScenarioPickerModal, CurlImportModal }
}
