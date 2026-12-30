/**
 * 功能测试用例辅助组件与抽屉：结构化步骤编辑器、共享步骤选择器、表格批量导入抽屉与共享步骤库抽屉。
 * 由 src/client/modules/functional/cases.ts 按职责拆分。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { CaseItem, FunctionModuleItem, StructuredStepItem } from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

export interface SharedStepItem {
  id: string
  name: string
  description: string
  steps: string[]
  updatedAt: string
}

/** 从用例对象提取可编辑的结构化步骤（无缝兼容旧纯文本 steps）。 */
export function toEditableSteps(item: Pick<CaseItem, 'steps' | 'structuredSteps'>): StructuredStepItem[] {
  if (Array.isArray(item.structuredSteps) && item.structuredSteps.length > 0) {
    return item.structuredSteps.map((s, i) => ({ seq: i + 1, action: s.action ?? '', expected: s.expected ?? '' }))
  }
  if (Array.isArray(item.steps) && item.steps.length > 0) {
    return item.steps.map((line, i) => ({ seq: i + 1, action: line, expected: '' }))
  }
  return [{ seq: 1, action: '', expected: '' }]
}

/** 将结构化步骤序列化为后端需要的 structuredSteps + 兼容纯文本 steps 数组。 */
export function packSteps(rows: StructuredStepItem[]): { steps: string[]; structuredSteps: StructuredStepItem[] } {
  const cleaned = rows
    .map((row) => ({ action: row.action.trim(), expected: row.expected.trim() }))
    .filter((row) => row.action.length > 0 || row.expected.length > 0)
    .map((row, idx) => ({ seq: idx + 1, action: row.action, expected: row.expected }))
  const steps = cleaned
    .map((row) => (row.expected ? `${row.action} → 预期：${row.expected}` : row.action))
    .filter(Boolean)
  return { steps, structuredSteps: cleaned }
}

export function createCasesAuxComponents(kit: ClientKit) {
  const { h, useState, call, Select, ErrorBanner, Empty, Field, Drawer, DrawerSection, TableFrame } = kit

  function SharedStepPicker(props: {
    sharedSteps: SharedStepItem[]
    selected: string[]
    onChange: (next: string[]) => void
  }): JSX.Element | null {
    if (props.sharedSteps.length === 0) return null
    const toggle = (id: string): void => {
      props.onChange(props.selected.includes(id) ? props.selected.filter((x) => x !== id) : [...props.selected, id])
    }
    return h(
      Field,
      { label: `前置共享步骤（已选 ${props.selected.length} 项，详情与导出时自动展开）` },
      h(
        'div',
        { className: 'tp-row tp-gap-2 tp-flex-wrap' },
        props.sharedSteps.map((ss) =>
          h(
            'label',
            { key: ss.id, className: 'tp-row tp-gap-1 tp-items-center tp-text-sm tp-cursor-pointer' },
            h('input', {
              type: 'checkbox',
              checked: props.selected.includes(ss.id),
              onChange: () => toggle(ss.id),
            }),
            h('span', null, `${ss.name}（${ss.steps.length} 步）`),
          ),
        ),
      ),
    )
  }

  function StructuredStepsEditor(props: {
    rows: StructuredStepItem[]
    setRows: React.Dispatch<React.SetStateAction<StructuredStepItem[]>>
  }): JSX.Element {
    const { rows, setRows } = props
    const moveRow = (idx: number, delta: -1 | 1): void => {
      const target = idx + delta
      if (target < 0 || target >= rows.length) return
      setRows((prev) => {
        const copy = [...prev]
        const tmp = copy[idx]
        copy[idx] = copy[target]
        copy[target] = tmp
        return copy.map((r, i) => ({ ...r, seq: i + 1 }))
      })
    }
    const insertRowAfter = (idx: number): void => {
      setRows((prev) => {
        const copy = [...prev]
        copy.splice(idx + 1, 0, { seq: idx + 2, action: '', expected: '' })
        return copy.map((r, i) => ({ ...r, seq: i + 1 }))
      })
    }
    return h(
      'div',
      { className: 'tp-steps-editor' },
      rows.map((row, idx) =>
        h(
          'div',
          { key: idx, className: 'tp-step-edit-row' },
          h('span', { className: 'tp-step-edit-seq tp-mono' }, `#${idx + 1}`),
          h('textarea', {
            className: 'tp-input',
            rows: 2,
            value: row.action,
            placeholder: '操作步骤（输入 / 点击 / 调用）',
            'aria-label': `步骤 ${idx + 1} 操作`,
            onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
              setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, action: e.target.value } : r))),
          }),
          h('textarea', {
            className: 'tp-input',
            rows: 2,
            value: row.expected,
            placeholder: '预期结果（断言 / 页面反馈）',
            'aria-label': `步骤 ${idx + 1} 预期结果`,
            onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
              setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, expected: e.target.value } : r))),
          }),
          h(
            'div',
            { className: 'tp-step-edit-ops' },
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-sm',
                disabled: idx === 0,
                title: '上移',
                onClick: () => moveRow(idx, -1),
              },
              '↑',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-sm',
                disabled: idx === rows.length - 1,
                title: '下移',
                onClick: () => moveRow(idx, 1),
              },
              '↓',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-sm',
                title: '在下方插入步骤',
                'aria-label': `在步骤 ${idx + 1} 后插入`,
                onClick: () => insertRowAfter(idx),
              },
              '+',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-sm',
                title: '删除步骤',
                onClick: () =>
                  setRows((prev) => {
                    const next = prev.filter((_, i) => i !== idx)
                    return next.length > 0
                      ? next.map((r, i) => ({ ...r, seq: i + 1 }))
                      : [{ seq: 1, action: '', expected: '' }]
                  }),
              },
              '×',
            ),
          ),
        ),
      ),
      h(
        'div',
        null,
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            onClick: () => setRows((prev) => [...prev, { seq: prev.length + 1, action: '', expected: '' }]),
          },
          '添加步骤',
        ),
      ),
    )
  }

  function TableImportDrawer(props: {
    modules: FunctionModuleItem[]
    onClose: () => void
    onImported: (notice: string) => void
  }): JSX.Element {
    const [importText, setImportText] = useState('')
    const [importFormat, setImportFormat] = useState<'auto' | 'csv' | 'markdown'>('auto')
    const [importModuleId, setImportModuleId] = useState('')
    const [importSkipDup, setImportSkipDup] = useState(true)
    const [importBusy, setImportBusy] = useState(false)
    const [importError, setImportError] = useState<string | null>(null)
    const [importPreview, setImportPreview] = useState<{
      format: string
      totalParsed: number
      importableCount: number
      duplicateCount: number
      warnings: string[]
      preview: Array<{ rowIndex: number; title: string; priority: string; kind: string; steps: string[] }>
    } | null>(null)

    const previewTableImport = async (): Promise<void> => {
      if (!importText.trim()) {
        setImportError('请先粘贴或选择 CSV / Markdown 表格内容')
        return
      }
      setImportBusy(true)
      setImportError(null)
      try {
        const res = await call('/tp/api/cases/import-table', {
          method: 'POST',
          body: JSON.stringify({
            text: importText,
            format: importFormat,
            moduleId: importModuleId || null,
            dryRun: true,
            skipDuplicateTitle: importSkipDup,
          }),
        })
        setImportPreview(res)
      } catch (err) {
        setImportError(toErrorMessage(err))
      } finally {
        setImportBusy(false)
      }
    }

    const executeTableImport = async (): Promise<void> => {
      if (!importText.trim()) {
        setImportError('请先粘贴或选择 CSV / Markdown 表格内容')
        return
      }
      setImportBusy(true)
      setImportError(null)
      try {
        const res = await call('/tp/api/cases/import-table', {
          method: 'POST',
          body: JSON.stringify({
            text: importText,
            format: importFormat,
            moduleId: importModuleId || null,
            dryRun: false,
            skipDuplicateTitle: importSkipDup,
          }),
        })
        props.onImported(
          `已从表格导入 ${res.importedCount ?? 0} 条用例草稿${res.duplicateCount ? `（跳过重复 ${res.duplicateCount} 条）` : ''}`,
        )
        props.onClose()
      } catch (err) {
        setImportError(toErrorMessage(err))
      } finally {
        setImportBusy(false)
      }
    }

    return h(
      Drawer,
      {
        title: '表格批量导入测试用例（CSV / Markdown）',
        subtitle: '支持从 Excel 导出的 CSV 或 Markdown 管道表格直接导入为用例草稿',
        wide: true,
        backdropDismiss: true,
        onClose: props.onClose,
        footer: h(
          'div',
          { className: 'tp-drawer-foot-group' },
          h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '取消'),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn',
              disabled: importBusy || !importText.trim(),
              onClick: () => {
                void previewTableImport()
              },
            },
            importBusy ? '解析中…' : '预览解析',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-primary',
              disabled: importBusy || !importText.trim(),
              onClick: () => {
                void executeTableImport()
              },
            },
            importBusy ? '导入中…' : '确认导入',
          ),
        ),
      },
      h(ErrorBanner, { error: importError }),
      h(
        'div',
        { className: 'tp-form-grid-2' },
        h(
          Field,
          { label: '格式识别' },
          h(
            Select,
            {
              className: 'tp-select',
              value: importFormat,
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                setImportFormat(e.target.value as 'auto' | 'csv' | 'markdown'),
            },
            h('option', { value: 'auto' }, '自动识别（CSV / Markdown）'),
            h('option', { value: 'csv' }, 'CSV 逗号分隔'),
            h('option', { value: 'markdown' }, 'Markdown 管道表格'),
          ),
        ),
        h(
          Field,
          { label: '默认归属模块（可选）' },
          h(
            Select,
            {
              className: 'tp-select',
              value: importModuleId,
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setImportModuleId(e.target.value),
            },
            h('option', { value: '' }, '未归类'),
            ...props.modules.map((m) => h('option', { key: m.id, value: m.id }, `${m.name}（${m.id}）`)),
          ),
        ),
      ),
      h(
        'div',
        { className: 'tp-row tp-gap-3 tp-items-center tp-flex-wrap', style: { margin: '8px 0' } },
        h(
          'label',
          { className: 'tp-row tp-gap-1 tp-items-center tp-cursor-pointer' },
          h('input', {
            type: 'checkbox',
            checked: importSkipDup,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setImportSkipDup(e.target.checked),
          }),
          h('span', null, '自动跳过已存在的重名用例标题'),
        ),
        h('input', {
          type: 'file',
          accept: '.csv,.md,.txt,text/csv,text/markdown',
          'aria-label': '选择 CSV 或 Markdown 文件',
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0]
            if (!file) return
            void file.text().then((txt) => {
              setImportText(txt)
              setImportPreview(null)
              setImportError(null)
            })
          },
        }),
      ),
      h(
        Field,
        { label: '表格内容（支持表头：标题 / 优先级 / 前置条件 / 步骤 / 预期结果 / 标签）' },
        h('textarea', {
          className: 'tp-input tp-mono',
          rows: 8,
          value: importText,
          'aria-label': '表格导入内容',
          placeholder: '标题,优先级,步骤,预期结果,标签\n正常登录校验,P1,"1.输入账号;2.点击登录","进入首页",冒烟/鉴权',
          onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
            setImportText(e.target.value)
            setImportPreview(null)
          },
        }),
      ),
      importPreview
        ? h(
            DrawerSection,
            {
              title: `解析预览（${importPreview.format.toUpperCase()} · 可导入 ${importPreview.importableCount} / 共 ${importPreview.totalParsed} 条，重复 ${importPreview.duplicateCount} 条）`,
            },
            importPreview.warnings.length > 0
              ? h('div', { className: 'tp-hint tp-text-warn tp-mb-1' }, importPreview.warnings.join('；'))
              : null,
            importPreview.preview.length > 0
              ? h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'cases-import-preview',
                    narrowMode: 'table',
                    columns: [
                      { label: '行号', width: '12%', align: 'right', compact: true },
                      { label: '标题', width: '58%', align: 'left' },
                      { label: '优先级', width: '15%', align: 'center', compact: true },
                      { label: '步骤数', width: '15%', align: 'right', compact: true },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    importPreview.preview.map((r) =>
                      h(
                        'tr',
                        { key: r.rowIndex },
                        h('td', { className: 'tp-mono' }, String(r.rowIndex)),
                        h('td', null, r.title),
                        h('td', { className: 'tp-mono' }, r.priority),
                        h('td', { className: 'tp-mono' }, String(r.steps.length)),
                      ),
                    ),
                  ),
                )
              : h('div', { className: 'tp-hint' }, '没有可导入的新用例行。'),
          )
        : null,
    )
  }

  function SharedStepsDrawer(props: {
    sharedSteps: SharedStepItem[]
    onReload: () => void
    onClose: () => void
  }): JSX.Element {
    const [sharedName, setSharedName] = useState('')
    const [sharedDesc, setSharedDesc] = useState('')
    const [sharedLines, setSharedLines] = useState('')
    const [sharedEditingId, setSharedEditingId] = useState<string | null>(null)
    const [sharedBusy, setSharedBusy] = useState(false)
    const [sharedError, setSharedError] = useState<string | null>(null)

    const saveSharedStep = async (): Promise<void> => {
      const stepsArr = sharedLines
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
      if (!sharedName.trim() || stepsArr.length === 0) {
        setSharedError('请填写共享步骤名称并至少输入一条步骤')
        return
      }
      setSharedBusy(true)
      setSharedError(null)
      try {
        if (sharedEditingId) {
          await call(`/tp/api/shared-steps/${encodeURIComponent(sharedEditingId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: sharedName.trim(), description: sharedDesc.trim(), steps: stepsArr }),
          })
        } else {
          await call('/tp/api/shared-steps', {
            method: 'POST',
            body: JSON.stringify({ name: sharedName.trim(), description: sharedDesc.trim(), steps: stepsArr }),
          })
        }
        setSharedName('')
        setSharedDesc('')
        setSharedLines('')
        setSharedEditingId(null)
        props.onReload()
      } catch (err) {
        setSharedError(toErrorMessage(err))
      } finally {
        setSharedBusy(false)
      }
    }

    const deleteSharedStep = async (id: string): Promise<void> => {
      setSharedBusy(true)
      setSharedError(null)
      try {
        await call(`/tp/api/shared-steps/${encodeURIComponent(id)}`, { method: 'DELETE' })
        props.onReload()
      } catch (err) {
        setSharedError(toErrorMessage(err))
      } finally {
        setSharedBusy(false)
      }
    }

    return h(
      Drawer,
      {
        title: '功能用例共享步骤库',
        subtitle: '沉淀登录、造数等高频前置步骤，更新一处即可在所有引用用例中同步生效。',
        wide: true,
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: sharedError }),
      h(
        DrawerSection,
        { title: sharedEditingId ? `编辑共享步骤 ${sharedEditingId}` : '新建共享步骤' },
        h(
          'div',
          { className: 'tp-stack tp-gap-2' },
          h('input', {
            className: 'tp-input',
            value: sharedName,
            placeholder: '名称（例如：管理员登录前置）',
            'aria-label': '共享步骤名称',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSharedName(event.target.value),
          }),
          h('input', {
            className: 'tp-input',
            value: sharedDesc,
            placeholder: '可选说明',
            'aria-label': '共享步骤说明',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSharedDesc(event.target.value),
          }),
          h('textarea', {
            className: 'tp-textarea',
            rows: 4,
            value: sharedLines,
            placeholder: '每行一条步骤，例如：\n1. 打开登录页\n2. 输入管理员账号密码并提交',
            'aria-label': '共享步骤内容',
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setSharedLines(event.target.value),
          }),
          h(
            'div',
            { className: 'tp-row tp-gap-2' },
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary tp-btn-sm',
                disabled: sharedBusy,
                onClick: () => {
                  void saveSharedStep()
                },
              },
              sharedBusy ? '保存中…' : sharedEditingId ? '保存修改' : '新增共享步骤',
            ),
            sharedEditingId
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    onClick: () => {
                      setSharedEditingId(null)
                      setSharedName('')
                      setSharedDesc('')
                      setSharedLines('')
                    },
                  },
                  '取消编辑',
                )
              : null,
          ),
        ),
      ),
      h(
        DrawerSection,
        { title: `已有共享步骤（${props.sharedSteps.length}）` },
        props.sharedSteps.length === 0
          ? h(Empty, { text: '暂无共享步骤', hint: '在上方新建后，可在用例中通过 sharedStepIds 引用。' })
          : h(
              'div',
              { className: 'tp-stack tp-gap-2' },
              props.sharedSteps.map((ss) =>
                h(
                  'div',
                  { key: ss.id, className: 'tp-surface-box' },
                  h(
                    'div',
                    { className: 'tp-row tp-flex-between tp-gap-2' },
                    h(
                      'div',
                      null,
                      h('strong', null, ss.name),
                      h('span', { className: 'tp-mono tp-hint tp-ml-2' }, ss.id),
                    ),
                    h(
                      'div',
                      { className: 'tp-row tp-gap-1' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () => {
                            setSharedEditingId(ss.id)
                            setSharedName(ss.name)
                            setSharedDesc(ss.description)
                            setSharedLines(ss.steps.join('\n'))
                          },
                        },
                        '编辑',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm tp-btn-danger',
                          disabled: sharedBusy,
                          onClick: () => {
                            void deleteSharedStep(ss.id)
                          },
                        },
                        '删除',
                      ),
                    ),
                  ),
                  ss.description ? h('div', { className: 'tp-hint tp-mt-1' }, ss.description) : null,
                  h(
                    'ol',
                    { className: 'tp-text-base', style: { margin: '6px 0 0 18px' } },
                    ss.steps.map((line, i) => h('li', { key: i }, line)),
                  ),
                ),
              ),
            ),
      ),
    )
  }

  return { SharedStepPicker, StructuredStepsEditor, TableImportDrawer, SharedStepsDrawer }
}
