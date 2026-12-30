/**
 * 缺陷管理模块：新建与编辑抽屉表单（含实时防重提示）。
 */
import type React from 'react'
import type { DefectModuleKit } from '../../kit.js'
import { stripStepNumber } from '../../step-text.js'
import { toErrorMessage } from '../../../shared/utils.js'
import type { DefectRecord, DefectStatus } from '../defect.js'

export interface DefectFormDeps {
  DEFECT_STATUS_LABEL: Record<DefectStatus, string>
  DEFECT_SEVERITY_LABEL: Record<string, string>
}

export interface DefectCreateDrawerProps {
  onClose: () => void
  onCreated: () => void
  onSelectDefect: (id: string) => void
}

export interface DefectEditDrawerProps {
  defect: DefectRecord
  onClose: () => void
  onSaved: () => void
  onDelete: (item: DefectRecord) => void
}

export function createDefectFormDrawers(kit: DefectModuleKit, deps: DefectFormDeps) {
  const { h, useState, useEffect, call, Select, Drawer, Field, showToast } = kit
  const { DEFECT_STATUS_LABEL, DEFECT_SEVERITY_LABEL } = deps

  function DefectCreateDrawer({ onClose, onCreated, onSelectDefect }: DefectCreateDrawerProps): JSX.Element {
    const [title, setTitle] = useState('')
    const [severity, setSeverity] = useState('normal')
    const [description, setDescription] = useState('')
    const [expected, setExpected] = useState('')
    const [actual, setActual] = useState('')
    const [steps, setSteps] = useState('')
    const [assignee, setAssignee] = useState('')
    const [milestone, setMilestone] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [createDedup, setCreateDedup] = useState<{
      windowDays: number
      matchedOpen: DefectRecord[]
      matchedRecentClosed: DefectRecord[]
      matchedRejectedOrCannotRepro: DefectRecord[]
      recommendation: string
    } | null>(null)

    useEffect(() => {
      if (title.trim().length < 2) {
        setCreateDedup(null)
        return undefined
      }
      let cancelled = false
      const timer = window.setTimeout(() => {
        void call<{
          ok?: boolean
          windowDays: number
          matchedOpen: DefectRecord[]
          matchedRecentClosed: DefectRecord[]
          matchedRejectedOrCannotRepro: DefectRecord[]
          recommendation: string
        }>('/tp/api/defects/dedup-check', {
          method: 'POST',
          body: JSON.stringify({ title: title.trim() }),
        })
          .then((res) => {
            if (!cancelled && res && res.ok) setCreateDedup(res)
          })
          .catch(() => {
            if (!cancelled) setCreateDedup(null)
          })
      }, 300)
      return () => {
        cancelled = true
        window.clearTimeout(timer)
      }
    }, [title])

    const handleSubmit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/defects', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            severity,
            description: description.trim(),
            expected: expected.trim(),
            actual: actual.trim(),
            steps: steps
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean),
            assignee: assignee.trim(),
            ...(milestone.trim() ? { milestone: milestone.trim() } : {}),
          }),
        })
        showToast.success('已新建缺陷')
        onCreated()
        onClose()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const dedupMatches = createDedup
      ? [...createDedup.matchedOpen, ...createDedup.matchedRecentClosed, ...createDedup.matchedRejectedOrCannotRepro]
      : []

    return h(
      Drawer,
      {
        title: '新建缺陷',
        subtitle: '保存后列表保持原位；可继续在详情抽屉中补充信息与流转状态。',
        dirty: Boolean(
          title.trim() || description.trim() || expected.trim() || actual.trim() || steps.trim() || assignee.trim(),
        ),
        onClose,
        footer: [
          h('button', { key: 'cancel', type: 'button', className: 'tp-btn', onClick: onClose }, '取消'),
          h(
            'button',
            {
              key: 'save',
              type: 'submit',
              form: 'tp-defect-create-form',
              className: 'tp-btn tp-btn-primary',
              disabled: busy,
            },
            busy ? '保存中…' : '创建缺陷',
          ),
        ],
      },
      h(
        'form',
        { id: 'tp-defect-create-form', className: 'tp-form-2col', onSubmit: handleSubmit, noValidate: true },
        error ? h('div', { className: 'tp-form-2col-full tp-field-err' }, error) : null,
        createDedup && dedupMatches.length > 0
          ? h(
              'div',
              {
                className: 'tp-form-2col-full tp-alert-bar tp-flex-col tp-gap-1',
                role: 'status',
              },
              h(
                'strong',
                null,
                `相似缺陷实时防重提示（窗口 ${createDedup.windowDays} 天）：检测到 ${dedupMatches.length} 条疑似重复缺陷，建议先查看是否合并或重开`,
              ),
              h(
                'div',
                { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                ...dedupMatches.slice(0, 5).map((d) =>
                  h(
                    'button',
                    {
                      key: d.id,
                      type: 'button',
                      className: 'tp-link tp-mono',
                      onClick: () => {
                        onClose()
                        onSelectDefect(d.id)
                      },
                    },
                    `${d.id}（${DEFECT_STATUS_LABEL[d.status]}）${d.title.slice(0, 28)}`,
                  ),
                ),
              ),
            )
          : null,
        h(
          'div',
          { className: 'tp-form-2col-full' },
          h(
            Field,
            { label: '标题' },
            h('input', {
              value: title,
              required: true,
              maxLength: 200,
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
            }),
          ),
        ),
        h(
          Field,
          { label: '严重级' },
          h(
            Select,
            {
              className: 'tp-select',
              value: severity,
              'aria-label': '严重级',
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSeverity(event.target.value),
            },
            Object.keys(DEFECT_SEVERITY_LABEL).map((value) =>
              h('option', { key: value, value }, DEFECT_SEVERITY_LABEL[value]),
            ),
          ),
        ),
        h(
          Field,
          { label: '指派给' },
          h('input', {
            value: assignee,
            placeholder: '可留空，可选择已有成员或直接输入',
            maxLength: 40,
            list: 'tp-defect-assignees',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setAssignee(event.target.value),
          }),
        ),
        h(
          Field,
          { label: '关联版本 / 里程碑（可选）' },
          h('input', {
            value: milestone,
            placeholder: '例如 v1.20.0（用于发版放行门禁聚合）',
            maxLength: 80,
            list: 'tp-defect-milestones',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMilestone(event.target.value),
          }),
        ),
        h(
          'div',
          { className: 'tp-form-2col-full' },
          h(
            Field,
            { label: '描述' },
            h('textarea', {
              value: description,
              rows: 3,
              onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(event.target.value),
            }),
          ),
        ),
        h(
          Field,
          { label: '预期' },
          h('textarea', {
            value: expected,
            rows: 2,
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setExpected(event.target.value),
          }),
        ),
        h(
          Field,
          { label: '实际' },
          h('textarea', {
            value: actual,
            rows: 2,
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setActual(event.target.value),
          }),
        ),
        h(
          'div',
          { className: 'tp-form-2col-full' },
          h(
            Field,
            { label: '复现步骤（每行一条）' },
            h('textarea', {
              value: steps,
              rows: 3,
              onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setSteps(event.target.value),
            }),
          ),
        ),
      ),
    )
  }

  function DefectEditDrawer({ defect, onClose, onSaved, onDelete }: DefectEditDrawerProps): JSX.Element {
    const [editTitle, setEditTitle] = useState(defect.title)
    const [editSeverity, setEditSeverity] = useState(defect.severity)
    const [editDescription, setEditDescription] = useState(defect.description)
    const [editExpected, setEditExpected] = useState(defect.expected)
    const [editActual, setEditActual] = useState(defect.actual)
    const [editSteps, setEditSteps] = useState(defect.steps.map((step) => stripStepNumber(step)).join('\n'))
    const [editAssignee, setEditAssignee] = useState(defect.assignee ?? '')
    const [editMilestone, setEditMilestone] = useState(defect.milestone ?? '')
    const [editError, setEditError] = useState<string | null>(null)
    const [editBusy, setEditBusy] = useState(false)

    const saveEdit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!editTitle.trim()) {
        setEditError('请填写标题')
        return
      }
      setEditBusy(true)
      setEditError(null)
      try {
        await call(`/tp/api/defects/${encodeURIComponent(defect.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: editTitle.trim(),
            severity: editSeverity,
            description: editDescription.trim(),
            expected: editExpected.trim(),
            actual: editActual.trim(),
            steps: editSteps
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean),
            assignee: editAssignee.trim(),
            milestone: editMilestone.trim(),
          }),
        })
        showToast.success(`已保存缺陷 ${defect.id}`)
        onSaved()
        onClose()
      } catch (err) {
        setEditError(toErrorMessage(err))
      } finally {
        setEditBusy(false)
      }
    }

    const dirty =
      editTitle !== defect.title ||
      editSeverity !== defect.severity ||
      editDescription !== defect.description ||
      editExpected !== defect.expected ||
      editActual !== defect.actual ||
      editAssignee !== (defect.assignee ?? '') ||
      editMilestone !== (defect.milestone ?? '')

    return h(
      Drawer,
      {
        title: `编辑缺陷 ${defect.id}`,
        subtitle: '保存后立即写入缺陷记录，可同步调整指派人与复现步骤',
        wide: true,
        dirty,
        onClose,
        footer: h(
          'div',
          { className: 'tp-drawer-foot-split' },
          h(
            'button',
            { type: 'button', className: 'tp-btn tp-btn-danger', disabled: editBusy, onClick: () => onDelete(defect) },
            '删除缺陷',
          ),
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h('button', { type: 'button', className: 'tp-btn', onClick: onClose }, '取消'),
            h(
              'button',
              { type: 'submit', form: 'tp-defect-edit-form', className: 'tp-btn tp-btn-primary', disabled: editBusy },
              editBusy ? '保存中…' : '保存修改',
            ),
          ),
        ),
      },
      h(
        'form',
        { id: 'tp-defect-edit-form', className: 'tp-form', onSubmit: saveEdit },
        h(
          Field,
          { label: '标题' },
          h('input', {
            value: editTitle,
            maxLength: 200,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditTitle(event.target.value),
          }),
        ),
        editError ? h('div', { className: 'tp-field-err' }, editError) : null,
        h(
          Field,
          { label: '严重级' },
          h(
            Select,
            {
              className: 'tp-select',
              value: editSeverity,
              'aria-label': '编辑严重级',
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEditSeverity(event.target.value),
            },
            Object.keys(DEFECT_SEVERITY_LABEL).map((value) =>
              h('option', { key: value, value }, DEFECT_SEVERITY_LABEL[value]),
            ),
          ),
        ),
        h(
          Field,
          { label: '指派给' },
          h('input', {
            value: editAssignee,
            placeholder: '可留空，可选择已有成员或直接输入',
            maxLength: 40,
            list: 'tp-defect-assignees',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditAssignee(event.target.value),
          }),
        ),
        h(
          Field,
          { label: '关联版本 / 里程碑（可选）' },
          h('input', {
            value: editMilestone,
            placeholder: '例如 v1.20.0',
            maxLength: 80,
            list: 'tp-defect-milestones',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditMilestone(event.target.value),
          }),
        ),
        h(
          Field,
          { label: '描述' },
          h('textarea', {
            value: editDescription,
            rows: 2,
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setEditDescription(event.target.value),
          }),
        ),
        h(
          Field,
          { label: '预期' },
          h('input', {
            value: editExpected,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditExpected(event.target.value),
          }),
        ),
        h(
          Field,
          { label: '实际' },
          h('input', {
            value: editActual,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditActual(event.target.value),
          }),
        ),
        h(
          Field,
          { label: '复现步骤（每行一条）' },
          h('textarea', {
            value: editSteps,
            rows: 3,
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setEditSteps(event.target.value),
          }),
        ),
      ),
    )
  }

  return { DefectCreateDrawer, DefectEditDrawer }
}
