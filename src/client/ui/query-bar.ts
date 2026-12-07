/**
 * 统一列表查询条（QueryBar）与保存视图（ListViews）组件（#177）。
 */
import type React from 'react'
import type { QaSortState } from '../table.js'

export interface QueryFieldDef {
  key: string
  label: string
  options?: Array<{ value: string; label: string }>
}

export interface QueryCondition {
  field: string
  op: 'eq' | 'contains'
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
  QaButton: (props: any) => JSX.Element
  QaSelect: (props: any) => JSX.Element
  QaModal: (props: any) => JSX.Element
}) {
  const { React, h, useState, useEffect, call, QaButton, QaSelect, QaModal } = deps

  function readSessionState(pageKey: string): { search?: string; conditions?: QueryCondition[]; sort?: QaSortState | null } {
    try {
      if (typeof sessionStorage === 'undefined') return {}
      const raw = sessionStorage.getItem(`qa_query_${pageKey}`)
      return raw ? JSON.parse(raw) : {}
    } catch {
      return {}
    }
  }

  function writeSessionState(pageKey: string, state: { search: string; conditions: QueryCondition[]; sort: QaSortState | null }): void {
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(`qa_query_${pageKey}`, JSON.stringify(state))
    } catch {
      // ignore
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
    sort: QaSortState | null
    onSortChange: (next: QaSortState | null) => void
    totalCount: number
    onClearAll: () => void
    extra?: React.ReactNode
  }): JSX.Element {
    const [views, setViews] = useState<SavedListView[]>([])
    const [activeViewId, setActiveViewId] = useState('')
    const [addOpen, setAddOpen] = useState(false)
    const [draftField, setDraftField] = useState(props.fields[0]?.key ?? '')
    const [draftOp, setDraftOp] = useState<'eq' | 'contains'>('eq')
    const [draftVal, setDraftVal] = useState('')
    const [saveOpen, setSaveOpen] = useState(false)
    const [viewName, setViewName] = useState('')
    const [viewDefault, setViewDefault] = useState(false)
    const [saving, setSaving] = useState(false)

    const loadViews = async (): Promise<void> => {
      try {
        const res = await call(`/qa/api/views?pageKey=${encodeURIComponent(props.pageKey)}`)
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
        const res = await call('/qa/api/views', {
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
      await call(`/qa/api/views/${encodeURIComponent(activeViewId)}`, { method: 'DELETE' })
      setActiveViewId('')
      await loadViews()
    }

    const currentFieldDef = props.fields.find((f) => f.key === draftField) ?? props.fields[0]
    const hasActiveFilters = Boolean(props.search.trim()) || props.conditions.length > 0 || Boolean(props.sort)

    return h(
      'div',
      { className: 'qa-query-bar' },
      h(
        'div',
        { className: 'qa-query-row' },
        h('input', {
          className: 'qa-input qa-filter-search',
          value: props.search,
          placeholder: props.searchPlaceholder ?? '搜索关键字…',
          'aria-label': '搜索关键字',
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => props.onSearchChange(e.target.value),
        }),
        props.fields.length > 0
          ? h(QaButton, { size: 'sm', onClick: () => setAddOpen((v: boolean) => !v) }, addOpen ? '收起条件' : '+ 添加条件')
          : null,
        h(
          QaSelect,
          {
            className: 'qa-select',
            value: activeViewId,
            'aria-label': '保存视图',
            onChange: (e: React.ChangeEvent<HTMLSelectElement>) => applyView(e.target.value),
          },
          h('option', { value: '' }, '全部视图'),
          views.map((v) => h('option', { key: v.id, value: v.id }, v.isDefault ? `${v.name}（默认）` : v.name)),
        ),
        h(QaButton, { size: 'sm', onClick: () => setSaveOpen(true) }, '保存视图'),
        activeViewId ? h(QaButton, { size: 'sm', variant: 'danger', onClick: () => { void deleteActiveView() } }, '删视图') : null,
        hasActiveFilters
          ? h(QaButton, { size: 'sm', onClick: () => { setActiveViewId(''); props.onClearAll() } }, '清空筛选')
          : null,
        props.extra ?? null,
        h('span', { className: 'qa-hint', style: { marginLeft: 'auto' } }, `共 ${props.totalCount} 条`),
      ),
      addOpen && currentFieldDef
        ? h(
            'div',
            { className: 'qa-query-row' },
            h(
              QaSelect,
              {
                className: 'qa-select',
                value: currentFieldDef.key,
                'aria-label': '筛选字段',
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { setDraftField(e.target.value); setDraftVal('') },
              },
              props.fields.map((f) => h('option', { key: f.key, value: f.key }, f.label)),
            ),
            h(
              QaSelect,
              {
                className: 'qa-select',
                value: draftOp,
                'aria-label': '筛选操作符',
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setDraftOp(e.target.value === 'contains' ? 'contains' : 'eq'),
              },
              h('option', { value: 'eq' }, '等于'),
              h('option', { value: 'contains' }, '包含'),
            ),
            currentFieldDef.options && draftOp === 'eq'
              ? h(
                  QaSelect,
                  {
                    className: 'qa-select',
                    value: draftVal,
                    'aria-label': '筛选值',
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setDraftVal(e.target.value),
                  },
                  h('option', { value: '' }, '请选择…'),
                  currentFieldDef.options.map((opt) => h('option', { key: opt.value, value: opt.value }, opt.label)),
                )
              : h('input', {
                  className: 'qa-input',
                  value: draftVal,
                  placeholder: '输入条件值…',
                  'aria-label': '筛选值',
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraftVal(e.target.value),
                }),
            h(
              QaButton,
              {
                size: 'sm',
                variant: 'primary',
                disabled: !draftVal.trim(),
                onClick: () => {
                  if (!draftVal.trim()) return
                  props.onConditionsChange([...props.conditions, { field: currentFieldDef.key, op: draftOp, value: draftVal.trim() }])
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
            { className: 'qa-query-chips' },
            props.conditions.map((cond, idx) => {
              const fDef = props.fields.find((f) => f.key === cond.field)
              const optLabel = fDef?.options?.find((o) => o.value === cond.value)?.label ?? cond.value
              return h(
                'span',
                { key: `${cond.field}:${idx}`, className: 'qa-query-chip' },
                `${fDef?.label ?? cond.field} ${cond.op === 'eq' ? '=' : '包含'} ${optLabel}`,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'qa-query-chip-del',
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
            QaModal,
            {
              title: '保存筛选视图',
              description: '将当前关键字、组合条件与排序方式保存为快捷视图。',
              onClose: () => setSaveOpen(false),
              footer: h(
                React.Fragment,
                null,
                h(QaButton, { onClick: () => setSaveOpen(false) }, '取消'),
                h(QaButton, { variant: 'primary', disabled: !viewName.trim() || saving, onClick: () => { void saveView() } }, saving ? '保存中…' : '保存'),
              ),
            },
            h(
              'div',
              { className: 'qa-field' },
              h('label', null, '视图名称'),
              h('input', {
                className: 'qa-input',
                value: viewName,
                placeholder: '例如：高优先级待处理',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setViewName(e.target.value),
              }),
            ),
            h(
              'label',
              { className: 'qa-row', style: { gap: 6, alignItems: 'center', marginTop: 8, cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: viewDefault, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setViewDefault(e.target.checked) }),
              h('span', { className: 'qa-hint' }, '设为本页默认视图'),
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
    } else if (!text.toLowerCase().includes(cond.value.toLowerCase())) {
      return false
    }
  }
  return true
}

export function sortClientItems<T extends Record<string, any>>(items: T[], sort: QaSortState | null): T[] {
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
