/**
 * 功能测试用例视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { QaSortState } from '../../table.js'
import { matchesQueryConditions, sortClientItems, type QueryCondition } from '../../ui/query-bar.js'
import { KIND_LABEL } from '../../workbench-config.js'
import type { CaseItem } from './types.js'

export function createCasesSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    Badge,
    QaSelect,
    QaTableFrame,
    QueryBar,
    ErrorBanner,
    Empty,
    Field,
  } = kit

  function CasesTab(): JSX.Element {
    const [searchQuery, setSearchQuery] = useState('')
    const [conditions, setConditions] = useState<QueryCondition[]>([])
    const [sort, setSort] = useState<QaSortState | null>(null)
    const list = useLoad<{ items: CaseItem[] }>(() => call('/qa/api/cases'), [])
    const modules = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/qa/api/function-modules'), [])
    const [picked, setPicked] = useState<Record<string, boolean>>({})
    const [openForm, setOpenForm] = useState(false)
    const [title, setTitle] = useState('')
    const [kind, setKind] = useState('manual')
    const [priority, setPriority] = useState('P2')
    const [moduleId, setModuleId] = useState('')
    const [stepsText, setStepsText] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const assignModule = async (id: string, value: string): Promise<void> => {
      try {
        await call(`/qa/api/cases/${id}`, { method: 'PATCH', body: JSON.stringify({ moduleId: value === '' ? null : value }) })
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        const steps = stepsText
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
        await call('/qa/api/cases', { method: 'POST', body: JSON.stringify({ title, kind, priority, steps, moduleId: moduleId === '' ? null : moduleId }) })
        setTitle('')
        setStepsText('')
        setOpenForm(false)
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    const confirm = async (id: string): Promise<void> => {
      try {
        await call(`/qa/api/cases/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const bulkUpdate = async (status: 'confirmed' | 'deprecated'): Promise<void> => {
      const ids = Object.keys(picked).filter((id) => picked[id])
      if (ids.length === 0) return
      try {
        await call('/qa/api/cases/bulk', { method: 'PATCH', body: JSON.stringify({ ids, status }) })
        setPicked({})
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const rawItems = list.data?.items ?? []
    const kw = searchQuery.trim().toLowerCase()
    const items = sortClientItems(
      rawItems
        .filter((item) => !kw || item.id.toLowerCase().includes(kw) || item.title.toLowerCase().includes(kw))
        .filter((item) => matchesQueryConditions(item, conditions)),
      sort,
    )
    return h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, `测试用例（${items.length}）`),
          h(
            'div',
            { className: 'qa-row', style: { gap: 6 } },
            Object.values(picked).some(Boolean) ? h('button', { className: 'qa-btn', onClick: () => { void bulkUpdate('confirmed') } }, `批量确认（${Object.values(picked).filter(Boolean).length}）`) : null,
            h('button', { className: `qa-btn${openForm ? '' : ' qa-btn-primary'}`, onClick: () => setOpenForm((v) => !v) }, openForm ? '收起' : '新建用例'),
          ),
        ),
        h(QueryBar, {
          pageKey: 'functional-cases',
          search: searchQuery,
          onSearchChange: setSearchQuery,
          searchPlaceholder: '搜索用例编号或标题…',
          fields: [
            { key: 'status', label: '状态', options: [{ value: 'draft', label: '草稿' }, { value: 'confirmed', label: '已确认' }] },
            { key: 'priority', label: '优先级', options: [{ value: 'P0', label: 'P0' }, { value: 'P1', label: 'P1' }, { value: 'P2', label: 'P2' }, { value: 'P3', label: 'P3' }] },
            { key: 'kind', label: '类型', options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })) },
          ],
          conditions,
          onConditionsChange: setConditions,
          sort,
          onSortChange: setSort,
          totalCount: items.length,
          onClearAll: () => { setSearchQuery(''); setConditions([]); setSort(null) },
        }),
        items.length > 0
          ? h(
              QaTableFrame,
              {
                tableId: 'functional-cases',
                className: 'qa-table',
                sort,
                onSortChange: setSort,
                columns: [
                  { label: '', width: '4%', compact: true },
                  { label: '编号', width: '10%', compact: true, sortable: true, sortKey: 'id' },
                  { label: '标题', width: '28%', sortable: true, sortKey: 'title' },
                  { label: '所属模块', width: '18%' },
                  { label: '类型', width: '10%', compact: true },
                  { label: '优先级', width: '8%', compact: true, sortable: true, sortKey: 'priority' },
                  { label: '状态', width: '10%', compact: true, sortable: true, sortKey: 'status' },
                  { label: '操作', width: '12%', align: 'center' },
                ],
              },
              h(
                'tbody',
                null,
                items.map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', null, h('input', { type: 'checkbox', checked: picked[item.id] === true, 'aria-label': `选择用例 ${item.id}`, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPicked((prev) => ({ ...prev, [item.id]: event.target.checked })) })),
                    h('td', { className: 'qa-mono' }, item.id),
                    h(
                      'td',
                      null,
                      item.title,
                      item.interfaceId ? h('span', { className: 'qa-mono' }, `来源接口 ${item.interfaceId}`) : null,
                      h('div', { className: 'qa-hint' }, item.steps.length > 0 ? `${item.steps.length} 个步骤` : '无步骤'),
                    ),
                    h('td', null, h(QaSelect, { className: 'qa-select', style: { minWidth: 150 }, value: item.moduleId ?? '', 'aria-label': `设置 ${item.id} 所属模块`, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { void assignModule(item.id, event.target.value) } }, h('option', { value: '' }, '未归属'), (modules.data?.items ?? []).map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.id} ${mod.name}`)))),
                    h('td', null, KIND_LABEL[item.kind] ?? item.kind),
                    h('td', null, item.priority),
                    h('td', null, h(Badge, { status: item.status })),
                    h('td', null, item.status === 'draft' ? h('button', { className: 'qa-btn', onClick: () => confirm(item.id) }, '确认') : h('span', { className: 'qa-hint' }, '已生效')),
                  ),
                ),
              ),
            )
          : h(Empty, { text: '还没有功能测试用例', hint: '可以手工新建用例，或结合已有测试点在测试模式中让 AI 批量生成草稿。' }),
        openForm
          ? h(
              'form',
              { className: 'qa-form', onSubmit: submit },
              h(Field, { label: '标题' }, h('input', { value: title, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value), placeholder: '例如：错误密码登录返回 401 且不泄露账号存在性', required: true })),
              h(
                'div',
                { className: 'qa-row' },
                h(Field, { label: '类型' }, h(QaSelect, { value: kind, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setKind(e.target.value) }, Object.entries(KIND_LABEL).map(([value, label]) => h('option', { key: value, value }, label)))),
                h(Field, { label: '优先级' }, h(QaSelect, { value: priority, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setPriority(e.target.value) }, ['P0', 'P1', 'P2', 'P3'].map((value) => h('option', { key: value, value }, value)))),
              ),
              h(Field, { label: '所属功能模块（可选）' }, h(QaSelect, { value: moduleId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setModuleId(e.target.value) }, h('option', { value: '' }, '未归属'), (modules.data?.items ?? []).map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.id} ${mod.name}`)))),
              h(Field, { label: '步骤（每行一步）' }, h('textarea', { value: stepsText, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setStepsText(e.target.value), placeholder: '打开登录页\n输入错误密码\n点击登录\n断言提示“用户名或密码错误”' })),
              h('div', { className: 'qa-form-actions' }, h('button', { type: 'button', className: 'qa-btn', onClick: () => setOpenForm(false) }, '取消'), h('button', { type: 'submit', className: 'qa-btn qa-btn-primary', disabled: busy }, busy ? '保存中…' : '保存草稿')),
            )
          : null,
      ),
    )
  }

  // ---------------------------------------------------------------------
  // 测试管理：功能需求 / 业务规则 / 功能测试用例（M2，新增数据模型）
  // ---------------------------------------------------------------------


  return { CasesTab }
}
