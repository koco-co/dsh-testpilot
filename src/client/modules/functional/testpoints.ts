/**
 * 测试点视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { CATEGORY_LABEL } from '../../workbench-config.js'
import type { TpItem } from './types.js'
import { createGenerationBanner, GENERATION_META, type GenerationFilterState } from '../../summary.js'
import { toErrorMessage } from '../../../shared/utils.js'

export function createTestpointsSection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    usePageAction,
    Badge,
    Select,
    ErrorBanner,
    Empty,
    Field,
    Pager,
    usePaged,
  } = kit

  const { GenerationBanner } = createGenerationBanner(kit)

  function TestPointsTab(): JSX.Element {
    const list = useLoad<{ items: TpItem[] }>(() => call('/tp/api/testpoints'), [])
    const modules = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/function-modules'), [])
    const docs = useLoad<{ items: Array<{ id: string; title: string }> }>(() => call('/tp/api/docs'), [])
    const [picked, setPicked] = useState<Record<string, boolean>>({})
    const [draftOnly, setDraftOnly] = useState(false)
    const [genFilter, setGenFilter] = useState<GenerationFilterState | null>(null)
    usePageAction<GenerationFilterState>(GENERATION_META.point.action, (payload) => {
      if (payload && Array.isArray(payload.ids)) {
        setDraftOnly(false)
        setGenFilter(payload)
      }
    })
    const bulkUpdate = async (status: 'confirmed' | 'deprecated'): Promise<void> => {
      const ids = Object.keys(picked).filter((id) => picked[id])
      if (ids.length === 0) return
      try {
        await call('/tp/api/testpoints/bulk', { method: 'PATCH', body: JSON.stringify({ ids, status }) })
        setPicked({})
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }
    const [openForm, setOpenForm] = useState(false)
    const [title, setTitle] = useState('')
    const [category, setCategory] = useState('functional')
    const [priority, setPriority] = useState('P2')
    const [description, setDescription] = useState('')
    const [moduleId, setModuleId] = useState('')
    const [docId, setDocId] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const assignModule = async (id: string, value: string): Promise<void> => {
      const current = (list.data?.items ?? []).find((item) => item.id === id)
      try {
        await call(`/tp/api/testpoints/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            moduleId: value === '' ? null : value,
            ...(typeof current?.version === 'number' ? { expectedVersion: current.version } : {}),
          }),
        })
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      }
    }

    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/testpoints', { method: 'POST', body: JSON.stringify({ title, category, priority, description, moduleId: moduleId === '' ? null : moduleId, docId: docId === '' ? null : docId }) })
        setTitle('')
        setDescription('')
        setOpenForm(false)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const confirmNoUpdate = async (id: string): Promise<void> => {
      setError(null)
      try {
        const cred = (await call('/tp/api/credentials/issue', {
          method: 'POST',
          body: JSON.stringify({ kind: 'l2_onetime', action: 'testpoint_confirm_no_update', targetId: id }),
        })) as { credential?: { id: string } }
        await call(`/tp/api/testpoints/${encodeURIComponent(id)}/confirm-no-update`, {
          method: 'POST',
          body: JSON.stringify({ credentialId: cred.credential?.id }),
        })
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const confirm = async (id: string): Promise<void> => {
      const current = (list.data?.items ?? []).find((item) => item.id === id)
      try {
        await call(`/tp/api/testpoints/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'confirmed',
            ...(typeof current?.version === 'number' ? { expectedVersion: current.version } : {}),
          }),
        })
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      }
    }

    const allItems = list.data?.items ?? []
    const genIdSet = genFilter ? new Set(genFilter.ids) : null
    const items = allItems.filter((item) => {
      if (genIdSet && !genIdSet.has(item.id)) return false
      if (genFilter?.mode === 'pending' && item.status !== 'draft') return false
      if (genFilter?.mode === 'confirmed' && item.status === 'draft') return false
      if (!genFilter && draftOnly && item.status !== 'draft') return false
      return true
    })
    const pagedItems = usePaged(items)
    return h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
      h(ErrorBanner, { error: list.error ?? error }),
      h(GenerationBanner, {
        kind: 'point',
        activeFilter: genFilter,
        onFilter: (next) => {
          setGenFilter(next)
          if (next) setDraftOnly(false)
        },
        onShowDrafts: () => setDraftOnly(true),
        onConfirmed: () => {
          setPicked({})
          list.reload()
        },
      }),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `测试点（${items.length}${draftOnly || genFilter ? `/${allItems.length}` : ''}）`),
          h(
            'div',
            { className: 'tp-row', style: { gap: 6, alignItems: 'center' } },
            genFilter
              ? h(
                  'span',
                  { className: 'tp-filter-chip' },
                  `仅看本轮${genFilter.mode === 'pending' ? '待确认' : genFilter.mode === 'confirmed' ? '已确认' : ''}（${items.length} 条）`,
                  h('button', { type: 'button', className: 'tp-filter-chip-close', 'aria-label': '清除本轮筛选', onClick: () => setGenFilter(null) }, '×'),
                )
              : null,
            h(
              'label',
              { className: 'tp-check-inline' },
              h('input', { type: 'checkbox', checked: draftOnly, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraftOnly(event.target.checked) }),
              h('span', null, '只看待确认'),
            ),
            Object.values(picked).some(Boolean) ? h('button', { className: 'tp-btn', onClick: () => { void bulkUpdate('confirmed') } }, `批量确认（${Object.values(picked).filter(Boolean).length}）`) : null,
            h('button', { className: `tp-btn${openForm ? '' : ' tp-btn-primary'}`, onClick: () => setOpenForm((v) => !v) }, openForm ? '收起' : '新建测试点'),
          ),
        ),
        items.length > 0
          ? h(
              'table',
              // 测试点表列较少：显式声明「分类」为可折叠列，窄屏下优先让编号/标题/状态保持完整。
              { className: 'tp-table', 'data-optional-cols': '分类' },
              h('thead', null, h('tr', null, h('th', null, ''), h('th', null, '编号'), h('th', null, '标题'), h('th', null, '所属模块'), h('th', null, '分类'), h('th', null, '优先级'), h('th', null, '状态'), h('th', null, '操作'))),
              h(
                'tbody',
                null,
                pagedItems.items.map((tp) =>
                  h(
                    'tr',
                    { key: tp.id },
                    h('td', null, h('input', { type: 'checkbox', checked: picked[tp.id] === true, 'aria-label': `选择测试点 ${tp.id}`, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPicked((prev) => ({ ...prev, [tp.id]: event.target.checked })) })),
                    h('td', { className: 'tp-mono' }, tp.id),
                    h('td', null, tp.title, tp.description ? h('div', { className: 'tp-hint' }, tp.description.slice(0, 60)) : null, tp.docId ? h('div', { className: 'tp-hint tp-mono' }, `来源 ${tp.docId}`) : null),
                    h('td', null, h(Select, { className: 'tp-select', style: { minWidth: 150 }, value: tp.moduleId ?? '', 'aria-label': `设置 ${tp.id} 所属模块`, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { void assignModule(tp.id, event.target.value) } }, h('option', { value: '' }, '未归属'), (modules.data?.items ?? []).map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.id} ${mod.name}`)))),
                    h('td', null, CATEGORY_LABEL[tp.category] ?? tp.category),
                    h('td', null, tp.priority),
                    h('td', null,
                      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
                        h(Badge, { status: tp.status }),
                        tp.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber', title: '上游需求已修订，暂禁作为新用例生成或预评审依据' }, '待更新') : null,
                      ),
                    ),
                    h('td', null,
                      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
                        tp.pendingUpdate
                          ? h('button', { className: 'tp-btn tp-btn-sm', onClick: () => { void confirmNoUpdate(tp.id) } }, '确认无需修订')
                          : null,
                        tp.status === 'draft' ? h('button', { className: 'tp-btn', onClick: () => confirm(tp.id) }, '确认') : !tp.pendingUpdate ? h('span', { className: 'tp-hint' }, '已生效') : null,
                      ),
                    ),
                  ),
                ),
              ),
            )
          : h(Empty, { text: '还没有测试点', hint: '可以手工新建测试点，或在「快速开始」一键让 AI 从需求文档拆解草稿。' }),
        items.length > 0 ? h(Pager, { page: pagedItems.page, total: items.length, onPage: pagedItems.setPage }) : null,
        openForm
          ? h(
              'form',
              { className: 'tp-form', onSubmit: submit },
              h(Field, { label: '标题' }, h('input', { value: title, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value), placeholder: '例如：登录接口在错误密码时返回 401', required: true })),
              h(
                'div',
                { className: 'tp-row' },
                h(Field, { label: '分类' }, h(Select, { value: category, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setCategory(e.target.value) }, Object.entries(CATEGORY_LABEL).map(([value, label]) => h('option', { key: value, value }, label)))),
                h(Field, { label: '优先级' }, h(Select, { value: priority, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setPriority(e.target.value) }, ['P0', 'P1', 'P2', 'P3'].map((value) => h('option', { key: value, value }, value)))),
              ),
              h(
                'div',
                { className: 'tp-row' },
                h(Field, { label: '所属功能模块（可选）' }, h(Select, { value: moduleId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setModuleId(e.target.value) }, h('option', { value: '' }, '未归属'), (modules.data?.items ?? []).map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.id} ${mod.name}`)))),
                h(Field, { label: '来源文档（可选）' }, h(Select, { value: docId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setDocId(e.target.value) }, h('option', { value: '' }, '不关联'), (docs.data?.items ?? []).map((doc) => h('option', { key: doc.id, value: doc.id }, `${doc.id} ${doc.title}`)))),
              ),
              h(Field, { label: '说明（可选）' }, h('textarea', { value: description, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value), placeholder: '业务规则 / 边界条件 / 预期结果…' })),
              h('div', { className: 'tp-form-actions' }, h('button', { type: 'button', className: 'tp-btn', onClick: () => setOpenForm(false) }, '取消'), h('button', { type: 'submit', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存草稿')),
            )
          : null,
      ),
    )
  }


  return { TestPointsTab }
}
