/**
 * dsh-testpilot 工作区切换与登记管理组件：
 * AddWorkspaceModal / WorkspaceSwitcher / WorkspaceRegistrySection。
 */
import type React from 'react'
import { toErrorMessage } from '../../shared/utils.js'

export interface WorkspaceOption {
  workspaceId: string
  title: string
  path?: string
  createdAt?: string
}

export interface HostWorkspacesState {
  items: WorkspaceOption[]
  allItems: WorkspaceOption[]
  /** 已登记但 DSH 中已不存在的工作区 ID（可手动清理）。 */
  staleIds: string[]
  activeId: string
  setActiveId: (id: string) => void
  addWorkspaces: (ids: string[]) => Promise<void>
  removeWorkspace: (id: string) => Promise<void>
}

export function createWorkspaceSwitcher(deps: {
  React: typeof import('react')
  h: (...args: any[]) => JSX.Element
  useState: typeof import('react').useState
  useEffect: typeof import('react').useEffect
  Modal: (props: {
    title: string
    description?: string
    onClose: () => void
    footer?: React.ReactNode
    children?: React.ReactNode
    wide?: boolean
  }) => JSX.Element
  Button: (props: {
    children?: React.ReactNode
    variant?: 'primary' | 'default' | 'danger'
    size?: 'sm' | 'md'
    disabled?: boolean
    onClick?: () => void
    type?: 'button' | 'submit'
    title?: string
  }) => JSX.Element
  confirmDialog: (
    message: string,
    opts?: { title?: string; confirmLabel?: string; danger?: boolean },
  ) => Promise<boolean>
  useHostWorkspaces: () => HostWorkspacesState
}) {
  const { React, h, useState, useEffect, Modal, Button, confirmDialog, useHostWorkspaces } = deps

  /** 添加测试工作区弹窗：从 DSH 尚未登记的工作区中多选加入（设置页与右上角切换器共用）。 */
  function AddWorkspaceModal(props: { workspaces: HostWorkspacesState; onClose: () => void }): JSX.Element {
    const { items, allItems, addWorkspaces } = props.workspaces
    const [picked, setPicked] = useState<string[]>([])
    const [query, setQuery] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const candidates = allItems.filter((item) => !items.some((it) => it.workspaceId === item.workspaceId))
    const keyword = query.trim().toLowerCase()
    const shown = keyword
      ? candidates.filter((item) => (item.title + ' ' + (item.path ?? '')).toLowerCase().includes(keyword))
      : candidates
    const closeAdd = (): void => {
      if (busy) return
      props.onClose()
    }
    const confirmAdd = async (): Promise<void> => {
      if (picked.length === 0) {
        setError('请至少选择一个工作区')
        return
      }
      setBusy(true)
      try {
        await addWorkspaces(picked)
        props.onClose()
      } catch (err) {
        setError(toErrorMessage(err))
        setBusy(false)
      }
    }
    return h(
      Modal,
      {
        title: '添加测试工作区',
        description: '从 DSH 已创建的工作区中选择作为测试项目的目录，各工作区的测试数据相互隔离。',
        onClose: closeAdd,
        footer: [
          h(
            'button',
            { key: 'cancel', type: 'button', className: 'tp-btn', disabled: busy, onClick: closeAdd },
            '取消',
          ),
          h(
            'button',
            {
              key: 'ok',
              type: 'button',
              className: 'tp-btn tp-btn-primary',
              disabled: busy,
              onClick: () => {
                void confirmAdd()
              },
            },
            picked.length > 0 ? `添加（${picked.length}）` : '添加',
          ),
        ],
      },
      candidates.length === 0
        ? h('div', { className: 'tp-select-empty' }, 'DSH 中的工作区均已添加，如需新增请先在 DSH 中创建工作区。')
        : h(
            'div',
            { className: 'tp-ws-picker' },
            h('input', {
              className: 'tp-input',
              value: query,
              placeholder: '搜索工作区名称或路径…',
              'aria-label': '搜索工作区',
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            }),
            h(
              'div',
              { className: 'tp-ws-picker-list' },
              shown.length === 0
                ? h('div', { className: 'tp-select-empty' }, '没有匹配的工作区')
                : shown.map((item) =>
                    h(
                      'label',
                      { key: item.workspaceId, className: 'tp-ws-picker-item' },
                      h('input', {
                        type: 'checkbox',
                        checked: picked.includes(item.workspaceId),
                        onChange: () => {
                          setError(null)
                          setPicked((prev) =>
                            prev.includes(item.workspaceId)
                              ? prev.filter((id) => id !== item.workspaceId)
                              : [...prev, item.workspaceId],
                          )
                        },
                      }),
                      h(
                        'span',
                        { className: 'tp-ws-picker-text' },
                        h('span', { className: 'tp-ws-picker-title' }, item.title),
                        item.path ? h('span', { className: 'tp-ws-picker-path' }, item.path) : null,
                      ),
                    ),
                  ),
            ),
            error ? h('div', { className: 'tp-field-err', role: 'alert' }, error) : null,
          ),
    )
  }

  /** 右上角工作区切换器：仅展示已登记的测试工作区，底部可从 DSH 工作区中手动添加，条目可移除（不删数据）。 */
  function WorkspaceSwitcher(props: { workspaces: HostWorkspacesState; compact?: boolean }): JSX.Element {
    const { items, staleIds, activeId, setActiveId, removeWorkspace } = props.workspaces
    const [open, setOpen] = useState(false)
    const [adding, setAdding] = useState(false)
    const wrapRef = React.useRef<HTMLDivElement | null>(null)
    const active = items.find((item) => item.workspaceId === activeId)
    useEffect(() => {
      if (!open) return
      const onDocClick = (event: MouseEvent): void => {
        if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false)
      }
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') setOpen(false)
      }
      document.addEventListener('mousedown', onDocClick)
      document.addEventListener('keydown', onKey)
      return () => {
        document.removeEventListener('mousedown', onDocClick)
        document.removeEventListener('keydown', onKey)
      }
    }, [open])

    const openAdd = (): void => {
      setOpen(false)
      setAdding(true)
    }
    useEffect(() => {
      if (typeof window === 'undefined') return undefined
      const onPrompt = (event: Event): void => {
        const mode = (event as CustomEvent<{ mode?: 'add' | 'select' }>).detail?.mode
        if (mode === 'select' && items.length > 0) {
          setAdding(false)
          setOpen(true)
        } else {
          setOpen(false)
          setAdding(true)
        }
      }
      window.addEventListener('tp:prompt-workspace', onPrompt)
      return () => window.removeEventListener('tp:prompt-workspace', onPrompt)
    }, [items.length])
    const remove = async (item: WorkspaceOption): Promise<void> => {
      const ok = await confirmDialog(
        `将「${item.title}」移出测试工作区列表？不会删除该工作区已有的测试数据，之后可重新添加。`,
        {
          title: '移除测试工作区',
          confirmLabel: '确认移除',
        },
      )
      if (!ok) return
      try {
        await removeWorkspace(item.workspaceId)
      } catch (err) {
        console.error('[dsh-testpilot] remove workspace failed:', err)
      }
    }

    const removeStale = async (id: string): Promise<void> => {
      const ok = await confirmDialog(`该工作区（${id}）在 DSH 中已不存在，确认从测试工作区列表中清理？`, {
        title: '清理失效工作区',
        confirmLabel: '确认清理',
      })
      if (!ok) return
      try {
        await removeWorkspace(id)
      } catch (err) {
        console.error('[dsh-testpilot] remove stale workspace failed:', err)
      }
    }

    const switchLabel = active ? active.title : items.length === 0 ? '请添加工作区' : '默认工作区'
    return h(
      'div',
      { className: 'tp-workspace-select', title: props.compact ? `当前工作区：${switchLabel}` : '切换当前项目工作区' },
      h(
        'div',
        { ref: wrapRef, className: 'tp-select-wrap' },
        h(
          'button',
          {
            type: 'button',
            className: `tp-select-trigger${props.compact ? ' tp-select-trigger-icon' : ''}`,
            'aria-label': props.compact ? `切换工作区（当前：${switchLabel}）` : '切换工作区',
            'aria-haspopup': 'listbox',
            'aria-expanded': open,
            title: props.compact ? `切换工作区（当前：${switchLabel}）` : undefined,
            onClick: () => setOpen((prev) => !prev),
          },
          props.compact
            ? h(
                'svg',
                { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                h('path', {
                  d: 'M2.2 5.2c0-.72.58-1.3 1.3-1.3h2.36l1.36 1.5h5.02c.72 0 1.3.58 1.3 1.3v5.05c0 .72-.58 1.3-1.3 1.3H3.5c-.72 0-1.3-.58-1.3-1.3V5.2z',
                  stroke: 'currentColor',
                  strokeWidth: 1.35,
                  strokeLinejoin: 'round',
                }),
              )
            : h('span', { className: 'tp-select-label' }, switchLabel),
          props.compact
            ? null
            : h(
                'svg',
                {
                  className: 'tp-select-chevron',
                  width: 14,
                  height: 14,
                  viewBox: '0 0 16 16',
                  fill: 'none',
                  'aria-hidden': 'true',
                },
                h('path', {
                  d: 'M4.5 6.5L8 10L11.5 6.5',
                  stroke: 'currentColor',
                  strokeWidth: 1.5,
                  strokeLinecap: 'round',
                  strokeLinejoin: 'round',
                }),
              ),
        ),
        open
          ? h(
              'div',
              { className: 'tp-select-menu', role: 'listbox', style: { minWidth: 280 } },
              items.length === 0 ? h('div', { className: 'tp-select-empty' }, '暂无测试工作区') : null,
              items.map((item) => {
                const isSelected = item.workspaceId === activeId
                const removable = !isSelected && items.length > 1
                return h(
                  'div',
                  { key: item.workspaceId, className: 'tp-ws-row' },
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'option',
                      'aria-selected': isSelected,
                      title: item.path ?? item.title,
                      className: `tp-select-option${isSelected ? ' tp-select-option-active' : ''}`,
                      style: { alignItems: 'center' },
                      onClick: () => {
                        setOpen(false)
                        setActiveId(item.workspaceId)
                      },
                    },
                    h(
                      'div',
                      {
                        style: {
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          gap: 2,
                          minWidth: 0,
                          flex: 1,
                        },
                      },
                      h('span', { className: 'tp-ellipsis', style: { maxWidth: '100%' } }, item.title),
                      item.path || item.createdAt
                        ? h(
                            'span',
                            {
                              className: 'tp-hint tp-text-sm tp-ellipsis',
                              style: { maxWidth: '100%', fontSize: 12, fontWeight: 400 },
                            },
                            [
                              item.path ? item.path.split('/').filter(Boolean).slice(-2).join('/') : '',
                              item.createdAt ? `创建于 ${String(item.createdAt).slice(0, 10)}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · '),
                          )
                        : null,
                    ),
                    isSelected
                      ? h(
                          'svg',
                          {
                            className: 'tp-select-check',
                            width: 14,
                            height: 14,
                            viewBox: '0 0 16 16',
                            fill: 'none',
                            'aria-hidden': 'true',
                          },
                          h('path', {
                            d: 'M3.5 8.5L6.5 11.5L12.5 5',
                            stroke: 'currentColor',
                            strokeWidth: 1.7,
                            strokeLinecap: 'round',
                            strokeLinejoin: 'round',
                          }),
                        )
                      : null,
                  ),
                  removable
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-ws-remove',
                          title: '移出测试工作区',
                          'aria-label': `移除工作区 ${item.title}`,
                          onClick: () => {
                            setOpen(false)
                            void remove(item)
                          },
                        },
                        h(
                          'svg',
                          { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                          h('path', {
                            d: 'M4 4l8 8M12 4l-8 8',
                            stroke: 'currentColor',
                            strokeWidth: 1.6,
                            strokeLinecap: 'round',
                          }),
                        ),
                      )
                    : null,
                )
              }),
              staleIds.map((id) =>
                h(
                  'div',
                  { key: `stale-${id}`, className: 'tp-ws-row tp-ws-row-stale' },
                  h(
                    'span',
                    { className: 'tp-select-option tp-ws-stale', title: 'DSH 中已不存在该工作区' },
                    h('span', { className: 'tp-ellipsis' }, id),
                    h('span', { className: 'tp-ws-stale-tag' }, '已失效'),
                  ),
                  items.length + staleIds.length > 1
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-ws-remove',
                          title: '清理失效工作区',
                          'aria-label': `清理失效工作区 ${id}`,
                          onClick: () => {
                            setOpen(false)
                            void removeStale(id)
                          },
                        },
                        h(
                          'svg',
                          { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                          h('path', {
                            d: 'M4 4l8 8M12 4l-8 8',
                            stroke: 'currentColor',
                            strokeWidth: 1.6,
                            strokeLinecap: 'round',
                          }),
                        ),
                      )
                    : null,
                ),
              ),
              h('div', { className: 'tp-ws-divider' }),
              h(
                'button',
                { type: 'button', className: 'tp-select-option tp-ws-add', onClick: openAdd },
                h(
                  'svg',
                  { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                  h('path', { d: 'M8 3v10M3 8h10', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
                ),
                h('span', null, '添加工作区'),
              ),
            )
          : null,
      ),
      adding ? h(AddWorkspaceModal, { workspaces: props.workspaces, onClose: () => setAdding(false) }) : null,
    )
  }

  /** 系统设置里的「测试工作区」登记管理：列表、添加、移除与失效清理，与右上角切换器共用同一份清单。 */
  function WorkspaceRegistrySection(): JSX.Element {
    const workspaces = useHostWorkspaces()
    const { items, staleIds, activeId, removeWorkspace } = workspaces
    const [adding, setAdding] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [pending, setPending] = useState<{ id: string; title: string; stale: boolean } | null>(null)
    const [busy, setBusy] = useState(false)
    const total = items.length + staleIds.length
    const doRemove = async (): Promise<void> => {
      if (!pending) return
      setBusy(true)
      try {
        setError(null)
        await removeWorkspace(pending.id)
        setPending(null)
      } catch (err) {
        setError(toErrorMessage(err))
        setPending(null)
      } finally {
        setBusy(false)
      }
    }
    const rows = [
      ...items.map((item) => ({ id: item.workspaceId, title: item.title, path: item.path, stale: false })),
      ...staleIds.map((id) => ({ id, title: id, path: undefined as string | undefined, stale: true })),
    ]
    return h(
      'div',
      { className: 'tp-tree-card tp-ws-registry' },
      h(
        'div',
        { className: 'tp-ws-registry-head' },
        h(
          'div',
          null,
          h('div', { className: 'tp-ws-registry-title' }, '测试工作区'),
          h(
            'div',
            { className: 'tp-hint' },
            '仅登记在此的 DSH 工作区会出现在主面板右上角的下拉框中，各工作区的测试数据相互隔离。',
          ),
        ),
        h(Button, { size: 'sm', onClick: () => setAdding(true) }, '添加工作区'),
      ),
      error ? h('div', { className: 'tp-field-err', role: 'alert' }, error) : null,
      rows.length === 0
        ? h('div', { className: 'tp-select-empty' }, '尚未登记测试工作区')
        : rows.map((row) =>
            h(
              'div',
              { key: row.id, className: `tp-ws-registry-row${row.stale ? ' tp-ws-registry-row-stale' : ''}` },
              h(
                'span',
                { className: 'tp-ws-picker-text' },
                h('span', { className: 'tp-ws-picker-title' }, row.title),
                row.path ? h('span', { className: 'tp-ws-picker-path' }, row.path) : null,
              ),
              row.id === activeId ? h('span', { className: 'tp-core-pill' }, '当前使用') : null,
              row.stale ? h('span', { className: 'tp-ws-stale-tag', style: { marginRight: 0 } }, '已失效') : null,
              row.id !== activeId && total > 1
                ? h(
                    Button,
                    { size: 'sm', onClick: () => setPending({ id: row.id, title: row.title, stale: row.stale }) },
                    row.stale ? '清理' : '移除',
                  )
                : null,
            ),
          ),
      adding ? h(AddWorkspaceModal, { workspaces, onClose: () => setAdding(false) }) : null,
      pending
        ? h(
            Modal,
            {
              title: pending.stale ? '清理失效工作区' : '移除测试工作区',
              onClose: () => setPending(null),
              footer: [
                h(
                  'button',
                  {
                    key: 'cancel',
                    type: 'button',
                    className: 'tp-btn',
                    disabled: busy,
                    onClick: () => setPending(null),
                  },
                  '取消',
                ),
                h(
                  'button',
                  {
                    key: 'ok',
                    type: 'button',
                    className: 'tp-btn tp-btn-danger',
                    disabled: busy,
                    onClick: () => {
                      void doRemove()
                    },
                  },
                  pending.stale ? '确认清理' : '确认移除',
                ),
              ],
            },
            h(
              'p',
              { className: 'tp-m-0 tp-text-base', style: { lineHeight: 1.7 } },
              pending.stale
                ? `该工作区（${pending.title}）在 DSH 中已不存在，确认从测试工作区列表中清理？`
                : `将「${pending.title}」移出测试工作区列表？不会删除该工作区已有的测试数据，之后可重新添加。`,
            ),
          )
        : null,
    )
  }

  return {
    AddWorkspaceModal,
    WorkspaceSwitcher,
    WorkspaceRegistrySection,
  }
}
