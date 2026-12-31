/** 接口自动化：接口测试规范（A17）。 */
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { toErrorMessage } from '../../../shared/utils.js'

type SpecCategory = 'response_status' | 'assertions' | 'auth_dependency' | 'signing_encryption' | 'general_business'
type SpecStatus = 'draft' | 'published' | 'superseded'

interface SpecSourceRef {
  kind: 'doc' | 'experience' | 'rule'
  id: string
  title: string
  excerpt: string
}

interface ApiSpecItem {
  id: string
  projectId: string
  lineage: string
  title: string
  category: SpecCategory
  content: string
  scope: string
  status: SpecStatus
  source: 'manual' | 'knowledge'
  sourceRefs: SpecSourceRef[]
  publishedAt: string | null
  supersededAt: string | null
  createdAt: string
  updatedAt: string
  createdBy: 'human' | 'ai'
  version: number
}

interface InventoryCandidate {
  title: string
  category: SpecCategory
  content: string
  source: 'knowledge'
  sourceRefs: SpecSourceRef[]
}

interface InventoryData {
  candidates: InventoryCandidate[]
  scanned: { docs: number; experiences: number; rules: number }
}

interface ApplicableItem extends ApiSpecItem {
  applicable: boolean
  reason: string
}

interface ApplicableData {
  module: string
  items: ApplicableItem[]
  applicableCount: number
}

const CATEGORIES: SpecCategory[] = [
  'response_status',
  'assertions',
  'auth_dependency',
  'signing_encryption',
  'general_business',
]

const CATEGORY_LABELS: Record<SpecCategory, string> = {
  response_status: '响应与状态码',
  assertions: '断言约定',
  auth_dependency: '认证与依赖',
  signing_encryption: '签名与加密',
  general_business: '通用业务约定',
}

const STATUS_LABELS: Record<SpecStatus, string> = {
  draft: '待发布草稿',
  published: '已发布生效',
  superseded: '已取代历史',
}

const STATUS_TONE: Record<SpecStatus, string> = {
  draft: 'tp-pill-amber',
  published: 'tp-pill-green',
  superseded: 'tp-pill-gray',
}

type EditorState =
  { mode: 'create' } | { mode: 'edit'; item: ApiSpecItem } | { mode: 'new_version'; item: ApiSpecItem } | null

export function createSpecsSection(kit: ClientKit) {
  const {
    h,
    React,
    call,
    useState,
    useEffect,
    useLoad,
    RowActions,
    Select,
    Modal,
    Field,
    Empty,
    ErrorBanner,
    showToast,
    confirmDialog,
    formatDate,
  } = kit

  function ApiSpecsPage(): JSX.Element {
    const list = useLoad<{ items: ApiSpecItem[] }>(() => call('/tp/api/api-specs'), [])
    const apiList = useLoad<{ items: Array<{ module?: string }> }>(() => call('/tp/api/interfaces?limit=1000'), [])
    const [query, setQuery] = useState('')
    const [category, setCategory] = useState<'all' | SpecCategory>('all')
    const [statusFilter, setStatusFilter] = useState<'all' | SpecStatus>('all')
    const [specError, setSpecError] = useState<string | null>(null)

    const [editor, setEditor] = useState<EditorState>(null)
    const [editTitle, setEditTitle] = useState('')
    const [editCategory, setEditCategory] = useState<SpecCategory>('response_status')
    const [editContent, setEditContent] = useState('')
    const [editScope, setEditScope] = useState('')
    const [editBusy, setEditBusy] = useState(false)
    const [editError, setEditError] = useState<string | null>(null)

    const [versions, setVersions] = useState<{ item: ApiSpecItem; rows: ApiSpecItem[] } | null>(null)
    const [versionsBusy, setVersionsBusy] = useState(false)

    const [inventoryOpen, setInventoryOpen] = useState(false)
    const [inventoryData, setInventoryData] = useState<InventoryData | null>(null)
    const [inventoryBusy, setInventoryBusy] = useState(false)
    const [inventoryError, setInventoryError] = useState<string | null>(null)
    const [adoptingIndex, setAdoptingIndex] = useState<number | null>(null)

    const [previewOpen, setPreviewOpen] = useState(false)
    const [previewModule, setPreviewModule] = useState('')
    const [previewData, setPreviewData] = useState<ApplicableData | null>(null)
    const [previewBusy, setPreviewBusy] = useState(false)
    const [previewError, setPreviewError] = useState<string | null>(null)

    const allItems = list.data?.items ?? []
    const moduleOptions = Array.from(
      new Set((apiList.data?.items ?? []).map((item) => String(item.module ?? '').trim()).filter(Boolean)),
    ).sort((a, b) => a.localeCompare(b))

    const stats = {
      total: allItems.length,
      published: allItems.filter((item) => item.status === 'published').length,
      draft: allItems.filter((item) => item.status === 'draft').length,
      knowledge: allItems.filter((item) => item.source === 'knowledge').length,
    }
    const categoryCounts = Object.fromEntries(
      CATEGORIES.map((key) => [key, allItems.filter((item) => item.category === key).length]),
    ) as Record<SpecCategory, number>
    const keyword = query.trim().toLowerCase()
    const filtered = allItems.filter((item) => {
      if (category !== 'all' && item.category !== category) return false
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (!keyword) return true
      return `${item.id}\n${item.title}\n${item.content}\n${item.scope}`.toLowerCase().includes(keyword)
    })

    const openCreate = (): void => {
      setEditor({ mode: 'create' })
      setEditTitle('')
      setEditCategory(category === 'all' ? 'response_status' : category)
      setEditContent('')
      setEditScope('')
      setEditError(null)
    }
    const openEdit = (item: ApiSpecItem): void => {
      setEditor({ mode: 'edit', item })
      setEditTitle(item.title)
      setEditCategory(item.category)
      setEditContent(item.content)
      setEditScope(item.scope)
      setEditError(null)
    }
    const openNewVersion = (item: ApiSpecItem): void => {
      setEditor({ mode: 'new_version', item })
      setEditTitle(item.title)
      setEditCategory(item.category)
      setEditContent(item.content)
      setEditScope(item.scope)
      setEditError(null)
    }
    const submitEditor = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!editor) return
      if (!editTitle.trim()) {
        setEditError('请填写规范名称')
        return
      }
      if (!editContent.trim()) {
        setEditError('请填写规范内容')
        return
      }
      setEditBusy(true)
      setEditError(null)
      try {
        const payload = {
          title: editTitle.trim(),
          category: editCategory,
          content: editContent.trim(),
          scope: editScope.trim(),
        }
        if (editor.mode === 'create') {
          const created = await call<{ item: ApiSpecItem }>('/tp/api/api-specs', {
            method: 'POST',
            body: JSON.stringify(payload),
          })
          showToast.success(`已创建接口测试规范草稿 ${created.item.id}`)
        } else if (editor.mode === 'edit') {
          await call(`/tp/api/api-specs/${editor.item.id}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
          showToast.success(`已保存接口测试规范 ${editor.item.id}`)
        } else {
          const created = await call<{ item: ApiSpecItem }>(`/tp/api/api-specs/${editor.item.id}/new-version`, {
            method: 'POST',
            body: JSON.stringify(payload),
          })
          showToast.success(`已创建新版本草稿 ${created.item.id}（v${created.item.version}）`)
        }
        setEditor(null)
        await list.reload()
      } catch (err) {
        setEditError(toErrorMessage(err))
      } finally {
        setEditBusy(false)
      }
    }
    const publishSpec = async (item: ApiSpecItem): Promise<void> => {
      const confirmed = await confirmDialog(
        `确认发布接口测试规范「${item.title}」（${item.id} v${item.version}）吗？发布后不可直接修改，后续调整需创建新版本草稿。`,
        { title: '发布接口测试规范', confirmLabel: '确认发布' },
      )
      if (!confirmed) return
      setSpecError(null)
      try {
        const result = await call<{ item: ApiSpecItem; superseded: string[] }>(`/tp/api/api-specs/${item.id}/publish`, {
          method: 'POST',
          body: '{}',
        })
        showToast.success(
          result.superseded.length > 0
            ? `已发布 ${result.item.id} v${result.item.version}，并取代旧版本 ${result.superseded.join('、')}`
            : `已发布 ${result.item.id} v${result.item.version}`,
        )
        await list.reload()
      } catch (err) {
        setSpecError(toErrorMessage(err))
      }
    }
    const removeSpec = async (item: ApiSpecItem): Promise<void> => {
      const confirmed = await confirmDialog(
        `确认删除接口测试规范草稿「${item.title}」（${item.id}）吗？删除后不可恢复。`,
        {
          title: '删除接口测试规范草稿',
          confirmLabel: '删除',
          danger: true,
        },
      )
      if (!confirmed) return
      setSpecError(null)
      try {
        await call(`/tp/api/api-specs/${item.id}`, { method: 'DELETE' })
        showToast.success(`已删除草稿 ${item.id}`)
        await list.reload()
      } catch (err) {
        setSpecError(toErrorMessage(err))
      }
    }
    const openVersions = async (item: ApiSpecItem): Promise<void> => {
      setVersionsBusy(true)
      setSpecError(null)
      try {
        const detail = await call<{ item: ApiSpecItem; versions: ApiSpecItem[] }>(`/tp/api/api-specs/${item.id}`)
        setVersions({ item: detail.item, rows: detail.versions })
      } catch (err) {
        setSpecError(toErrorMessage(err))
      } finally {
        setVersionsBusy(false)
      }
    }
    const loadInventory = async (): Promise<void> => {
      setInventoryBusy(true)
      setInventoryError(null)
      try {
        const data = await call<InventoryData>('/tp/api/api-specs/inventory')
        setInventoryData(data)
      } catch (err) {
        setInventoryError(toErrorMessage(err))
      } finally {
        setInventoryBusy(false)
      }
    }
    const openInventory = (): void => {
      setInventoryOpen(true)
      setInventoryData(null)
      void loadInventory()
    }
    const adoptCandidate = async (candidate: InventoryCandidate, index: number): Promise<void> => {
      setAdoptingIndex(index)
      setInventoryError(null)
      try {
        const created = await call<{ item: ApiSpecItem }>('/tp/api/api-specs', {
          method: 'POST',
          body: JSON.stringify({
            title: candidate.title,
            category: candidate.category,
            content: candidate.content,
            scope: '',
            source: 'knowledge',
            sourceRefs: candidate.sourceRefs,
          }),
        })
        showToast.success(`已引入为待发布草稿 ${created.item.id}，请确认内容后发布`)
        setInventoryOpen(false)
        await list.reload()
      } catch (err) {
        setInventoryError(toErrorMessage(err))
      } finally {
        setAdoptingIndex(null)
      }
    }
    const loadPreview = async (module: string): Promise<void> => {
      setPreviewBusy(true)
      setPreviewError(null)
      try {
        const data = await call<ApplicableData>(`/tp/api/api-specs/applicable?module=${encodeURIComponent(module)}`)
        setPreviewData(data)
      } catch (err) {
        setPreviewError(toErrorMessage(err))
      } finally {
        setPreviewBusy(false)
      }
    }
    const openPreview = (): void => {
      setPreviewOpen(true)
      setPreviewData(null)
      void loadPreview(previewModule)
    }
    const copySpec = async (item: ApiSpecItem): Promise<void> => {
      const ok = await copyText(item.content)
      if (ok) showToast.success('已复制规范内容')
      else showToast.error('复制失败，请检查剪贴板权限')
    }

    useEffect(() => {
      if (!previewOpen) return
      void loadPreview(previewModule)
      // 仅由预览弹窗或目标模块变化触发重新查询。
    }, [previewOpen, previewModule])

    const statusBadge = (item: ApiSpecItem): JSX.Element =>
      h('span', { className: `tp-pill ${STATUS_TONE[item.status]}` }, STATUS_LABELS[item.status])

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, {
        error: list.error ?? apiList.error ?? specError ?? null,
      }),
      h(
        'div',
        { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
        h(
          'div',
          null,
          h('h2', { style: { margin: 0 } }, '接口测试规范'),
          h(
            'div',
            { className: 'tp-hint', style: { marginTop: 4 } },
            '维护响应、断言、认证及加密约定。保存草稿后发布，新的 AI 任务将自动引用。',
          ),
        ),
        h(
          'div',
          { className: 'tp-row tp-gap-2 tp-flex-wrap tp-items-center' },
          h('button', { type: 'button', className: 'tp-btn', onClick: openInventory }, '从知识库盘点'),
          h('button', { type: 'button', className: 'tp-btn', onClick: openPreview }, '适用规则预览'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-primary', onClick: openCreate }, '新建规范'),
        ),
      ),
      h(
        'div',
        { className: 'tp-kpis' },
        h(
          'div',
          { className: 'tp-card', 'data-testid': 'spec-stat-total' },
          h('h3', null, '全部规范'),
          h('div', { className: 'tp-num' }, String(stats.total)),
          h('div', { className: 'tp-hint' }, '含草稿、已发布与历史版本'),
        ),
        h(
          'div',
          { className: 'tp-card', 'data-testid': 'spec-stat-published' },
          h('h3', null, '已发布生效'),
          h('div', { className: 'tp-num' }, String(stats.published)),
          h('div', { className: 'tp-hint' }, 'AI 任务按版本引用'),
        ),
        h(
          'div',
          { className: 'tp-card', 'data-testid': 'spec-stat-draft' },
          h('h3', null, '待发布草稿'),
          h('div', { className: 'tp-num' }, String(stats.draft)),
          h('div', { className: 'tp-hint' }, '人工确认后发布生效'),
        ),
        h(
          'div',
          { className: 'tp-card', 'data-testid': 'spec-stat-knowledge' },
          h('h3', null, '来自知识库'),
          h('div', { className: 'tp-num' }, String(stats.knowledge)),
          h('div', { className: 'tp-hint' }, '已从项目文档/经验/规则引入'),
        ),
      ),
      h(
        'div',
        { className: 'tp-spec-layout' },
        h(
          'aside',
          { className: 'tp-panel tp-spec-cats', 'aria-label': '规范分类' },
          h('div', { className: 'tp-spec-cats-title' }, '规范分类'),
          h(
            'button',
            {
              type: 'button',
              className: `tp-spec-cat${category === 'all' ? ' tp-spec-cat-active' : ''}`,
              'aria-pressed': category === 'all',
              onClick: () => setCategory('all'),
            },
            h('span', null, '全部规范'),
            h('span', { className: 'tp-spec-cat-count' }, String(allItems.length)),
          ),
          ...CATEGORIES.map((key) =>
            h(
              'button',
              {
                key,
                type: 'button',
                className: `tp-spec-cat${category === key ? ' tp-spec-cat-active' : ''}`,
                'aria-pressed': category === key,
                onClick: () => setCategory(key),
              },
              h('span', null, CATEGORY_LABELS[key]),
              h('span', { className: 'tp-spec-cat-count' }, String(categoryCounts[key])),
            ),
          ),
          h('div', { className: 'tp-hint tp-spec-cats-hint' }, '发布后，AI 自动引用规范。已有任务沿用原版本。'),
        ),
        h(
          'section',
          { className: 'tp-panel tp-spec-main' },
          h(
            'div',
            { className: 'tp-panel-head tp-flex-wrap tp-gap-2' },
            h(
              'h3',
              null,
              `${category === 'all' ? '全部规范' : CATEGORY_LABELS[category]}（${filtered.length}${
                filtered.length !== allItems.length ? ` / ${allItems.length}` : ''
              }）`,
            ),
            h(
              'div',
              { className: 'tp-row tp-gap-2 tp-flex-wrap tp-items-center' },
              h('input', {
                className: 'tp-input tp-spec-search',
                value: query,
                placeholder: '搜索名称、标识或规范内容…',
                'aria-label': '搜索接口测试规范',
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
              }),
              h(
                Select,
                {
                  value: statusFilter,
                  className: 'tp-spec-status-select',
                  'aria-label': '筛选规范状态',
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                    setStatusFilter(event.target.value as 'all' | SpecStatus),
                },
                h('option', { value: 'all' }, '全部状态'),
                ...(['draft', 'published', 'superseded'] as SpecStatus[]).map((value) =>
                  h('option', { key: value, value }, STATUS_LABELS[value]),
                ),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  onClick: () => {
                    void list.reload()
                  },
                },
                '刷新规范',
              ),
            ),
          ),
          allItems.length === 0
            ? h(Empty, {
                text: '尚未建立接口测试规范',
                hint: '可从项目知识库盘点候选规范，或手动新建一条约定并发布给后续 AI 任务引用。',
                action: h(
                  React.Fragment,
                  null,
                  h('button', { type: 'button', className: 'tp-btn', onClick: openInventory }, '从知识库盘点'),
                  h('button', { type: 'button', className: 'tp-btn', onClick: openPreview }, '适用规则预览'),
                  h('button', { type: 'button', className: 'tp-btn', onClick: openCreate }, '新建规范'),
                ),
              })
            : filtered.length === 0
              ? h(Empty, { text: '暂无匹配的接口测试规范', hint: '请调整搜索关键词、状态或分类筛选。' })
              : h(
                  'div',
                  { className: 'tp-spec-list' },
                  ...filtered.map((item) =>
                    h(
                      'article',
                      {
                        key: item.id,
                        className: 'tp-spec-card',
                        'data-testid': 'api-spec-card',
                        'data-spec-id': item.id,
                      },
                      h(
                        'div',
                        { className: 'tp-spec-card-main' },
                        h(
                          'div',
                          { className: 'tp-spec-card-head' },
                          h(
                            'div',
                            { className: 'tp-spec-card-title-row' },
                            h('h4', { className: 'tp-spec-card-title' }, item.title),
                            h('span', { className: 'tp-pill tp-pill-gray' }, CATEGORY_LABELS[item.category]),
                            statusBadge(item),
                            h('span', { className: 'tp-hint tp-spec-card-version' }, `v${item.version}`),
                          ),
                          h('span', { className: 'tp-hint tp-spec-id' }, item.id),
                        ),
                        h(
                          'pre',
                          { className: 'tp-spec-content' },
                          item.content.length > 320 ? `${item.content.slice(0, 320)}…` : item.content,
                        ),
                        h(
                          'div',
                          { className: 'tp-spec-meta' },
                          h('span', null, `适用范围：${item.scope || '全部接口'}`),
                          h('span', null, `来源：${item.source === 'knowledge' ? '知识库盘点' : '人工维护'}`),
                          h('span', null, `更新：${formatDate(item.updatedAt, { withTime: true })}`),
                          item.publishedAt
                            ? h('span', null, `发布：${formatDate(item.publishedAt, { withTime: true })}`)
                            : null,
                          item.lineage !== item.id ? h('span', null, `谱系：${item.lineage}`) : null,
                        ),
                        item.sourceRefs.length > 0
                          ? h(
                              'div',
                              { className: 'tp-spec-refs' },
                              ...item.sourceRefs.map((ref) =>
                                h(
                                  'span',
                                  { key: `${ref.kind}:${ref.id}`, className: 'tp-spec-ref' },
                                  `${ref.kind === 'doc' ? '文档' : ref.kind === 'rule' ? '规则' : '经验'} ${ref.id}${
                                    ref.title ? ` · ${ref.title}` : ''
                                  }`,
                                ),
                              ),
                            )
                          : null,
                      ),
                      h(
                        'div',
                        { className: 'tp-spec-card-actions' },
                        h(RowActions, {
                          direct: [
                            item.status === 'draft' ? { label: '编辑规范', onClick: () => openEdit(item) } : null,
                            item.status === 'draft'
                              ? { label: '发布规范', onClick: () => void publishSpec(item) }
                              : null,
                            item.status === 'published'
                              ? { label: '创建新版本', onClick: () => openNewVersion(item) }
                              : null,
                            { label: '历史版本', onClick: () => void openVersions(item) },
                          ],
                          overflow: [
                            {
                              label: '复制规范内容',
                              onClick: () => void copySpec(item),
                            },
                            item.status === 'draft'
                              ? {
                                  label: '删除规范',
                                  danger: true,
                                  onClick: () => void removeSpec(item),
                                }
                              : null,
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
        ),
      ),
      editor
        ? h(Modal, {
            title:
              editor.mode === 'create'
                ? '新建接口测试规范'
                : editor.mode === 'edit'
                  ? `编辑接口测试规范 ${editor.item.id}`
                  : `创建新版本 · ${editor.item.id}`,
            description:
              editor.mode === 'new_version'
                ? `基于已发布 v${editor.item.version} 创建新版本草稿；既有 AI 任务仍引用原版本，发布后新任务引用新版本。`
                : '规范先保存为待发布草稿；人工确认发布后才会被新的 AI 任务引用。',
            wide: true,
            dirty:
              editTitle.trim() !== (editor.mode === 'create' ? '' : editor.item.title) ||
              editCategory !== (editor.mode === 'create' ? 'response_status' : editor.item.category) ||
              editContent.trim() !== (editor.mode === 'create' ? '' : editor.item.content) ||
              editScope.trim() !== (editor.mode === 'create' ? '' : editor.item.scope),
            onClose: () => {
              if (!editBusy) setEditor(null)
            },
            footer: h(
              React.Fragment,
              null,
              h(
                'button',
                { type: 'button', className: 'tp-btn', disabled: editBusy, onClick: () => setEditor(null) },
                '取消',
              ),
              h(
                'button',
                {
                  type: 'submit',
                  form: 'tp-spec-editor-form',
                  className: 'tp-btn tp-btn-primary',
                  disabled: editBusy,
                },
                editBusy
                  ? '保存中…'
                  : editor.mode === 'create'
                    ? '创建草稿'
                    : editor.mode === 'edit'
                      ? '保存修改'
                      : '创建新版本草稿',
              ),
            ),
            children: h(
              'form',
              {
                id: 'tp-spec-editor-form',
                className: 'tp-stack',
                onSubmit: (event: React.FormEvent) => void submitEditor(event),
              },
              h(ErrorBanner, { error: editError }),
              h(Field, {
                label: '规范名称',
                children: h('input', {
                  className: 'tp-input',
                  value: editTitle,
                  maxLength: 120,
                  'aria-label': '规范名称',
                  placeholder: '例如：统一响应结构与状态码约定',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditTitle(event.target.value),
                }),
              }),
              h(
                'div',
                { className: 'tp-spec-form-grid' },
                h(Field, {
                  label: '规范分类',
                  children: h(
                    Select,
                    {
                      value: editCategory,
                      'aria-label': '规范分类',
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                        setEditCategory(event.target.value as SpecCategory),
                    },
                    ...CATEGORIES.map((key) => h('option', { key, value: key }, CATEGORY_LABELS[key])),
                  ),
                }),
                h(Field, {
                  label: '适用范围',
                  hint: '留空表示全部接口；多个模块可用逗号、顿号或空格分隔。',
                  children: h('input', {
                    className: 'tp-input',
                    value: editScope,
                    maxLength: 500,
                    'aria-label': '适用范围',
                    placeholder: '例如：订单、支付（留空=全部接口）',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditScope(event.target.value),
                  }),
                }),
              ),
              h(Field, {
                label: '规范内容',
                hint: '写清必须满足的响应、断言、认证或加密要求；AI 生成与检查接口用例时将按版本引用。',
                children: h('textarea', {
                  className: 'tp-input tp-textarea tp-spec-editor-content',
                  value: editContent,
                  'aria-label': '规范内容',
                  rows: 14,
                  placeholder: '例如：所有接口统一返回 { code, message, data }；HTTP 状态码与业务 code 需同时断言。',
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setEditContent(event.target.value),
                }),
              }),
            ),
          })
        : null,
      versions || versionsBusy
        ? h(Modal, {
            title: versions ? `版本历史 · ${versions.item.lineage}` : '版本历史',
            description: versions
              ? `${versions.item.title}（当前查看 ${versions.item.id} v${versions.item.version}）`
              : '正在加载版本历史…',
            wide: true,
            onClose: () => {
              if (!versionsBusy) setVersions(null)
            },
            footer: h('button', { type: 'button', className: 'tp-btn', onClick: () => setVersions(null) }, '关闭'),
            children: versions
              ? h(
                  'div',
                  { className: 'tp-spec-versions' },
                  ...versions.rows.map((row) =>
                    h(
                      'div',
                      { key: row.id, className: 'tp-spec-version' },
                      h(
                        'div',
                        { className: 'tp-spec-version-head' },
                        h('strong', null, `v${row.version}`),
                        h('span', { className: 'tp-mono' }, row.id),
                        statusBadge(row),
                        row.id === versions.item.id
                          ? h('span', { className: 'tp-pill tp-pill-green' }, '当前查看')
                          : null,
                        h(
                          'span',
                          { className: 'tp-hint' },
                          `更新时间 ${formatDate(row.updatedAt, { withTime: true })}`,
                        ),
                      ),
                      h('div', { className: 'tp-spec-version-title' }, row.title),
                      h('pre', { className: 'tp-spec-version-content' }, row.content),
                    ),
                  ),
                )
              : null,
          })
        : null,
      inventoryOpen
        ? h(Modal, {
            title: '从知识库盘点接口测试规范',
            description: '扫描项目文档、经验与业务规则，按规则提取候选规范；引入后仅为待发布草稿，需人工确认。',
            wide: true,
            onClose: () => {
              if (adoptingIndex === null) setInventoryOpen(false)
            },
            footer: h(
              React.Fragment,
              null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  disabled: inventoryBusy,
                  onClick: () => void loadInventory(),
                },
                '重新盘点',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  disabled: adoptingIndex !== null,
                  onClick: () => setInventoryOpen(false),
                },
                '关闭',
              ),
            ),
            children: h(
              'div',
              { className: 'tp-stack' },
              h(ErrorBanner, { error: inventoryError }),
              inventoryBusy
                ? h('div', { className: 'tp-hint' }, '正在盘点知识库…')
                : inventoryData
                  ? h(
                      React.Fragment,
                      null,
                      h(
                        'div',
                        { className: 'tp-hint' },
                        `已扫描：文档 ${inventoryData.scanned.docs} 篇、经验 ${inventoryData.scanned.experiences} 条、业务规则 ${inventoryData.scanned.rules} 条；发现候选规范 ${inventoryData.candidates.length} 条。`,
                      ),
                      inventoryData.candidates.length === 0
                        ? h(Empty, {
                            text: '知识库暂无可提取的接口规范候选',
                            hint: '可先在项目文档、经验或业务规则中补充响应、断言、认证或加密约定，再重新盘点。',
                          })
                        : h(
                            'div',
                            { className: 'tp-spec-inventory-list' },
                            ...inventoryData.candidates.map((candidate, index) =>
                              h(
                                'div',
                                { key: `${candidate.category}:${index}`, className: 'tp-spec-inventory-item' },
                                h(
                                  'div',
                                  { className: 'tp-spec-inventory-head' },
                                  h('strong', null, candidate.title),
                                  h('span', { className: 'tp-pill tp-pill-gray' }, CATEGORY_LABELS[candidate.category]),
                                  h(
                                    'button',
                                    {
                                      type: 'button',
                                      className: 'tp-btn tp-btn-sm tp-btn-primary',
                                      disabled: adoptingIndex !== null,
                                      onClick: () => void adoptCandidate(candidate, index),
                                    },
                                    adoptingIndex === index ? '引入中…' : '引入为草稿',
                                  ),
                                ),
                                h('pre', { className: 'tp-spec-content' }, candidate.content),
                                h(
                                  'div',
                                  { className: 'tp-spec-refs' },
                                  ...candidate.sourceRefs.map((ref) =>
                                    h(
                                      'span',
                                      { key: `${ref.kind}:${ref.id}`, className: 'tp-spec-ref' },
                                      `${ref.kind === 'doc' ? '文档' : ref.kind === 'rule' ? '规则' : '经验'} ${ref.id}${
                                        ref.title ? ` · ${ref.title}` : ''
                                      }`,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                    )
                  : null,
            ),
          })
        : null,
      previewOpen
        ? h(Modal, {
            title: '适用规则预览',
            description: '仅展示已发布生效版本；按目标模块匹配规范适用范围，未填写范围的规范视为全部接口适用。',
            wide: true,
            onClose: () => {
              if (!previewBusy) setPreviewOpen(false)
            },
            footer: h('button', { type: 'button', className: 'tp-btn', onClick: () => setPreviewOpen(false) }, '关闭'),
            children: h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-row tp-gap-2 tp-flex-wrap tp-items-center' },
                h('span', { className: 'tp-hint' }, '目标模块'),
                h(
                  Select,
                  {
                    value: previewModule,
                    'aria-label': '预览目标模块',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setPreviewModule(event.target.value),
                  },
                  h('option', { value: '' }, '全部接口（不限定模块）'),
                  ...moduleOptions.map((name) => h('option', { key: name, value: name }, name)),
                ),
              ),
              h(ErrorBanner, { error: previewError }),
              previewBusy
                ? h('div', { className: 'tp-hint' }, '正在计算适用规范…')
                : previewData
                  ? h(
                      React.Fragment,
                      null,
                      h(
                        'div',
                        { className: 'tp-hint' },
                        previewData.module
                          ? `模块「${previewData.module}」：已发布 ${previewData.items.length} 条，其中 ${previewData.applicableCount} 条适用。`
                          : `未限定模块：已发布 ${previewData.items.length} 条均展示为适用。`,
                      ),
                      previewData.items.length === 0
                        ? h(Empty, { text: '暂无已发布生效的接口测试规范', hint: '请先创建规范草稿并发布。' })
                        : h(
                            'div',
                            { className: 'tp-spec-preview-list' },
                            ...previewData.items.map((item) =>
                              h(
                                'div',
                                {
                                  key: item.id,
                                  className: `tp-spec-preview-item${item.applicable ? '' : ' tp-spec-preview-disabled'}`,
                                },
                                h(
                                  'div',
                                  { className: 'tp-spec-inventory-head' },
                                  h('strong', null, item.title),
                                  h(
                                    'span',
                                    { className: `tp-pill ${item.applicable ? 'tp-pill-green' : 'tp-pill-gray'}` },
                                    item.applicable ? '适用' : '不适用',
                                  ),
                                  h('span', { className: 'tp-pill tp-pill-gray' }, CATEGORY_LABELS[item.category]),
                                  h('span', { className: 'tp-hint' }, `${item.id} · v${item.version}`),
                                ),
                                h('div', { className: 'tp-hint' }, item.reason),
                                h('div', { className: 'tp-hint' }, `适用范围：${item.scope || '全部接口'}`),
                                h('pre', { className: 'tp-spec-content' }, item.content),
                              ),
                            ),
                          ),
                    )
                  : null,
            ),
          })
        : null,
    )
  }

  return { ApiSpecsPage }
}
