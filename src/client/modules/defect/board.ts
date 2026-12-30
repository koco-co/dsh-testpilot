/**
 * 缺陷管理模块：看板视图（拖拽流转 + 8 状态分组）。
 */
import type React from 'react'
import type { DefectModuleKit } from '../../kit.js'
import type { DefectRecord, DefectStatus } from '../defect.js'

export interface DefectBoardDeps {
  DEFECT_STATUS_LABEL: Record<DefectStatus, string>
  DEFECT_ACTIONS: Record<DefectStatus, Array<{ next: DefectStatus; label: string }>>
  DefectSeverityBadge: (props: { severity: string }) => JSX.Element
}

export interface DefectBoardProps {
  items: DefectRecord[]
  filtered: DefectRecord[]
  busy: boolean
  onSelect: (id: string) => void
  onEdit: (item: DefectRecord) => void
  onDelete: (item: DefectRecord) => void
  onPatchStatus: (id: string, status: DefectStatus) => void
  onOpenRun: (runId: string) => void
}

export function createDefectBoard(kit: DefectModuleKit, deps: DefectBoardDeps) {
  const { React, h, useState, nowText, RowActions, showToast } = kit
  const { DEFECT_STATUS_LABEL, DEFECT_ACTIONS, DefectSeverityBadge } = deps

  function DefectBoard(props: DefectBoardProps): JSX.Element {
    const { items, filtered, busy, onSelect, onEdit, onDelete, onPatchStatus, onOpenRun } = props
    const [draggingId, setDraggingId] = useState<string | null>(null)
    const draggingIdRef = React.useRef<string | null>(null)
    const [dragOverStatus, setDragOverStatus] = useState<DefectStatus | null>(null)

    const activeDragId = draggingIdRef.current || draggingId
    const draggingDefect = activeDragId ? (items.find((d) => d.id === activeDragId) ?? null) : null
    const allowedTargetsForDragging = draggingDefect
      ? new Set(DEFECT_ACTIONS[draggingDefect.status].map((a) => a.next))
      : null

    const renderBoardColumn = (status: DefectStatus): JSX.Element => {
      const columnItems = filtered.filter((item) => item.status === status)
      const isDroppable = Boolean(
        draggingDefect && draggingDefect.status !== status && allowedTargetsForDragging?.has(status),
      )
      const isDisabledTarget = Boolean(
        draggingDefect && draggingDefect.status !== status && !allowedTargetsForDragging?.has(status),
      )
      const isDragOver = dragOverStatus === status && isDroppable
      const colCls = [
        'tp-kanban-col',
        isDroppable ? 'tp-kanban-col-droppable' : '',
        isDragOver ? 'tp-kanban-col-dragover' : '',
        isDisabledTarget ? 'tp-kanban-col-disabled' : '',
      ]
        .filter(Boolean)
        .join(' ')
      return h(
        'div',
        {
          key: status,
          className: colCls,
          'data-kanban-status': status,
          'aria-label': '缺陷看板列 ' + DEFECT_STATUS_LABEL[status],
          onDragOver: (event: React.DragEvent<HTMLDivElement>) => {
            const curId = draggingIdRef.current || draggingId
            const src = curId ? (items.find((d) => d.id === curId) ?? null) : null
            if (!src || src.status === status) return
            event.preventDefault()
            const canDrop = DEFECT_ACTIONS[src.status].some((a) => a.next === status)
            event.dataTransfer.dropEffect = canDrop ? 'move' : 'none'
            if (dragOverStatus !== status) setDragOverStatus(status)
          },
          onDragLeave: (event: React.DragEvent<HTMLDivElement>) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null) && dragOverStatus === status) {
              setDragOverStatus(null)
            }
          },
          onDrop: (event: React.DragEvent<HTMLDivElement>) => {
            event.preventDefault()
            const droppedId = draggingIdRef.current || draggingId || event.dataTransfer.getData('text/plain')
            draggingIdRef.current = null
            setDraggingId(null)
            setDragOverStatus(null)
            const source = items.find((d) => d.id === droppedId)
            if (!source || source.status === status) return
            const allowed = DEFECT_ACTIONS[source.status].map((a) => a.next)
            if (!allowed.includes(status)) {
              const allowedNames = allowed.map((s) => DEFECT_STATUS_LABEL[s]).join(' / ') || '无可用流转'
              showToast.info(
                `「${DEFECT_STATUS_LABEL[source.status]}」暂不可直接拖入「${DEFECT_STATUS_LABEL[status]}」（允许：${allowedNames}）`,
              )
              return
            }
            onPatchStatus(source.id, status)
          },
        },
        h(
          'div',
          { className: 'tp-kanban-col-head' },
          h('span', { className: 'tp-kanban-col-title' }, DEFECT_STATUS_LABEL[status]),
          isDroppable ? h('span', { className: 'tp-kanban-drop-hint' }, '可拖入') : null,
          h('span', { className: 'tp-kanban-count', title: '当前列缺陷数' }, columnItems.length),
        ),
        h(
          'div',
          { className: 'tp-kanban-cards' },
          columnItems.length === 0
            ? h('div', { className: 'tp-kanban-empty' }, isDroppable ? '松手移入此列' : '暂无缺陷')
            : columnItems.map((item) =>
                h(
                  'div',
                  {
                    key: item.id,
                    draggable: !busy,
                    className: `tp-kanban-card${draggingId === item.id ? ' tp-kanban-card-dragging' : ''}`,
                    onDragStart: (event: React.DragEvent<HTMLDivElement>) => {
                      draggingIdRef.current = item.id
                      setDraggingId(item.id)
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', item.id)
                    },
                    onDragEnd: () => {
                      draggingIdRef.current = null
                      setDraggingId(null)
                      setDragOverStatus(null)
                    },
                    onClick: () => onSelect(item.id),
                  },
                  h(
                    'div',
                    { className: 'tp-kanban-card-head' },
                    h('span', { className: 'tp-kanban-card-id' }, item.id),
                    h(DefectSeverityBadge, { severity: item.severity }),
                  ),
                  h(
                    'div',
                    {
                      className: 'tp-kanban-title',
                      role: 'button',
                      tabIndex: 0,
                      title: item.title,
                      onClick: () => onSelect(item.id),
                      onKeyDown: (event: React.KeyboardEvent) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          onSelect(item.id)
                        }
                      },
                    },
                    item.title,
                  ),
                  h(
                    'div',
                    { className: 'tp-kanban-meta', onClick: (event: React.MouseEvent) => event.stopPropagation() },
                    h('span', null, item.assignee ? '指派 ' + item.assignee : '未指派'),
                    item.runId
                      ? h(
                          'button',
                          {
                            className: 'tp-link',
                            title: '查看运行 ' + item.runId,
                            onClick: () => onOpenRun(item.runId as string),
                          },
                          item.runId,
                        )
                      : null,
                    h('span', null, nowText(item.updatedAt)),
                  ),
                  h(
                    'div',
                    { className: 'tp-kanban-actions', onClick: (event: React.MouseEvent) => event.stopPropagation() },
                    h(RowActions, {
                      direct: DEFECT_ACTIONS[item.status].slice(0, 1).map((action) => ({
                        key: action.next,
                        label: action.label,
                        disabled: busy,
                        onClick: () => onPatchStatus(item.id, action.next),
                      })),
                      overflow: [
                        { key: 'detail', label: '查看详情', onClick: () => onSelect(item.id) },
                        { key: 'edit', label: '编辑', onClick: () => onEdit(item) },
                        ...DEFECT_ACTIONS[item.status].slice(1).map((action) => ({
                          key: action.next,
                          label: action.label,
                          disabled: busy,
                          onClick: () => onPatchStatus(item.id, action.next),
                        })),
                        { key: 'delete', label: '删除', danger: true, disabled: busy, onClick: () => onDelete(item) },
                      ],
                    }),
                  ),
                ),
              ),
        ),
      )
    }

    const coreStatuses: DefectStatus[] = ['open', 'in_progress', 'resolved', 'closed']
    const extraStatuses: DefectStatus[] = ['draft', 'rejected', 'duplicate', 'cannot_reproduce']
    return h(
      'div',
      null,
      h(
        'div',
        { className: 'tp-kanban-group' },
        h('div', { className: 'tp-kanban-group-title' }, '核心流转状态'),
        h('div', { className: 'tp-kanban' }, coreStatuses.map(renderBoardColumn)),
      ),
      h(
        'div',
        { className: 'tp-kanban-group' },
        h('div', { className: 'tp-kanban-group-title' }, '草稿与归档终态'),
        h('div', { className: 'tp-kanban' }, extraStatuses.map(renderBoardColumn)),
      ),
    )
  }

  return { DefectBoard }
}
