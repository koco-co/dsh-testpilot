/**
 * 统一列表查询条（QueryBar）与保存视图（ListViews）组件（#177）。
 */
import type React from 'react'
import type { SortState } from '../table.js'

export interface QueryFieldDef {
  key: string
  label: string
  options?: Array<{ value: string; label: string }>
  /** 自定义输入的 HTML 类型；时间范围字段使用 datetime-local。 */
  inputType?: 'text' | 'datetime-local'
  /** 字段可用的操作符；未配置时沿用「等于 / 包含」的通用规则。 */
  operators?: Array<{ value: QueryOp; label: string }>
}

export type QueryOp = 'eq' | 'contains' | 'gte' | 'lte'

export interface QueryCondition {
  field: string
  op: QueryOp
  value: string
}

export interface SavedListView {
  id: string
  pageKey: string
  name: string
  queryJson: string
  sort: string
  isDefault: boolean
}

export function createQueryBar(deps: {
  React: typeof React
  h: typeof React.createElement
  useState: typeof React.useState
  useEffect: typeof React.useEffect
  call: (path: string, init?: RequestInit) => Promise<any>
  Button: (props: any) => JSX.Element
  Select: (props: any) => JSX.Element
  Modal: (props: any) => JSX.Element
}) {
  const { React, h, useState, useEffect, call, Button, Select, Modal } = deps

  function readSessionState(pageKey: string): {
    search?: string
    conditions?: QueryCondition[]
    sort?: SortState | null
  } {
    try {
      if (typeof sessionStorage === 'undefined') return {}
      const raw = sessionStorage.getItem(`query_${pageKey}`)
      return raw ? JSON.parse(raw) : {}
    } catch {
      return {}
    }
  }

  function writeSessionState(
    pageKey: string,
    state: { search: string; conditions: QueryCondition[]; sort: SortState | null },
  ): void {
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(`query_${pageKey}`, JSON.stringify(state))
    } catch {
      // sessionStorage 配额满或被禁用时降级为不持久化筛选条件
    }
  }

  function QueryBar(props: {
    pageKey: string
    search: string
    onSearchChange: (v: string) => void
    searchPlaceholder?: string
    fields: QueryFieldDef[]
    conditions: QueryCondition[]
    onConditionsChange: (next: QueryCondition[]) => void
    sort: SortState | null
    onSortChange: (next: SortState | null) => void
    totalCount: number
    onClearAll: () => void
    /** 页面在 QueryBar 之外清空全部条件时递增，让内部保存的 activeViewId 同步归零。 */
    resetSignal?: number
    extra?: React.ReactNode
  }): JSX.Element {
    const [views, setViews] = useState<SavedListView[]>([])
    const [activeViewId, setActiveViewId] = useState('')
    const [addOpen, setAddOpen] = useState(false)
    const [draftField, setDraftField] = useState(props.fields[0]?.key ?? '')
    const [draftOp, setDraftOp] = useState<QueryOp>('eq')
    const [draftVal, setDraftVal] = useState('')
    const [saveOpen, setSaveOpen] = useState(false)
    const [viewName, setViewName] = useState('')
    const [viewDefault, setViewDefault] = useState(false)
    const [saving, setSaving] = useState(false)

    const loadViews = async (): Promise<void> => {
      try {
        const res = await call(`/tp/api/views?pageKey=${encodeURIComponent(props.pageKey)}`)
        const list = Array.isArray(res?.items) ? (res.items as SavedListView[]) : []
        setViews(list)
        return
      } catch {
        // ignore if host unavailable in SSR smoke
      }
    }

    useEffect(() => {
      void loadViews()
      const saved = readSessionState(props.pageKey)
      if (typeof saved.search === 'string' && saved.search !== props.search) props.onSearchChange(saved.search)
      if (Array.isArray(saved.conditions) && saved.conditions.length > 0 && props.conditions.length === 0) {
        props.onConditionsChange(saved.conditions)
      }
      if (saved.sort && !props.sort) props.onSortChange(saved.sort)
    }, [props.pageKey])

    useEffect(() => {
      writeSessionState(props.pageKey, { search: props.search, conditions: props.conditions, sort: props.sort })
    }, [props.pageKey, props.search, props.conditions, props.sort])

    useEffect(() => {
      if (props.resetSignal) setActiveViewId('')
    }, [props.resetSignal])

    const applyView = (viewId: string): void => {
      setActiveViewId(viewId)
      if (!viewId) {
        props.onClearAll()
        return
      }
      const v = views.find((item) => item.id === viewId)
      if (!v) return
      try {
        const parsed = JSON.parse(v.queryJson || '{}')
        props.onSearchChange(typeof parsed.search === 'string' ? parsed.search : '')
        props.onConditionsChange(Array.isArray(parsed.conditions) ? parsed.conditions : [])
      } catch {
        props.onSearchChange('')
        props.onConditionsChange([])
      }
      if (v.sort && v.sort.includes(':')) {
        const [key, dir] = v.sort.split(':')
        props.onSortChange({ key, dir: dir === 'asc' ? 'asc' : 'desc' })
      } else {
        props.onSortChange(null)
      }
    }

    const saveView = async (): Promise<void> => {
      const name = viewName.trim()
      if (!name || saving) return
      setSaving(true)
      try {
        const sortStr = props.sort ? `${props.sort.key}:${props.sort.dir}` : ''
        const res = await call('/tp/api/views', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pageKey: props.pageKey,
            name,
            query: { search: props.search, conditions: props.conditions },
            sort: sortStr,
            isDefault: viewDefault,
          }),
        })
        if (res?.item) {
          await loadViews()
          setActiveViewId(res.item.id)
        }
        setSaveOpen(false)
        setViewName('')
        setViewDefault(false)
      } finally {
        setSaving(false)
      }
    }

    const deleteActiveView = async (): Promise<void> => {
      if (!activeViewId) return
      await call(`/tp/api/views/${encodeURIComponent(activeViewId)}`, { method: 'DELETE' })
      setActiveViewId('')
      await loadViews()
    }

    const currentFieldDef = props.fields.find((f) => f.key === draftField) ?? props.fields[0]
    const currentOps = currentFieldDef?.operators ?? [
      { value: 'eq' as const, label: '等于' },
      { value: 'contains' as const, label: '包含' },
    ]
    const hasActiveFilters = Boolean(props.search.trim()) || props.conditions.length > 0 || Boolean(props.sort)

    return h(
      'div',
      { className: 'tp-query-bar' },
      h(
        'div',
        { className: 'tp-query-row' },
        h('input', {
          className: 'tp-input tp-filter-search',
          value: props.search,
          placeholder: props.searchPlaceholder ?? '搜索关键字…',
          'aria-label': '搜索关键字',
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => props.onSearchChange(e.target.value),
        }),
        props.fields.length > 0
          ? h(Button, { size: 'sm', onClick: () => setAddOpen((v: boolean) => !v) }, addOpen ? '收起条件' : '添加条件')
          : null,
        h(
          Select,
          {
            className: 'tp-select',
            value: activeViewId,
            'aria-label': '保存视图',
            onChange: (e: React.ChangeEvent<HTMLSelectElement>) => applyView(e.target.value),
          },
          h('option', { value: '' }, '全部视图'),
          views.map((v) => h('option', { key: v.id, value: v.id }, v.isDefault ? `${v.name}（默认）` : v.name)),
        ),
        h(Button, { size: 'sm', onClick: () => setSaveOpen(true) }, '保存视图'),
        activeViewId
          ? h(
              Button,
              {
                size: 'sm',
                variant: 'danger',
                onClick: () => {
                  void deleteActiveView()
                },
              },
              '删视图',
            )
          : null,
        hasActiveFilters
          ? h(
              Button,
              {
                size: 'sm',
                onClick: () => {
                  setActiveViewId('')
                  props.onClearAll()
                },
              },
              '清空筛选',
            )
          : null,
        props.extra ?? null,
        h('span', { className: 'tp-hint tp-ml-auto' }, `共 ${props.totalCount} 条`),
      ),
      addOpen && currentFieldDef
        ? h(
            'div',
            { className: 'tp-query-row' },
            h(
              Select,
              {
                className: 'tp-select',
                value: currentFieldDef.key,
                'aria-label': '筛选字段',
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                  const nextField = props.fields.find((f) => f.key === e.target.value)
                  setDraftField(e.target.value)
                  setDraftOp(nextField?.operators?.[0]?.value ?? 'eq')
                  setDraftVal('')
                },
              },
              props.fields.map((f) => h('option', { key: f.key, value: f.key }, f.label)),
            ),
            h(
              Select,
              {
                className: 'tp-select',
                value: draftOp,
                'aria-label': '筛选操作符',
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setDraftOp(e.target.value as QueryOp),
              },
              currentOps.map((op) => h('option', { key: op.value, value: op.value }, op.label)),
            ),
            currentFieldDef.options && draftOp === 'eq'
              ? h(
                  Select,
                  {
                    className: 'tp-select',
                    value: draftVal,
                    'aria-label': '筛选值',
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setDraftVal(e.target.value),
                  },
                  h('option', { value: '' }, '请选择…'),
                  currentFieldDef.options.map((opt) => h('option', { key: opt.value, value: opt.value }, opt.label)),
                )
              : h('input', {
                  className: 'tp-input',
                  type: currentFieldDef.inputType ?? 'text',
                  value: draftVal,
                  placeholder: '输入条件值…',
                  'aria-label': '筛选值',
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraftVal(e.target.value),
                }),
            h(
              Button,
              {
                size: 'sm',
                variant: 'primary',
                disabled: !draftVal.trim(),
                onClick: () => {
                  if (!draftVal.trim()) return
                  props.onConditionsChange([
                    ...props.conditions,
                    { field: currentFieldDef.key, op: draftOp, value: draftVal.trim() },
                  ])
                  setDraftVal('')
                  setAddOpen(false)
                },
              },
              '应用条件',
            ),
          )
        : null,
      props.conditions.length > 0
        ? h(
            'div',
            { className: 'tp-query-chips' },
            props.conditions.map((cond, idx) => {
              const fDef = props.fields.find((f) => f.key === cond.field)
              const optLabel = fDef?.options?.find((o) => o.value === cond.value)?.label ?? cond.value
              const opLabel =
                fDef?.operators?.find((op) => op.value === cond.op)?.label ??
                (cond.op === 'eq' ? '=' : cond.op === 'contains' ? '包含' : cond.op === 'gte' ? '≥' : '≤')
              return h(
                'span',
                { key: `${cond.field}:${idx}`, className: 'tp-query-chip' },
                `${fDef?.label ?? cond.field} ${opLabel} ${optLabel}`,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-query-chip-del',
                    'aria-label': '移除条件',
                    onClick: () => props.onConditionsChange(props.conditions.filter((_, i) => i !== idx)),
                  },
                  '×',
                ),
              )
            }),
          )
        : null,
      saveOpen
        ? h(
            Modal,
            {
              title: '保存筛选视图',
              description: '将当前关键字、组合条件与排序方式保存为快捷视图。',
              onClose: () => setSaveOpen(false),
              footer: h(
                React.Fragment,
                null,
                h(Button, { onClick: () => setSaveOpen(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: !viewName.trim() || saving,
                    onClick: () => {
                      void saveView()
                    },
                  },
                  saving ? '保存中…' : '保存',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-field' },
              h('label', null, '视图名称'),
              h('input', {
                className: 'tp-input',
                value: viewName,
                placeholder: '例如：高优先级待处理',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setViewName(e.target.value),
              }),
            ),
            h(
              'label',
              { className: 'tp-row tp-gap-1 tp-items-center tp-mt-2 tp-cursor-pointer' },
              h('input', {
                type: 'checkbox',
                checked: viewDefault,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setViewDefault(e.target.checked),
              }),
              h('span', { className: 'tp-hint' }, '设为本页默认视图'),
            ),
          )
        : null,
    )
  }

  return { QueryBar }
}

export function matchesQueryConditions<T extends Record<string, any>>(item: T, conditions: QueryCondition[]): boolean {
  for (const cond of conditions) {
    const raw = item[cond.field]
    const text = raw === null || raw === undefined ? '' : String(raw)
    if (cond.op === 'eq') {
      if (text !== cond.value) return false
    } else if (cond.op === 'gte') {
      if (text < cond.value) return false
    } else if (cond.op === 'lte') {
      if (text > cond.value) return false
    } else if (!text.toLowerCase().includes(cond.value.toLowerCase())) {
      return false
    }
  }
  return true
}

export function sortClientItems<T extends Record<string, any>>(items: T[], sort: SortState | null): T[] {
  if (!sort) return items
  const factor = sort.dir === 'asc' ? 1 : -1
  return [...items].sort((a, b) => {
    const av = a[sort.key]
    const bv = b[sort.key]
    if (av === bv) return 0
    if (av === undefined || av === null) return 1
    if (bv === undefined || bv === null) return -1
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * factor
    return String(av).localeCompare(String(bv)) * factor
  })
}
