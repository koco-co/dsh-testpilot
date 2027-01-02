/**
 * 视频对齐 F1–F9 功能测试统一工作台：项目概览、需求文档与 AI 设计汇总、
 * 模块需求与附件、公共规范、规则优先级与用例洞察、知识库、源码 ZIP 与回归清单。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { toErrorMessage } from '../../../shared/utils.js'

type AnyRecord = Record<string, any>

export function createParitySection(kit: ClientKit) {
  const {
    h,
    React: ReactRuntime,
    useState,
    call,
    useLoad,
    showToast,
    confirmDialog,
    navigateWorkbench,
    StatCard,
    Modal,
    ErrorBanner,
    Empty,
  } = kit

  function readFilePayload(file: File): Promise<AnyRecord> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = String(reader.result ?? '')
        const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
        resolve({ name: file.name, mime: file.type || 'application/octet-stream', dataUrl, base64 })
      }
      reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`))
      reader.readAsDataURL(file)
    })
  }

  function readFile(file: File, onDone: (payload: AnyRecord) => void): void {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '')
      const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
      onDone({ name: file.name, mime: file.type || 'application/octet-stream', dataUrl, base64 })
    }
    reader.onerror = () => showToast.error(`读取文件失败：${file.name}`)
    reader.readAsDataURL(file)
  }

  function FunctionalParityPage(): JSX.Element {
    const [tab, setTab] = useState('overview')
    const [modal, setModal] = useState<AnyRecord | null>(null)
    const [busy, setBusy] = useState(false)
    const [query, setQuery] = useState('')
    const [docView, setDocView] = useState<'current' | 'archived'>('current')
    const [docFormat, setDocFormat] = useState('')
    const [docVersion, setDocVersion] = useState('')
    const [specStatus, setSpecStatus] = useState('')
    const [rulePriority, setRulePriority] = useState('')
    const [knowView, setKnowView] = useState<'tree' | 'graph'>('tree')
    const [selectedFolder, setSelectedFolder] = useState('')
    const [uploadFile, setUploadFile] = useState<AnyRecord | null>(null)
    const [zoomScale, setZoomScale] = useState<'fit' | 100 | 150 | 200>('fit')

    const overview = useLoad<AnyRecord>(() => call('/tp/api/overview'), [])
    const docsQuery = useLoad<AnyRecord>(() => call('/tp/api/docs'), [])
    const modulesQuery = useLoad<AnyRecord>(() => call('/tp/api/function-modules'), [])
    const specsQuery = useLoad<AnyRecord>(() => call('/tp/api/public-specs'), [])
    const rulesQuery = useLoad<AnyRecord>(() => call('/tp/api/business-rules'), [])
    const casesQuery = useLoad<AnyRecord>(() => call('/tp/api/cases'), [])
    const insightsQuery = useLoad<AnyRecord>(() => call('/tp/api/functional/case-insights'), [])
    const foldersQuery = useLoad<AnyRecord>(() => call('/tp/api/knowledge/folders'), [])
    const articlesQuery = useLoad<AnyRecord>(() => call('/tp/api/knowledge/articles'), [])
    const graphQuery = useLoad<AnyRecord>(() => call('/tp/api/knowledge/graph'), [])
    const interfacesQuery = useLoad<AnyRecord>(() => call('/tp/api/interfaces'), [])
    const archivesQuery = useLoad<AnyRecord>(() => call('/tp/api/source/archives'), [])
    const reportsQuery = useLoad<AnyRecord>(() => call('/tp/api/source/reports'), [])
    const aiBatchesQuery = useLoad<AnyRecord>(() => call('/tp/api/ai-batches').catch(() => ({ items: [] })), [])

    const docs = Array.isArray(docsQuery.data?.items) ? (docsQuery.data!.items as AnyRecord[]) : []
    const modules = Array.isArray(modulesQuery.data?.items) ? (modulesQuery.data!.items as AnyRecord[]) : []
    const specs = Array.isArray(specsQuery.data?.items) ? (specsQuery.data!.items as AnyRecord[]) : []
    const rules = Array.isArray(rulesQuery.data?.items) ? (rulesQuery.data!.items as AnyRecord[]) : []
    const cases = Array.isArray(casesQuery.data?.items) ? (casesQuery.data!.items as AnyRecord[]) : []
    const folders = Array.isArray(foldersQuery.data?.items) ? (foldersQuery.data!.items as AnyRecord[]) : []
    const articles = Array.isArray(articlesQuery.data?.items) ? (articlesQuery.data!.items as AnyRecord[]) : []
    const interfaces = Array.isArray(interfacesQuery.data?.items) ? (interfacesQuery.data!.items as AnyRecord[]) : []
    const archives = Array.isArray(archivesQuery.data?.items) ? (archivesQuery.data!.items as AnyRecord[]) : []
    const reports = Array.isArray(reportsQuery.data?.items) ? (reportsQuery.data!.items as AnyRecord[]) : []
    const aiBatches = Array.isArray(aiBatchesQuery.data?.items) ? (aiBatchesQuery.data!.items as AnyRecord[]) : []
    const insights = (insightsQuery.data ?? {}) as AnyRecord
    const board = (overview.data?.functionalBoard ?? {}) as AnyRecord

    function reloadAll(): void {
      overview.reload()
      docsQuery.reload()
      modulesQuery.reload()
      specsQuery.reload()
      rulesQuery.reload()
      casesQuery.reload()
      insightsQuery.reload()
      foldersQuery.reload()
      articlesQuery.reload()
      graphQuery.reload()
      interfacesQuery.reload()
      archivesQuery.reload()
      reportsQuery.reload()
      aiBatchesQuery.reload()
    }

    async function run(task: () => Promise<unknown>, okMessage?: string): Promise<void> {
      if (busy) return
      setBusy(true)
      try {
        await task()
        if (okMessage) showToast.success(okMessage)
        reloadAll()
      } catch (err) {
        showToast.error(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    function openModal(next: AnyRecord): void {
      setUploadFile(null)
      setModal(next)
    }

    function selectTab(next: string): void {
      setTab(next)
      setQuery('')
      setModal(null)
    }

    function field(label: string, control: React.ReactNode, hint?: string): JSX.Element {
      return h(
        'label',
        { className: 'tp-field' },
        h('span', { className: 'tp-field-label' }, label),
        control,
        hint ? h('span', { className: 'tp-field-hint' }, hint) : null,
      )
    }

    function button(label: string, onClick: () => void, variant = '', disabled = false): JSX.Element {
      return h(
        'button',
        {
          type: 'button',
          className: `tp-btn ${variant}`.trim(),
          disabled: disabled || busy,
          onClick,
        },
        label,
      )
    }

    function badge(text: string, tone = 'draft'): JSX.Element {
      return h('span', { className: `tp-badge tp-badge-${tone}` }, text)
    }

    function section(title: string, children: React.ReactNode, extra?: React.ReactNode): JSX.Element {
      return h(
        'section',
        { className: 'tp-panel tp-parity-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', { className: 'tp-panel-title' }, title), extra ?? null),
        children,
      )
    }

    function formValues(event: React.FormEvent<HTMLFormElement>): AnyRecord {
      const data = new FormData(event.currentTarget)
      const out: AnyRecord = {}
      data.forEach((value, key) => {
        out[key] = typeof value === 'string' ? value : ''
      })
      return out
    }

    const errors = [
      overview.error,
      docsQuery.error,
      modulesQuery.error,
      specsQuery.error,
      rulesQuery.error,
      casesQuery.error,
      insightsQuery.error,
      foldersQuery.error,
      articlesQuery.error,
      graphQuery.error,
      archivesQuery.error,
      reportsQuery.error,
      aiBatchesQuery.error,
    ].filter(Boolean)

    const tabs: Array<{ key: string; label: string }> = [
      { key: 'overview', label: 'F1 项目概览' },
      { key: 'docs', label: 'F2–F3 文档与设计' },
      { key: 'modules', label: 'F4 模块需求' },
      { key: 'specs', label: 'F5 公共规范' },
      { key: 'rules', label: 'F6–F7 规则与用例' },
      { key: 'knowledge', label: 'F8 知识库' },
      { key: 'source', label: 'F9 源码与回归' },
    ]

    function renderOverview(): React.ReactNode {
      const coverage = board.coverage ?? {}
      const counts = (overview.data?.counts ?? {}) as AnyRecord
      const c = board.cases ?? {}
      const d = board.docs ?? {}
      const mods = Array.isArray(board.modules) ? (board.modules as AnyRecord[]) : []
      const coveragePct = (pair: AnyRecord | undefined) =>
        pair && Number(pair.total) > 0 ? `${Math.round((Number(pair.covered ?? 0) / Number(pair.total)) * 100)}%` : '0%'
      return h(
        'div',
        { className: 'tp-stack' },
        h(
          'div',
          { className: 'tp-kpis' },
          h(StatCard, {
            label: '需求文档',
            value: String(d.total ?? 0),
            hint: `已解析 ${d.parsed ?? 0} · 已归档 ${d.archived ?? 0}`,
          }),
          h(StatCard, {
            label: '功能模块',
            value: String(mods.length),
            hint: `需求附件 ${mods.reduce((sum, item) => sum + Number(item.attachmentCount ?? 0), 0)}`,
          }),
          h(StatCard, {
            label: '业务规则',
            value: String(rules.length),
            hint: `P0 ${board.rulesByPriority?.P0 ?? 0} · P1 ${board.rulesByPriority?.P1 ?? 0}`,
          }),
          h(StatCard, {
            label: '功能用例',
            value: String(c.total ?? 0),
            hint: `有效 ${c.effective ?? 0} · 待完善 ${c.pending ?? 0} · 待更新 ${c.pendingUpdate ?? 0}`,
          }),
          h(StatCard, {
            label: '已确认公共规范',
            value: String(board.publicSpecs?.confirmed ?? 0),
            hint: `草稿 ${board.publicSpecs?.draft ?? 0} · 废止 ${board.publicSpecs?.deprecated ?? 0}`,
          }),
          h(StatCard, {
            label: '知识库',
            value: `${board.knowledge?.folders ?? 0} 目录 / ${board.knowledge?.articles ?? 0} 篇`,
            hint: `接口经验 ${board.knowledge?.interfaceArticles ?? 0}`,
          }),
          h(StatCard, {
            label: '源码归档',
            value: String(board.source?.archives ?? 0),
            hint: `分析报告 ${board.source?.reports ?? 0} · 已确认 ${board.source?.confirmedReports ?? 0}`,
          }),
          h(StatCard, {
            label: '接口 / 场景覆盖',
            value: `${coveragePct(coverage.interfaces)} / ${coveragePct(coverage.scenarios)}`,
            hint: `用例覆盖 ${coverage.cases?.effective ?? 0}/${coverage.cases?.total ?? 0} · 待澄清 ${insights.openClarifications ?? 0} 条`,
          }),
          h(StatCard, {
            label: '执行 / 缺陷',
            value: `${counts.runs ?? 0} / ${counts.defects ?? 0}`,
            hint: `开放缺陷 ${counts.openDefects ?? 0} · 套件 ${counts.suites ?? 0} · 计划 ${counts.plans ?? 0}`,
          }),
          h(StatCard, {
            label: 'AI 任务',
            value: String(aiBatches.length),
            hint: `AI 写入批次（可在数据管理整批撤销）`,
          }),
        ),
        section(
          '功能模块覆盖与需求进度',
          mods.length === 0
            ? h(Empty, { text: '暂无功能模块', hint: '可在 F4 模块需求中新建模块并维护需求。' })
            : h(
                'div',
                { className: 'tp-table-wrap' },
                h(
                  'table',
                  { className: 'tp-table' },
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      ['模块', '状态', '规则', '测试点', '用例', '附件', '需求缺口'].map((label) =>
                        h('th', { key: label }, label),
                      ),
                    ),
                  ),
                  h(
                    'tbody',
                    null,
                    mods.map((item) =>
                      h(
                        'tr',
                        { key: item.id },
                        h('td', null, `${item.id} ${item.name}`),
                        h(
                          'td',
                          null,
                          badge(String(item.status ?? 'active'), item.status === 'deprecated' ? 'failed' : 'confirmed'),
                        ),
                        h('td', null, String(item.ruleCount ?? 0)),
                        h('td', null, String(item.testpointCount ?? 0)),
                        h('td', null, String(item.caseCount ?? 0)),
                        h(
                          'td',
                          null,
                          `${item.attachmentCount ?? 0}${item.pendingAttachmentCount ? `（待识别 ${item.pendingAttachmentCount}）` : ''}`,
                        ),
                        h('td', null, item.ruleCount > 0 || item.status === 'deprecated' ? '已覆盖' : '缺业务规则'),
                      ),
                    ),
                  ),
                ),
              ),
          h(
            'div',
            { className: 'tp-inline-actions tp-wrap' },
            button('刷新数据', reloadAll),
            button('查看旧版项目概览', () => navigateWorkbench('testsuite', 'overview')),
            button('维护详细用例', () => navigateWorkbench('testsuite', 'cases')),
            button('Git 源码与影响分析', () => navigateWorkbench('testsuite', 'change-impact')),
          ),
        ),
      )
    }

    function filteredDocs(): AnyRecord[] {
      const q = query.trim().toLowerCase()
      const version = docVersion.trim()
      return docs
        .filter((item) => (docView === 'archived' ? item.archived === true : item.archived !== true))
        .filter((item) => !docFormat || String(item.format ?? '').toLowerCase() === docFormat.toLowerCase())
        .filter((item) => !version || String(item.currentVersion ?? 1) === version)
        .filter((item) => !q || `${item.id} ${item.title} ${item.source ?? ''}`.toLowerCase().includes(q))
    }

    function openVersions(doc: AnyRecord): void {
      void run(async () => {
        const res = await call(`/tp/api/docs/${encodeURIComponent(doc.id)}/versions`)
        openModal({ type: 'docVersions', doc, items: Array.isArray(res?.items) ? res.items : [] })
      })
    }

    function openDesignSummary(): void {
      openModal({ type: 'designForm' })
    }

    function renderDocs(): React.ReactNode {
      const list = filteredDocs()
      return h(
        'div',
        { className: 'tp-stack' },
        h(
          'div',
          { className: 'tp-inline-actions tp-wrap' },
          button('新建文档', () => openModal({ type: 'docCreate' })),
          button('上传文档', () => openModal({ type: 'docUpload' })),
          button('登记原型图组 / 设计稿', () => openModal({ type: 'designDoc' })),
          button('批量解析当前列表', () => {
            void run(async () => {
              for (const item of list) {
                await call(`/tp/api/docs/${encodeURIComponent(item.id)}/parse`, { method: 'POST' })
              }
            }, `已解析 ${list.length} 份文档`)
          }),
          button('AI 测试设计汇总', openDesignSummary, 'tp-btn-primary'),
          button(docView === 'current' ? '查看已归档' : '返回当前文档', () => {
            setDocView(docView === 'current' ? 'archived' : 'current')
          }),
        ),
        h(
          'div',
          { className: 'tp-toolbar tp-wrap' },
          h(
            'div',
            { className: 'tp-seg' },
            h(
              'button',
              {
                type: 'button',
                className: docView === 'current' ? 'tp-seg-item active' : 'tp-seg-item',
                onClick: () => setDocView('current'),
              },
              '当前文档',
            ),
            h(
              'button',
              {
                type: 'button',
                className: docView === 'archived' ? 'tp-seg-item active' : 'tp-seg-item',
                onClick: () => setDocView('archived'),
              },
              '已归档',
            ),
          ),
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '按名称 / 编号搜索文档…',
            'aria-label': '搜索需求文档',
          }),
          h(
            'select',
            {
              className: 'tp-select',
              value: docFormat,
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setDocFormat(e.target.value),
              'aria-label': '按格式筛选文档',
            },
            h('option', { value: '' }, '全部格式'),
            ['md', 'txt', 'pdf', 'docx', 'png', 'jpg', 'design', 'link'].map((fmt) =>
              h('option', { key: fmt, value: fmt }, fmt.toUpperCase()),
            ),
          ),
          h('input', {
            className: 'tp-input tp-input-sm',
            style: { width: '96px' },
            value: docVersion,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDocVersion(e.target.value.replace(/[^0-9]/g, '')),
            placeholder: '版本',
            'aria-label': '按版本筛选文档',
          }),
        ),
        list.length === 0
          ? h(Empty, {
              text: docView === 'current' ? '暂无需求文档' : '暂无已归档文档',
              hint: '可新建、粘贴或上传 DOCX/PDF/MD/TXT 需求文档。',
            })
          : h(
              'div',
              { className: 'tp-table-wrap' },
              h(
                'table',
                { className: 'tp-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    ['文档', '格式', '版本', '解析状态', '创建时间', '操作'].map((label) =>
                      h('th', { key: label }, label),
                    ),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  list.map((doc) =>
                    h(
                      'tr',
                      { key: doc.id },
                      h(
                        'td',
                        null,
                        h('div', { className: 'tp-cell-title' }, doc.title),
                        h('div', { className: 'tp-cell-sub' }, `${doc.id} · ${doc.sourceType ?? 'paste'}`),
                      ),
                      h('td', null, String(doc.format ?? 'md').toUpperCase()),
                      h('td', null, `V${doc.currentVersion ?? 1}`),
                      h(
                        'td',
                        null,
                        badge(
                          String(doc.parseStatus ?? 'unparsed'),
                          doc.parseStatus === 'parsed'
                            ? 'confirmed'
                            : doc.parseStatus === 'failed'
                              ? 'failed'
                              : 'draft',
                        ),
                      ),
                      h('td', null, String(doc.createdAt ?? '').slice(0, 10)),
                      h(
                        'td',
                        { className: 'tp-row-actions' },
                        button('编辑', () => openModal({ type: 'docEdit', doc }), 'tp-btn-sm'),
                        button('详情', () => openModal({ type: 'docView', doc }), 'tp-btn-sm'),
                        button('版本', () => openVersions(doc), 'tp-btn-sm'),
                        button(
                          '解析',
                          () =>
                            void run(
                              () => call(`/tp/api/docs/${encodeURIComponent(doc.id)}/parse`, { method: 'POST' }),
                              '解析状态已刷新',
                            ),
                          'tp-btn-sm',
                        ),
                        button(
                          doc.archived ? '取消归档' : '归档',
                          () =>
                            void run(
                              () =>
                                call('/tp/api/docs/bulk-archive', {
                                  method: 'POST',
                                  body: JSON.stringify({ ids: [doc.id], archived: !doc.archived }),
                                }),
                              doc.archived ? '已取消归档' : '已归档',
                            ),
                          'tp-btn-sm',
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
      )
    }

    function filteredModules(): AnyRecord[] {
      const q = query.trim().toLowerCase()
      return modules.filter(
        (item) => !q || `${item.id} ${item.name} ${item.requirementText ?? ''}`.toLowerCase().includes(q),
      )
    }

    function renderModules(): React.ReactNode {
      const list = filteredModules()
      return h(
        'div',
        { className: 'tp-stack' },
        h(
          'div',
          { className: 'tp-toolbar tp-wrap' },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索模块名称 / 编号 / 需求正文…',
            'aria-label': '搜索功能模块',
          }),
          button('新建功能模块', () => openModal({ type: 'moduleCreate' }), 'tp-btn-primary'),
          button('旧版模块工作台', () => navigateWorkbench('testsuite', 'function-modules')),
        ),
        list.length === 0
          ? h(Empty, { text: '暂无功能模块', hint: '新建模块后维护需求文档、需求正文、附图和修订记录。' })
          : h(
              'div',
              { className: 'tp-table-wrap' },
              h(
                'table',
                { className: 'tp-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    ['模块', '状态', '需求文档', '需求正文', '附件', '修订', '更新时间', '操作'].map((label) =>
                      h('th', { key: label }, label),
                    ),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  list.map((mod) => {
                    const reqDoc = docs.find((doc) => doc.id === mod.requirementDocId)
                    const atts = Array.isArray(mod.attachments) ? mod.attachments : []
                    return h(
                      'tr',
                      { key: mod.id },
                      h(
                        'td',
                        null,
                        h('div', { className: 'tp-cell-title' }, mod.name),
                        h('div', { className: 'tp-cell-sub' }, mod.id),
                      ),
                      h(
                        'td',
                        null,
                        badge(String(mod.status ?? 'active'), mod.status === 'deprecated' ? 'failed' : 'confirmed'),
                      ),
                      h('td', null, reqDoc ? `${reqDoc.title}` : '未关联'),
                      h(
                        'td',
                        null,
                        mod.requirementText
                          ? `${String(mod.requirementText).slice(0, 28)}${String(mod.requirementText).length > 28 ? '…' : ''}`
                          : '未填写',
                      ),
                      h(
                        'td',
                        null,
                        `${atts.length}${atts.some((a: AnyRecord) => a.status === 'pending') ? '（待识别）' : ''}`,
                      ),
                      h('td', null, String(Array.isArray(mod.revisions) ? mod.revisions.length : 0)),
                      h(
                        'td',
                        null,
                        String(mod.updatedAt ?? '')
                          .slice(0, 16)
                          .replace('T', ' '),
                      ),
                      h(
                        'td',
                        null,
                        button('需求与附件', () => openModal({ type: 'moduleEdit', moduleId: mod.id }), 'tp-btn-sm'),
                      ),
                    )
                  }),
                ),
              ),
            ),
      )
    }

    function filteredSpecs(): AnyRecord[] {
      const q = query.trim().toLowerCase()
      return specs
        .filter((item) => !specStatus || item.status === specStatus)
        .filter((item) => !q || `${item.id} ${item.title} ${item.content ?? ''}`.toLowerCase().includes(q))
    }

    function renderSpecs(): React.ReactNode {
      const list = filteredSpecs()
      return h(
        'div',
        { className: 'tp-stack' },
        h(
          'div',
          { className: 'tp-toolbar tp-wrap' },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索公共规范标题 / 正文 / 编号…',
            'aria-label': '搜索公共规范',
          }),
          h(
            'select',
            {
              className: 'tp-select',
              value: specStatus,
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setSpecStatus(e.target.value),
              'aria-label': '按状态筛选公共规范',
            },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'draft' }, '草稿'),
            h('option', { value: 'confirmed' }, '已确认'),
            h('option', { value: 'deprecated' }, '已废止'),
          ),
          button('新建公共规范', () => openModal({ type: 'specEdit', item: null }), 'tp-btn-primary'),
          button('AI 起草公共规范', () => openModal({ type: 'specAi' })),
        ),
        list.length === 0
          ? h(Empty, { text: '暂无公共规范', hint: '手工新建或由 AI 起草，确认后自动注入接口/用例 AI 任务。' })
          : h(
              'div',
              { className: 'tp-table-wrap' },
              h(
                'table',
                { className: 'tp-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    ['编号', '标题', '所属模块', '状态', '来源', '确认时间', '操作'].map((label) =>
                      h('th', { key: label }, label),
                    ),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  list.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', { className: 'tp-mono' }, item.id),
                      h('td', null, item.title),
                      h('td', null, modules.find((m) => m.id === item.moduleId)?.name ?? item.moduleId ?? '项目公共'),
                      h(
                        'td',
                        null,
                        badge(
                          String(item.status),
                          item.status === 'confirmed' ? 'confirmed' : item.status === 'deprecated' ? 'failed' : 'draft',
                        ),
                      ),
                      h(
                        'td',
                        null,
                        item.source === 'ai' ? `AI · ${item.sourceRef ?? ''}` : item.source === 'doc' ? '文档' : '手工',
                      ),
                      h('td', null, item.confirmedAt ? String(item.confirmedAt).slice(0, 16).replace('T', ' ') : '—'),
                      h(
                        'td',
                        { className: 'tp-row-actions' },
                        button('查看 / 编辑', () => openModal({ type: 'specEdit', item }), 'tp-btn-sm'),
                        item.status === 'draft'
                          ? button(
                              '确认生效',
                              () =>
                                void run(
                                  () =>
                                    call(`/tp/api/public-specs/${encodeURIComponent(item.id)}`, {
                                      method: 'PATCH',
                                      body: JSON.stringify({ status: 'confirmed' }),
                                    }),
                                  '公共规范已确认并生效',
                                ),
                              'tp-btn-sm',
                            )
                          : null,
                        item.status === 'confirmed'
                          ? button(
                              '废止',
                              () =>
                                void run(
                                  () =>
                                    call(`/tp/api/public-specs/${encodeURIComponent(item.id)}`, {
                                      method: 'PATCH',
                                      body: JSON.stringify({ status: 'deprecated' }),
                                    }),
                                  '公共规范已废止',
                                ),
                              'tp-btn-sm',
                            )
                          : null,
                        button(
                          '删除',
                          () => {
                            void (async () => {
                              if (await confirmDialog(`确认删除公共规范 ${item.id}？`)) {
                                await run(
                                  () =>
                                    call(`/tp/api/public-specs/${encodeURIComponent(item.id)}`, { method: 'DELETE' }),
                                  '公共规范已删除',
                                )
                              }
                            })()
                          },
                          'tp-btn-sm tp-btn-danger',
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
      )
    }

    function filteredRules(): AnyRecord[] {
      const q = query.trim().toLowerCase()
      return rules
        .filter((item) => !rulePriority || (item.priority ?? 'P1') === rulePriority)
        .filter((item) => !q || `${item.id} ${item.title} ${item.content ?? ''}`.toLowerCase().includes(q))
    }

    function filteredCases(): AnyRecord[] {
      const q = query.trim().toLowerCase()
      return cases.filter((item) => !q || `${item.id} ${item.title} ${item.moduleId ?? ''}`.toLowerCase().includes(q))
    }

    function caseEffective(item: AnyRecord): boolean {
      return (
        (Array.isArray(item.structuredSteps) && item.structuredSteps.length > 0) ||
        (Array.isArray(item.steps) && item.steps.length > 0)
      )
    }

    function renderRules(): React.ReactNode {
      const rList = filteredRules()
      const cList = filteredCases()
      const cStats = board.cases ?? {}
      return h(
        'div',
        { className: 'tp-stack' },
        h(
          'div',
          { className: 'tp-kpis' },
          h(StatCard, {
            label: '功能用例',
            value: String(insights.total ?? 0),
            hint: `有效 ${insights.effective ?? 0} · 待完善 ${insights.pending ?? 0}`,
          }),
          h(StatCard, {
            label: '待完善 / 待更新',
            value: `${insights.pending ?? 0} / ${cStats.pendingUpdate ?? 0}`,
            hint: '影响确认后自动标记待更新',
          }),
          h(StatCard, {
            label: '待澄清',
            value: String(insights.openClarifications ?? 0),
            hint: '待澄清按模块关联到用例',
          }),
          h(StatCard, {
            label: '业务规则',
            value: String(rules.length),
            hint: `P0 ${board.rulesByPriority?.P0 ?? 0} · P1 ${board.rulesByPriority?.P1 ?? 0} · P2 ${board.rulesByPriority?.P2 ?? 0} · P3 ${board.rulesByPriority?.P3 ?? 0}`,
          }),
        ),
        section(
          '业务规则与优先级',
          h(
            'div',
            { className: 'tp-stack' },
            h(
              'div',
              { className: 'tp-toolbar tp-wrap' },
              h('input', {
                className: 'tp-input tp-filter-search',
                value: query,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
                placeholder: '搜索规则 / 用例标题或编号…',
                'aria-label': '搜索规则与用例',
              }),
              h(
                'select',
                {
                  className: 'tp-select',
                  value: rulePriority,
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setRulePriority(e.target.value),
                  'aria-label': '按优先级筛选业务规则',
                },
                h('option', { value: '' }, '全部优先级'),
                ['P0', 'P1', 'P2', 'P3'].map((p) => h('option', { key: p, value: p }, p)),
              ),
              button('旧版业务规则页', () => navigateWorkbench('testsuite', 'business-rules')),
            ),
            rList.length === 0
              ? h(Empty, { text: '暂无匹配业务规则' })
              : h(
                  'div',
                  { className: 'tp-table-wrap' },
                  h(
                    'table',
                    { className: 'tp-table' },
                    h(
                      'thead',
                      null,
                      h(
                        'tr',
                        null,
                        ['编号', '规则', '所属模块', '优先级', '状态', '关联用例'].map((label) =>
                          h('th', { key: label }, label),
                        ),
                      ),
                    ),
                    h(
                      'tbody',
                      null,
                      rList.map((rule) =>
                        h(
                          'tr',
                          { key: rule.id },
                          h('td', { className: 'tp-mono' }, rule.id),
                          h('td', null, rule.title),
                          h(
                            'td',
                            null,
                            modules.find((m) => m.id === rule.moduleId)?.name ?? rule.moduleId ?? '项目公共',
                          ),
                          h(
                            'td',
                            null,
                            h(
                              'select',
                              {
                                className: 'tp-select tp-input-sm',
                                value: rule.priority ?? 'P1',
                                'aria-label': `设置 ${rule.id} 优先级`,
                                onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                                  void run(
                                    () =>
                                      call(`/tp/api/business-rules/${encodeURIComponent(rule.id)}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ priority: e.target.value }),
                                      }),
                                    '规则优先级已更新',
                                  ),
                              },
                              ['P0', 'P1', 'P2', 'P3'].map((p) => h('option', { key: p, value: p }, p)),
                            ),
                          ),
                          h(
                            'td',
                            null,
                            badge(String(rule.status ?? 'draft'), rule.status === 'confirmed' ? 'confirmed' : 'draft'),
                          ),
                          h('td', null, String(cases.filter((c) => c.moduleId && c.moduleId === rule.moduleId).length)),
                        ),
                      ),
                    ),
                  ),
                ),
          ),
        ),
        section(
          '功能测试用例列表与统计',
          h(
            'div',
            { className: 'tp-stack' },
            h(
              'div',
              { className: 'tp-inline-actions' },
              button('维护 / 评审详细用例', () => navigateWorkbench('testsuite', 'cases'), 'tp-btn-primary'),
              button('用例规范', () => navigateWorkbench('testsuite', 'case-specs')),
              button('待澄清事项', () => navigateWorkbench('testsuite', 'clarifications')),
            ),
            cList.length === 0
              ? h(Empty, { text: '暂无功能测试用例' })
              : h(
                  'div',
                  { className: 'tp-table-wrap' },
                  h(
                    'table',
                    { className: 'tp-table' },
                    h(
                      'thead',
                      null,
                      h(
                        'tr',
                        null,
                        ['编号', '用例标题', '模块', '优先级', '状态', '数据有效性', '待澄清', '操作'].map((label) =>
                          h('th', { key: label }, label),
                        ),
                      ),
                    ),
                    h(
                      'tbody',
                      null,
                      cList.map((item) => {
                        const pendingClar = Number(insights.pendingByCase?.[item.id] ?? 0)
                        const effective = caseEffective(item)
                        return h(
                          'tr',
                          { key: item.id },
                          h('td', { className: 'tp-mono' }, item.id),
                          h('td', null, item.title),
                          h('td', null, modules.find((m) => m.id === item.moduleId)?.name ?? item.moduleId ?? '—'),
                          h('td', null, item.priority ?? 'P1'),
                          h(
                            'td',
                            null,
                            badge(String(item.status ?? 'draft'), item.status === 'confirmed' ? 'confirmed' : 'draft'),
                          ),
                          h(
                            'td',
                            null,
                            badge(effective ? '有效' : '待完善', effective ? 'confirmed' : 'draft'),
                            item.pendingUpdate
                              ? h(
                                  'span',
                                  { className: 'tp-badge tp-badge-failed', style: { marginLeft: '4px' } },
                                  '待更新',
                                )
                              : null,
                          ),
                          h('td', null, pendingClar > 0 ? badge(`${pendingClar} 条待澄清`, 'failed') : '0'),
                          h(
                            'td',
                            null,
                            button('去维护', () => navigateWorkbench('testsuite', 'cases'), 'tp-btn-sm'),
                          ),
                        )
                      }),
                    ),
                  ),
                ),
          ),
        ),
      )
    }

    function orderedFolders(list: AnyRecord[]): Array<{ folder: AnyRecord; depth: number }> {
      const byParent = new Map<string, AnyRecord[]>()
      const idSet = new Set(list.map((f) => String(f.id)))
      for (const f of list) {
        const key = f.parentId && idSet.has(String(f.parentId)) ? String(f.parentId) : '__root__'
        const bucket = byParent.get(key) ?? []
        bucket.push(f)
        byParent.set(key, bucket)
      }
      for (const bucket of byParent.values()) {
        bucket.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'zh-CN'))
      }
      const out: Array<{ folder: AnyRecord; depth: number }> = []
      const seen = new Set<string>()
      const walk = (parentKey: string, depth: number) => {
        for (const f of byParent.get(parentKey) ?? []) {
          const id = String(f.id)
          if (seen.has(id)) continue
          seen.add(id)
          out.push({ folder: f, depth })
          walk(id, depth + 1)
        }
      }
      walk('__root__', 0)
      return out
    }

    function folderLabel(folderId: string | undefined, explicitDepth?: number): string {
      if (!folderId) return '未分类'
      const found = folders.find((f) => f.id === folderId)
      if (!found) return folderId
      let depth = explicitDepth ?? 0
      if (explicitDepth === undefined) {
        let cur: AnyRecord | undefined = found
        while (cur?.parentId && depth < 8) {
          const parent = folders.find((f) => f.id === cur!.parentId)
          if (!parent) break
          cur = parent
          depth += 1
        }
      }
      const prefix = depth > 0 ? `${'\u3000'.repeat(depth - 1)}└ ` : ''
      return `${prefix}${String(found.name ?? found.id)}`
    }

    function graphPanel(): React.ReactNode {
      const data = graphQuery.data ?? {}
      const gFolders = Array.isArray(data.folders) ? (data.folders as AnyRecord[]) : []
      const gEdges = Array.isArray(data.edges) ? (data.edges as AnyRecord[]) : []
      const gArticles = Array.isArray(data.articles) ? (data.articles as AnyRecord[]) : []
      const cols = 4
      const cellW = 184
      const cellH = 86
      const pillW = 144
      const pillH = 38
      const posOf = (idx: number) => ({
        x: 96 + (idx % cols) * cellW,
        y: 48 + Math.floor(idx / cols) * cellH,
      })
      const index = new Map(gFolders.map((f, i) => [f.id, i]))
      const width = 760
      const height = Math.max(150, 40 + Math.ceil(Math.max(gFolders.length, 1) / cols) * cellH)
      return h(
        'div',
        { className: 'tp-stack' },
        h(
          'div',
          { className: 'tp-parity-graph-wrap' },
          h(
            'svg',
            {
              viewBox: `0 0 ${width} ${height}`,
              className: 'tp-parity-graph',
              role: 'img',
              'aria-label': '知识目录图谱',
            },
            gEdges.map((edge, i) => {
              const a = index.get(edge.from)
              const b = index.get(edge.to)
              if (a === undefined || b === undefined) return null
              const pa = posOf(a)
              const pb = posOf(b)
              return h('line', {
                key: `edge-${i}`,
                x1: pa.x,
                y1: pa.y,
                x2: pb.x,
                y2: pb.y,
                stroke: 'var(--tp-border-3)',
                strokeWidth: 2,
              })
            }),
            gFolders.map((folder, i) => {
              const { x, y } = posOf(i)
              const name = String(folder.name ?? folder.id)
              const display = name.length > 9 ? `${name.slice(0, 8)}…` : name
              return h(
                'g',
                { key: folder.id },
                h('title', null, name),
                h('rect', {
                  x: x - pillW / 2,
                  y: y - pillH / 2,
                  width: pillW,
                  height: pillH,
                  rx: pillH / 2,
                  fill: folder.parentId ? 'var(--tp-info-fill)' : 'var(--tp-success-fill)',
                  stroke: folder.parentId ? 'var(--tp-info-border)' : 'var(--tp-success-border)',
                  strokeWidth: 1.5,
                }),
                h(
                  'text',
                  { x, y: y + 4, textAnchor: 'middle', fontSize: 12, fill: 'var(--tp-text-primary)' },
                  display,
                ),
                h(
                  'text',
                  { x, y: y + 34, textAnchor: 'middle', fontSize: 11, fill: 'var(--tp-text-secondary)' },
                  `${folder.articleCount ?? 0} 篇`,
                ),
              )
            }),
          ),
        ),
        gArticles.length === 0
          ? h(Empty, { text: '暂无知识文章', hint: '新建知识文章后可查看文章与目录、接口的关联。' })
          : h(
              'div',
              { className: 'tp-table-wrap' },
              h(
                'table',
                { className: 'tp-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    ['文章', '所属目录', '关联模块', '接口经验', '更新时间'].map((label) =>
                      h('th', { key: label }, label),
                    ),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  gArticles.map((a) => {
                    const folder = folders.find((f) => f.id === a.folderId)
                    return h(
                      'tr',
                      { key: a.id },
                      h('td', null, a.title),
                      h('td', null, folder?.name ?? '未分类'),
                      h('td', null, Array.isArray(a.moduleIds) ? a.moduleIds.join('、') || '—' : '—'),
                      h('td', { className: 'tp-mono' }, a.interfaceId ?? '—'),
                      h(
                        'td',
                        null,
                        String(a.updatedAt ?? '')
                          .slice(0, 16)
                          .replace('T', ' '),
                      ),
                    )
                  }),
                ),
              ),
            ),
      )
    }

    function renderKnowledge(): React.ReactNode {
      const q = query.trim().toLowerCase()
      const sortedFolders = orderedFolders(folders)
      const folderOptions = sortedFolders.map(({ folder: f, depth }) =>
        h('option', { key: f.id, value: f.id }, `${folderLabel(f.id, depth)} · ${f.id}`),
      )
      const list = articles.filter(
        (a) =>
          (!selectedFolder || a.folderId === selectedFolder) &&
          (!q ||
            `${a.title} ${a.content ?? ''} ${(a.tags ?? []).join(' ')} ${a.channel ?? ''} ${a.externalNo ?? ''}`
              .toLowerCase()
              .includes(q)),
      )
      const folderFiltered = sortedFolders.filter(
        ({ folder: f }) => !selectedFolder || f.id === selectedFolder || f.parentId === selectedFolder,
      )
      return h(
        'div',
        { className: 'tp-stack' },
        h(
          'div',
          { className: 'tp-toolbar tp-wrap' },
          h(
            'div',
            { className: 'tp-seg' },
            h(
              'button',
              {
                type: 'button',
                className: knowView === 'tree' ? 'tp-seg-item active' : 'tp-seg-item',
                onClick: () => setKnowView('tree'),
              },
              '知识目录',
            ),
            h(
              'button',
              {
                type: 'button',
                className: knowView === 'graph' ? 'tp-seg-item active' : 'tp-seg-item',
                onClick: () => setKnowView('graph'),
              },
              '知识图谱',
            ),
          ),
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索知识标题、正文、渠道、外部编号…',
            'aria-label': '搜索项目知识库',
          }),
          button('新建目录', () => openModal({ type: 'folderCreate' })),
          button('新建知识文章', () => openModal({ type: 'articleEdit', item: null }), 'tp-btn-primary'),
          button('同步接口经验', () => {
            if (interfaces.length === 0) {
              showToast.error('当前工作区暂无接口，无法同步接口经验')
              return
            }
            openModal({ type: 'syncInterface' })
          }),
          button('刷新', () => {
            foldersQuery.reload()
            articlesQuery.reload()
            graphQuery.reload()
            interfacesQuery.reload()
          }),
          button('旧版经验库', () => navigateWorkbench('testsuite', 'experience')),
        ),
        knowView === 'graph'
          ? graphPanel()
          : h(
              'div',
              { className: 'tp-parity-knowledge-grid' },
              h(
                'aside',
                { className: 'tp-parity-tree' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: selectedFolder ? 'tp-parity-folder' : 'tp-parity-folder active',
                    onClick: () => setSelectedFolder(''),
                  },
                  `全部目录（${folders.length}）`,
                ),
                folderFiltered.map(({ folder: f, depth }) =>
                  h(
                    'button',
                    {
                      key: f.id,
                      type: 'button',
                      className: selectedFolder === f.id ? 'tp-parity-folder active' : 'tp-parity-folder',
                      onClick: () => setSelectedFolder(f.id),
                    },
                    folderLabel(f.id, depth),
                  ),
                ),
              ),
              h(
                'div',
                { className: 'tp-stack' },
                list.length === 0
                  ? h(Empty, { text: '暂无知识文章', hint: '支持项目资料与经验沉淀目录，新建文章后可关联模块与接口。' })
                  : list.map((a) =>
                      h(
                        'article',
                        { key: a.id, className: 'tp-parity-article' },
                        h(
                          'div',
                          { className: 'tp-parity-article-head' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-link-btn',
                              onClick: () => openModal({ type: 'articleView', item: a }),
                            },
                            a.title,
                          ),
                          a.interfaceId
                            ? badge('接口经验', 'confirmed')
                            : a.channel === 'AI自愈沉淀' || a.kind === 'experience'
                              ? badge('自愈经验', 'confirmed')
                              : badge('项目知识', 'draft'),
                        ),
                        h(
                          'div',
                          { className: 'tp-cell-sub' },
                          `${a.id} · ${folders.find((f) => f.id === a.folderId)?.name ?? '未分类'} · ${String(a.channel ?? '') || '无渠道'} · ${String(a.meta?.updatedAt ?? '').slice(0, 10)}`,
                        ),
                        h('p', { className: 'tp-parity-article-excerpt' }, String(a.content ?? '').slice(0, 120)),
                        h(
                          'div',
                          { className: 'tp-inline-actions' },
                          button('查看', () => openModal({ type: 'articleView', item: a }), 'tp-btn-sm'),
                          button('编辑', () => openModal({ type: 'articleEdit', item: a }), 'tp-btn-sm'),
                          button(
                            '删除',
                            () => {
                              void (async () => {
                                if (await confirmDialog(`确认删除知识文章「${a.title}」？`)) {
                                  await run(
                                    () =>
                                      call(`/tp/api/knowledge/articles/${encodeURIComponent(a.id)}`, {
                                        method: 'DELETE',
                                      }),
                                    '知识文章已删除',
                                  )
                                }
                              })()
                            },
                            'tp-btn-sm tp-btn-danger',
                          ),
                        ),
                      ),
                    ),
              ),
            ),
        modal?.type === 'folderCreate'
          ? h(Modal, {
              title: '新建知识目录',
              onClose: () => setModal(null),
              footer: h(
                ReactRuntime.Fragment,
                null,
                button('取消', () => setModal(null)),
                button(
                  '保存目录',
                  () => {
                    const form = document.getElementById('tp-parity-folder-form') as HTMLFormElement | null
                    form?.requestSubmit()
                  },
                  'tp-btn-primary',
                ),
              ),
              children: h(
                'form',
                {
                  id: 'tp-parity-folder-form',
                  className: 'tp-stack',
                  onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                    e.preventDefault()
                    const v = formValues(e)
                    void run(async () => {
                      await call('/tp/api/knowledge/folders', {
                        method: 'POST',
                        body: JSON.stringify({ name: v.name, parentId: v.parentId || null }),
                      })
                      setModal(null)
                    }, '知识目录已创建')
                  },
                },
                field(
                  '目录名称',
                  h('input', { className: 'tp-input', name: 'name', required: true, placeholder: '如：接口设计经验' }),
                ),
                field(
                  '上级目录',
                  h(
                    'select',
                    { className: 'tp-select', name: 'parentId' },
                    h('option', { value: '' }, '顶级目录'),
                    folderOptions,
                  ),
                ),
              ),
            })
          : null,
      )
    }

    function renderSource(): React.ReactNode {
      const q = query.trim().toLowerCase()
      const fArchives = archives.filter(
        (a) => !q || `${a.id} ${a.name} ${a.archiveVersion ?? ''} ${a.fileName ?? ''}`.toLowerCase().includes(q),
      )
      const fReports = reports.filter((r) => !q || `${r.id} ${r.title} ${r.summary ?? ''}`.toLowerCase().includes(q))
      return h(
        'div',
        { className: 'tp-stack' },
        h(
          'div',
          { className: 'tp-inline-actions tp-wrap' },
          button('上传源码 ZIP', () => openModal({ type: 'sourceUpload' }), 'tp-btn-primary'),
          button('新建回归清单草稿', () => openModal({ type: 'regressionCreate' })),
          button('旧版 Git 仓库与版本分析', () => navigateWorkbench('testsuite', 'change-impact')),
        ),
        h(
          'div',
          { className: 'tp-toolbar tp-wrap' },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索源码名称、版本或报告摘要…',
            'aria-label': '搜索源码归档与报告',
          }),
        ),
        section(
          `源码版本归档（${fArchives.length}）`,
          fArchives.length === 0
            ? h(Empty, {
                text: '暂无源码 ZIP 归档',
                hint: '上传未加密 ZIP（≤5 万文件、≤1 GiB），随后生成版本影响分析。',
              })
            : h(
                'div',
                { className: 'tp-table-wrap' },
                h(
                  'table',
                  { className: 'tp-table' },
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      ['源码版本', '版本号', '文件数', '大小', '状态', '上传时间', '操作'].map((label) =>
                        h('th', { key: label }, label),
                      ),
                    ),
                  ),
                  h(
                    'tbody',
                    null,
                    fArchives.map((a) =>
                      h(
                        'tr',
                        { key: a.id },
                        h(
                          'td',
                          null,
                          h('div', { className: 'tp-cell-title' }, a.name),
                          h('div', { className: 'tp-cell-sub' }, `${a.id} · ${a.fileName ?? ''}`),
                        ),
                        h('td', null, a.archiveVersion || '—'),
                        h('td', null, String(a.fileCount ?? 0)),
                        h('td', null, `${(Number(a.size ?? 0) / 1024).toFixed(1)} KB`),
                        h('td', null, badge(String(a.status ?? 'ready'), 'confirmed')),
                        h(
                          'td',
                          null,
                          String(a.createdAt ?? '')
                            .slice(0, 16)
                            .replace('T', ' '),
                        ),
                        h(
                          'td',
                          { className: 'tp-row-actions' },
                          button(
                            'AI 版本分析',
                            () => {
                              void run(async () => {
                                await call(`/tp/api/source/archives/${encodeURIComponent(a.id)}/analyze`, {
                                  method: 'POST',
                                  body: JSON.stringify({ hint: '' }),
                                })
                              }, '版本影响分析草稿已生成')
                            },
                            'tp-btn-sm',
                          ),
                          button(
                            '删除',
                            () => {
                              void (async () => {
                                if (await confirmDialog(`确认删除源码归档 ${a.id}？`)) {
                                  await run(
                                    () =>
                                      call(`/tp/api/source/archives/${encodeURIComponent(a.id)}`, { method: 'DELETE' }),
                                    '源码归档已删除',
                                  )
                                }
                              })()
                            },
                            'tp-btn-sm tp-btn-danger',
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
        ),
        section(
          `版本分析与回归清单（${fReports.length}）`,
          fReports.length === 0
            ? h(Empty, {
                text: '暂无版本分析或回归清单',
                hint: '上传源码后执行 AI 版本分析，或基于变更文件新建回归清单草稿。',
              })
            : h(
                'div',
                { className: 'tp-table-wrap' },
                h(
                  'table',
                  { className: 'tp-table' },
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      ['报告', '类型', '状态', '影响模块', '影响用例', '模型', '操作'].map((label) =>
                        h('th', { key: label }, label),
                      ),
                    ),
                  ),
                  h(
                    'tbody',
                    null,
                    fReports.map((r) =>
                      h(
                        'tr',
                        { key: r.id },
                        h(
                          'td',
                          null,
                          h('div', { className: 'tp-cell-title' }, r.title),
                          h('div', { className: 'tp-cell-sub' }, r.id),
                        ),
                        h('td', null, r.kind === 'regression' ? '回归清单' : '版本分析'),
                        h(
                          'td',
                          null,
                          badge(
                            r.status === 'confirmed' ? '已确认' : '草稿',
                            r.status === 'confirmed' ? 'confirmed' : 'draft',
                          ),
                        ),
                        h('td', null, String((r.affectedModuleIds ?? []).length)),
                        h('td', null, String((r.affectedCaseIds ?? []).length)),
                        h('td', null, r.model || '规则匹配'),
                        h(
                          'td',
                          { className: 'tp-row-actions' },
                          button('查看详情', () => openModal({ type: 'reportView', report: r }), 'tp-btn-sm'),
                          r.status !== 'confirmed'
                            ? button(
                                '确认',
                                () =>
                                  void run(
                                    () =>
                                      call(`/tp/api/source/reports/${encodeURIComponent(r.id)}/confirm`, {
                                        method: 'POST',
                                        body: JSON.stringify({}),
                                      }),
                                    '报告已确认，关联用例已标记待更新',
                                  ),
                                'tp-btn-sm',
                              )
                            : null,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
        ),
      )
    }

    function modalFieldDefaults(): AnyRecord {
      const m = modal ?? {}
      return m
    }

    function renderModal(): React.ReactNode {
      if (!modal) return null
      const m = modalFieldDefaults()
      const close = () => {
        if (!busy) setModal(null)
      }
      const footerButtons = (submitLabel: string, formId: string, onDelete?: () => void): JSX.Element =>
        h(
          ReactRuntime.Fragment,
          null,
          onDelete ? button('删除', onDelete, 'tp-btn-danger') : null,
          button('取消', close),
          button(
            submitLabel,
            () => {
              const form = document.getElementById(formId) as HTMLFormElement | null
              form?.requestSubmit()
            },
            'tp-btn-primary',
          ),
        )
      const docOptions = docs.map((doc) => h('option', { key: doc.id, value: doc.id }, `${doc.title} · ${doc.id}`))

      if (m.type === 'docCreate') {
        return h(Modal, {
          title: '新建需求文档',
          wide: true,
          onClose: close,
          footer: footerButtons('保存文档', 'tp-parity-doc-create'),
          children: h(
            'form',
            {
              id: 'tp-parity-doc-create',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(async () => {
                  await call('/tp/api/docs', {
                    method: 'POST',
                    body: JSON.stringify({ title: v.title, content: v.content, format: v.format || 'md' }),
                  })
                  setModal(null)
                }, '需求文档已创建（V1）')
              },
            },
            field(
              '文档标题',
              h('input', { className: 'tp-input', name: 'title', required: true, placeholder: '如：订单模块需求说明' }),
            ),
            field(
              '格式',
              h(
                'select',
                { className: 'tp-select', name: 'format' },
                ['md', 'txt'].map((fmt) => h('option', { key: fmt, value: fmt }, fmt.toUpperCase())),
              ),
            ),
            field(
              '文档正文',
              h('textarea', {
                className: 'tp-input',
                name: 'content',
                rows: 10,
                placeholder: '粘贴 Markdown / 文本需求内容…',
              }),
            ),
          ),
        })
      }
      if (m.type === 'docUpload') {
        return h(Modal, {
          title: '上传需求文档',
          onClose: close,
          footer: h(
            ReactRuntime.Fragment,
            null,
            button('取消', close),
            button(
              '导入文档',
              () => {
                if (!uploadFile) {
                  showToast.error('请先选择文档文件')
                  return
                }
                void run(async () => {
                  await call('/tp/api/docs/import', {
                    method: 'POST',
                    body: JSON.stringify({ fileName: uploadFile.name, base64: uploadFile.base64 }),
                  })
                  setModal(null)
                }, '文档已导入，解析状态待确认')
              },
              'tp-btn-primary',
              !uploadFile,
            ),
          ),
          children: h(
            'div',
            { className: 'tp-stack' },
            field(
              '文档文件（DOCX / PDF / MD / TXT）',
              h('input', {
                type: 'file',
                accept: '.md,.txt,.docx,.pdf',
                className: 'tp-input',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  const file = e.target.files?.[0]
                  if (file) readFile(file, setUploadFile)
                },
              }),
            ),
            uploadFile
              ? h(
                  'div',
                  { className: 'tp-cell-sub' },
                  `已选择：${uploadFile.name}（${((uploadFile.base64.length * 0.75) / 1024).toFixed(1)} KB）`,
                )
              : null,
            h('p', { className: 'tp-field-hint' }, '上传后生成 V1 未解析/待解析记录，可在列表点击「解析」刷新状态。'),
          ),
        })
      }
      if (m.type === 'docEdit') {
        const doc = m.doc as AnyRecord
        return h(Modal, {
          title: `编辑需求文档 · ${doc.id}`,
          wide: true,
          onClose: close,
          footer: footerButtons('保存并递增版本', 'tp-parity-doc-edit'),
          children: h(
            'form',
            {
              id: 'tp-parity-doc-edit',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(async () => {
                  await call(`/tp/api/docs/${encodeURIComponent(doc.id)}`, {
                    method: 'PATCH',
                    body: JSON.stringify({
                      title: v.title,
                      content: v.content,
                      format: v.format || doc.format || 'md',
                    }),
                  })
                  setModal(null)
                }, '需求文档已保存，版本号递增并留存历史快照')
              },
            },
            field(
              '文档标题',
              h('input', { className: 'tp-input', name: 'title', required: true, defaultValue: doc.title ?? '' }),
            ),
            field(
              '格式',
              h(
                'select',
                { className: 'tp-select', name: 'format', defaultValue: doc.format ?? 'md' },
                ['md', 'txt', 'json', 'yaml'].map((fmt) => h('option', { key: fmt, value: fmt }, fmt.toUpperCase())),
              ),
            ),
            field(
              '文档正文',
              h('textarea', {
                className: 'tp-input tp-mono',
                name: 'content',
                rows: 12,
                defaultValue: doc.content ?? '',
              }),
            ),
          ),
        })
      }
      if (m.type === 'docVersions') {
        const doc = m.doc as AnyRecord
        const items = Array.isArray(m.items) ? (m.items as AnyRecord[]) : []
        return h(Modal, {
          title: `版本历史 · ${doc.title}`,
          wide: true,
          onClose: close,
          footer: h(ReactRuntime.Fragment, null, button('关闭', close)),
          children: h(
            'div',
            { className: 'tp-stack' },
            items.length === 0
              ? h(Empty, { text: '暂无版本' })
              : h(
                  'div',
                  { className: 'tp-table-wrap' },
                  h(
                    'table',
                    { className: 'tp-table' },
                    h(
                      'thead',
                      null,
                      h(
                        'tr',
                        null,
                        ['版本', '标题', '格式', '解析状态', '时间', '操作'].map((label) =>
                          h('th', { key: label }, label),
                        ),
                      ),
                    ),
                    h(
                      'tbody',
                      null,
                      items.map((v) =>
                        h(
                          'tr',
                          { key: v.id },
                          h('td', null, `V${v.version}`),
                          h('td', null, v.title),
                          h('td', null, String(v.format ?? '').toUpperCase()),
                          h(
                            'td',
                            null,
                            badge(
                              String(v.parseStatus ?? 'unparsed'),
                              v.parseStatus === 'parsed' ? 'confirmed' : 'draft',
                            ),
                          ),
                          h(
                            'td',
                            null,
                            String(v.createdAt ?? '')
                              .slice(0, 16)
                              .replace('T', ' '),
                          ),
                          h(
                            'td',
                            null,
                            button(
                              '恢复此版本',
                              () => {
                                void run(async () => {
                                  await call(
                                    `/tp/api/docs/${encodeURIComponent(doc.id)}/versions/${v.version}/restore`,
                                    { method: 'POST', body: JSON.stringify({}) },
                                  )
                                  setModal(null)
                                }, `已恢复到 V${v.version}`)
                              },
                              'tp-btn-sm',
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
          ),
        })
      }
      if (m.type === 'docView') {
        const doc = m.doc as AnyRecord
        return h(Modal, {
          title: `${doc.title} · ${doc.id}`,
          wide: true,
          onClose: close,
          footer: h(ReactRuntime.Fragment, null, button('关闭', close)),
          children: h('pre', { className: 'tp-parity-preview' }, String(doc.content ?? '（正文为空）')),
        })
      }
      if (m.type === 'designDoc') {
        const docOptions = docs.map((doc) => h('option', { key: doc.id, value: doc.id }, `${doc.id} · ${doc.title}`))
        return h(Modal, {
          title: '登记原型图组 / 设计稿',
          wide: true,
          onClose: close,
          footer: h(
            ReactRuntime.Fragment,
            null,
            button('取消', close),
            button(
              '确认登记',
              () => {
                const form = document.getElementById('tp-parity-design-doc') as HTMLFormElement | null
                form?.requestSubmit()
              },
              'tp-btn-primary',
            ),
          ),
          children: h(
            'form',
            {
              id: 'tp-parity-design-doc',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const form = e.currentTarget
                const v = formValues(e)
                const fileInput = form.elements.namedItem('designFiles') as HTMLInputElement | null
                const files = fileInput?.files ? Array.from(fileInput.files) : []
                void run(async () => {
                  const link = String(v.url ?? '').trim()
                  if (!link && files.length === 0) throw new Error('请至少提供链接或上传原型 / 导出素材')
                  if (link && !/^https?:\/\//i.test(link)) throw new Error('设计稿链接需为 http(s) 地址')
                  if (link && /[?&](token|access_token|sign|signature|code)=/i.test(link)) {
                    throw new Error('设计稿链接包含访问令牌等查询参数，请先移除敏感参数后重试')
                  }
                  const paths: string[] = []
                  for (const file of files) {
                    const payload = await readFilePayload(file)
                    const uploaded = (await call('/tp/api/uploads', {
                      method: 'POST',
                      body: JSON.stringify({ fileName: file.name, content: payload.base64, encoding: 'base64' }),
                    })) as AnyRecord
                    if (uploaded?.filePath) paths.push(String(uploaded.filePath))
                  }
                  const platform = String(v.platform || 'other')
                  const platformLabel = platform === 'figma' ? 'Figma' : platform === 'lanhu' ? '蓝湖' : '其他设计平台'
                  const content = [
                    `设计稿来源：${platformLabel}`,
                    `设计稿链接：${link || '（未提供，仅上传导出素材）'}`,
                    `版本 / 更新时间：${String(v.version ?? '').trim() || '未标注'}`,
                    `关联需求文档：${String(v.sourceDocId ?? '').trim() || '（未关联）'}`,
                    `原型 / 导出素材：${files.map((file) => file.name).join('、') || '（未上传，仅登记链接）'}`,
                    `补充说明：${String(v.note ?? '').trim() || '（无）'}`,
                    '提示：链接不包含访问令牌；原型图组以导出素材保存，供人工识别与 AI 解析引用。',
                  ].join('\n')
                  await call('/tp/api/docs', {
                    method: 'POST',
                    body: JSON.stringify({
                      title: String(v.title ?? '').trim(),
                      content,
                      format: 'design',
                      sourceType: 'design',
                      designPlatform: platform,
                      sourceFiles: [...(link ? [link] : []), ...paths],
                      sourceDocId: String(v.sourceDocId ?? '').trim() || null,
                    }),
                  })
                  setModal(null)
                }, `原型图组 / 设计稿已登记（${files.length} 个素材）`)
              },
            },
            field(
              '设计稿标题',
              h('input', {
                className: 'tp-input',
                name: 'title',
                required: true,
                placeholder: '如：订单模块原型图组 V2',
              }),
            ),
            field(
              '设计平台',
              h(
                'select',
                { className: 'tp-select', name: 'platform' },
                h('option', { value: 'figma' }, 'Figma'),
                h('option', { value: 'lanhu' }, '蓝湖'),
                h('option', { value: 'other' }, '其他设计平台'),
              ),
            ),
            field(
              '设计稿链接（可选，http/https，不含令牌）',
              h('input', { className: 'tp-input', name: 'url', placeholder: 'https://…' }),
            ),
            field(
              '版本 / 更新时间（可选）',
              h('input', { className: 'tp-input', name: 'version', placeholder: '如：2027-01-01 / V2' }),
            ),
            field(
              '原型图组 / 导出素材（PNG/JPG/PDF/JSON，可多选）',
              h('input', {
                className: 'tp-input',
                type: 'file',
                name: 'designFiles',
                multiple: true,
                accept: '.png,.jpg,.jpeg,.pdf,.json',
              }),
            ),
            field(
              '关联需求文档（可选）',
              h(
                'select',
                { className: 'tp-select', name: 'sourceDocId' },
                h('option', { value: '' }, '暂不关联'),
                ...docOptions,
              ),
            ),
            field(
              '补充说明（可选）',
              h('textarea', {
                className: 'tp-input',
                name: 'note',
                rows: 2,
                placeholder: '页面范围、交互说明或识别补充',
              }),
            ),
          ),
        })
      }
      if (m.type === 'designForm') {
        return h(Modal, {
          title: 'AI 测试设计汇总',
          description:
            '读取真实项目文档、模块、规则、公共规范、用例与知识文章，生成可追溯的测试设计草稿；需人工确认后保存。',
          onClose: close,
          footer: h(
            ReactRuntime.Fragment,
            null,
            button('取消', close),
            button(
              '生成汇总',
              () => {
                const form = document.getElementById('tp-parity-design-form') as HTMLFormElement | null
                form?.requestSubmit()
              },
              'tp-btn-primary',
            ),
          ),
          children: h(
            'form',
            {
              id: 'tp-parity-design-form',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(async () => {
                  const res = await call('/tp/api/functional/design-summary', {
                    method: 'POST',
                    body: JSON.stringify({ docIds: v.docId ? [v.docId] : [], hint: v.hint || '' }),
                  })
                  setModal({ type: 'designSummary', data: res, docId: v.docId })
                })
              },
            },
            field(
              '限定需求文档（可选）',
              h(
                'select',
                { className: 'tp-select', name: 'docId' },
                h('option', { value: '' }, '使用全部文档与项目资料'),
                docOptions,
              ),
            ),
            field(
              '补充说明（可选）',
              h('textarea', {
                className: 'tp-input',
                name: 'hint',
                rows: 3,
                placeholder: '如：重点覆盖订单退款与权限校验',
              }),
            ),
          ),
        })
      }
      if (m.type === 'designSummary') {
        const data = m.data ?? {}
        const item = data.item ?? {}
        const listOf = (value: any): string[] =>
          Array.isArray(value)
            ? value.map((x: any) => (typeof x === 'string' ? x : JSON.stringify(x)))
            : value
              ? [String(value)]
              : []
        const drafts = item.drafts && typeof item.drafts === 'object' ? item.drafts : null
        const draftList = (key: string): AnyRecord[] => (drafts && Array.isArray(drafts[key]) ? drafts[key] : [])
        const refText = (entry: AnyRecord): string =>
          Array.isArray(entry.sourceRefs) && entry.sourceRefs.length
            ? `（来源：${entry.sourceRefs.join('；')}）`
            : '（来源：未标注，请人工核对）'
        const text = [
          `# 测试设计汇总`,
          '',
          `## 概述`,
          String(item.summary ?? ''),
          '',
          `## 测试范围`,
          ...listOf(item.scope).map((x) => `- ${x}`),
          '',
          `## 测试设计`,
          ...listOf(item.testDesign).map((x) => `- ${x}`),
          '',
          `## 结构化草稿（人工确认后落库为草稿资产）`,
          `- 功能模块 ${draftList('modules').length} 个：${
            draftList('modules')
              .map((x) => `${x.name}${refText(x)}`)
              .join('；') || '（无）'
          }`,
          `- 业务规则 ${draftList('rules').length} 条：${
            draftList('rules')
              .map((x) => `[${x.priority}] ${x.title}${refText(x)}`)
              .join('；') || '（无）'
          }`,
          `- 公共规范 ${draftList('publicSpecs').length} 条：${
            draftList('publicSpecs')
              .map((x) => `${x.title}${refText(x)}`)
              .join('；') || '（无）'
          }`,
          `- 功能用例 ${draftList('cases').length} 条：${
            draftList('cases')
              .map((x) => `[${x.priority}] ${x.title}${refText(x)}`)
              .join('；') || '（无）'
          }`,
          `- 待澄清 ${draftList('clarifications').length} 条：${
            draftList('clarifications')
              .map((x) => `${x.title}${refText(x)}`)
              .join('；') || '（无）'
          }`,
          '',
          `## 覆盖缺口`,
          ...draftList('coverageGaps').map((x) => `- ${typeof x === 'string' ? x : JSON.stringify(x)}`),
          ...(draftList('coverageGaps').length ? [] : ['- （无）']),
          '',
          `## 风险`,
          ...listOf(item.risks).map((x) => `- ${x}`),
          '',
          `## 待澄清`,
          ...listOf(item.clarifications).map((x) => `- ${x}`),
        ].join('\n')
        const model = String(item.model ?? '')
        const draftPayload = drafts
          ? JSON.stringify({
              modules: draftList('modules'),
              rules: draftList('rules'),
              publicSpecs: draftList('publicSpecs'),
              cases: draftList('cases'),
              clarifications: draftList('clarifications'),
              coverageGaps: draftList('coverageGaps'),
            })
          : ''
        return h(Modal, {
          title: 'AI 测试设计汇总（人工确认）',
          wide: true,
          onClose: close,
          footer: footerButtons('确认条款并落库草稿', 'tp-parity-design-confirm'),
          children: h(
            'form',
            {
              id: 'tp-parity-design-confirm',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(async () => {
                  const res = (await call('/tp/api/functional/design-summary/confirm', {
                    method: 'POST',
                    body: JSON.stringify({
                      title: v.title,
                      content: v.content,
                      ...(draftPayload ? { drafts: JSON.parse(draftPayload), applyDrafts: v.applyDrafts === '1' } : {}),
                    }),
                  })) as AnyRecord
                  const made = res?.created ?? {}
                  const count = ['modules', 'rules', 'publicSpecs', 'cases', 'clarifications'].reduce(
                    (sum, key) => sum + (Array.isArray(made[key]) ? made[key].length : 0),
                    0,
                  )
                  setModal(null)
                  if (count > 0)
                    showToast.success(
                      `已保存汇总并落库 ${count} 条 AI 草稿资产（模块/规则/规范/用例/待澄清均为草稿，待人工确认）`,
                    )
                }, '测试设计汇总已确认保存为草稿')
              },
            },
            model ? h('p', { className: 'tp-cell-sub' }, `模型：${model}`) : null,
            item.chunkCount
              ? h(
                  'p',
                  { className: 'tp-cell-sub' },
                  `分片续读：${item.chunkCount} 段（每段 5000 字符，来源引用见草稿条目）`,
                )
              : null,
            field(
              '文档标题',
              h('input', {
                className: 'tp-input',
                name: 'title',
                required: true,
                defaultValue: `功能测试设计汇总-${new Date().toISOString().slice(0, 10)}`,
              }),
            ),
            field(
              '汇总内容（可编辑）',
              h('textarea', { className: 'tp-input tp-mono', name: 'content', rows: 16, defaultValue: text }),
            ),
            draftPayload ? h('input', { type: 'hidden', name: 'drafts', value: draftPayload }) : null,
            draftPayload
              ? h(
                  'label',
                  { className: 'tp-check-inline' },
                  h('input', { type: 'checkbox', name: 'applyDrafts', value: '1', defaultChecked: true }),
                  '同时将结构化草稿落库（功能模块 / 业务规则 / 公共规范 / 用例 / 待澄清，均保持草稿状态）',
                )
              : null,
          ),
        })
      }
      if (m.type === 'moduleCreate') {
        return h(Modal, {
          title: '新建功能模块',
          onClose: close,
          footer: footerButtons('保存模块', 'tp-parity-module-create'),
          children: h(
            'form',
            {
              id: 'tp-parity-module-create',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(async () => {
                  await call('/tp/api/function-modules', {
                    method: 'POST',
                    body: JSON.stringify({ name: v.name, description: v.description }),
                  })
                  setModal(null)
                }, '功能模块已创建')
              },
            },
            field(
              '模块名称',
              h('input', { className: 'tp-input', name: 'name', required: true, placeholder: '如：订单退款' }),
            ),
            field('业务范围说明', h('textarea', { className: 'tp-input', name: 'description', rows: 3 })),
          ),
        })
      }
      if (m.type === 'moduleEdit') {
        const mod = modules.find((item) => item.id === m.moduleId)
        if (!mod) return null
        const atts = Array.isArray(mod.attachments) ? (mod.attachments as AnyRecord[]) : []
        const revs = Array.isArray(mod.revisions) ? (mod.revisions as AnyRecord[]) : []
        return h(Modal, {
          title: `模块需求与附件 · ${mod.name}`,
          wide: true,
          onClose: close,
          footer: footerButtons('保存需求', 'tp-parity-module-edit'),
          children: h(
            'div',
            { className: 'tp-stack' },
            h(
              'form',
              {
                id: 'tp-parity-module-edit',
                className: 'tp-stack',
                onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                  e.preventDefault()
                  const v = formValues(e)
                  void run(async () => {
                    await call(`/tp/api/function-modules/${encodeURIComponent(mod.id)}`, {
                      method: 'PATCH',
                      body: JSON.stringify({
                        requirementDocId: v.requirementDocId || null,
                        requirementText: v.requirementText,
                      }),
                    })
                  }, '模块需求已保存')
                },
              },
              field(
                '关联需求文档',
                h(
                  'select',
                  { className: 'tp-select', name: 'requirementDocId', defaultValue: mod.requirementDocId ?? '' },
                  h('option', { value: '' }, '不关联'),
                  docs.map((doc) => h('option', { key: doc.id, value: doc.id }, `${doc.title} · ${doc.id}`)),
                ),
              ),
              field(
                '需求正文',
                h('textarea', {
                  className: 'tp-input',
                  name: 'requirementText',
                  rows: 5,
                  defaultValue: mod.requirementText ?? '',
                  placeholder: '按模块维护功能需求正文，保存后逐模块持久化并记录修订。',
                }),
              ),
            ),
            h('div', { className: 'tp-parity-subhead' }, h('strong', null, `需求附图（${atts.length}）`)),
            atts.length === 0
              ? h(Empty, { text: '暂无需求附图' })
              : h(
                  'div',
                  { className: 'tp-table-wrap' },
                  h(
                    'table',
                    { className: 'tp-table' },
                    h(
                      'thead',
                      null,
                      h(
                        'tr',
                        null,
                        ['文件', 'AST 编号', '说明', '识别状态', '操作'].map((label) => h('th', { key: label }, label)),
                      ),
                    ),
                    h(
                      'tbody',
                      null,
                      atts.map((att) =>
                        h(
                          'tr',
                          { key: att.id },
                          h('td', null, att.fileName),
                          h('td', null, att.astNo || '—'),
                          h('td', null, att.description || '—'),
                          h(
                            'td',
                            null,
                            badge(
                              String(att.status ?? 'pending'),
                              att.status === 'recognized' ? 'confirmed' : att.status === 'failed' ? 'failed' : 'draft',
                            ),
                          ),
                          h(
                            'td',
                            { className: 'tp-row-actions' },
                            att.url && String(att.url).startsWith('data:image')
                              ? button(
                                  '放大预览',
                                  () => {
                                    setZoomScale('fit')
                                    openModal({ type: 'attachmentPreview', moduleId: mod.id, attachment: att })
                                  },
                                  'tp-btn-sm',
                                )
                              : null,
                            button(
                              '识别信息',
                              () => openModal({ type: 'attachmentEdit', moduleId: mod.id, attachment: att }),
                              'tp-btn-sm',
                            ),
                            button(
                              '删除',
                              () =>
                                void run(
                                  () =>
                                    call(
                                      `/tp/api/function-modules/${encodeURIComponent(mod.id)}/attachments/${encodeURIComponent(att.id)}`,
                                      { method: 'DELETE' },
                                    ),
                                  '附件已删除',
                                ),
                              'tp-btn-sm tp-btn-danger',
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            h(
              'div',
              { className: 'tp-stack tp-parity-upload-row' },
              h('input', {
                className: 'tp-input',
                type: 'file',
                accept: 'image/*',
                'aria-label': '选择需求附图',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  const file = e.target.files?.[0]
                  if (file) readFile(file, setUploadFile)
                },
              }),
              button(
                uploadFile ? `上传 ${uploadFile.name}` : '上传附图',
                () => {
                  if (!uploadFile) {
                    showToast.error('请先选择图片文件')
                    return
                  }
                  void run(
                    () =>
                      call(`/tp/api/function-modules/${encodeURIComponent(mod.id)}/attachments`, {
                        method: 'POST',
                        body: JSON.stringify({
                          fileName: uploadFile.name,
                          mimeType: uploadFile.mime,
                          url: uploadFile.dataUrl,
                          description: '',
                          astNo: '',
                        }),
                      }),
                    '需求附图已上传，识别状态待更新',
                  )
                },
                'tp-btn',
                !uploadFile,
              ),
            ),
            h('div', { className: 'tp-parity-subhead' }, h('strong', null, `修订记录（${revs.length}）`)),
            revs.length === 0
              ? h('p', { className: 'tp-cell-sub' }, '暂无修订记录')
              : h(
                  'ul',
                  { className: 'tp-parity-revisions' },
                  revs
                    .slice()
                    .reverse()
                    .slice(0, 12)
                    .map((r) =>
                      h(
                        'li',
                        { key: r.id },
                        `${String(r.at ?? '')
                          .slice(0, 16)
                          .replace('T', ' ')} · ${r.actor ?? ''} · ${r.summary ?? ''}`,
                      ),
                    ),
                ),
          ),
        })
      }
      if (m.type === 'attachmentEdit') {
        const att = m.attachment as AnyRecord
        return h(Modal, {
          title: `编辑附图识别信息 · ${att.fileName}`,
          onClose: close,
          footer: footerButtons('保存识别信息', 'tp-parity-attachment-edit'),
          children: h(
            'form',
            {
              id: 'tp-parity-attachment-edit',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(async () => {
                  await call(
                    `/tp/api/function-modules/${encodeURIComponent(m.moduleId)}/attachments/${encodeURIComponent(att.id)}`,
                    { method: 'PATCH', body: JSON.stringify({ astNo: v.astNo, description: v.description }) },
                  )
                  setModal({ type: 'moduleEdit', moduleId: m.moduleId })
                }, '附图识别信息已更新')
              },
            },
            field(
              'AST 编号',
              h('input', {
                className: 'tp-input',
                name: 'astNo',
                defaultValue: att.astNo ?? '',
                placeholder: '如：AST-001',
              }),
            ),
            field(
              '图片说明',
              h('textarea', {
                className: 'tp-input',
                name: 'description',
                rows: 4,
                defaultValue: att.description ?? '',
              }),
            ),
            att.url && String(att.url).startsWith('data:image')
              ? h(
                  'div',
                  { className: 'tp-stack tp-gap-2' },
                  h('img', {
                    src: att.url,
                    alt: att.fileName,
                    className: 'tp-parity-attachment-img',
                    style: { cursor: 'zoom-in' },
                    title: '点击放大预览',
                    onClick: () => {
                      setZoomScale('fit')
                      setModal({ type: 'attachmentPreview', moduleId: m.moduleId, attachment: att })
                    },
                  }),
                  h('div', { className: 'tp-hint tp-m-0' }, '点击图片可进入高清放大预览（支持 100% / 150% / 200% 缩放）。'),
                )
              : null,
          ),
        })
      }
      if (m.type === 'attachmentPreview') {
        const att = m.attachment as AnyRecord
        const imgStyle =
          zoomScale === 'fit'
            ? { maxWidth: '100%', maxHeight: '68vh', objectFit: 'contain' as const, display: 'block', margin: '0 auto' }
            : { width: `${zoomScale}%`, maxWidth: 'none', display: 'block', margin: '0 auto' }
        const zoomBtn = (val: 'fit' | 100 | 150 | 200, label: string) =>
          h(
            'button',
            {
              key: String(val),
              type: 'button',
              className: `tp-btn tp-btn-sm${zoomScale === val ? ' tp-tab-active' : ''}`,
              'aria-pressed': zoomScale === val,
              onClick: () => setZoomScale(val),
            },
            label,
          )
        return h(Modal, {
          title: `附图预览 · ${String(att.fileName ?? '')}`,
          wide: true,
          onClose: () => setModal({ type: 'moduleEdit', moduleId: m.moduleId }),
          footer: h(
            'div',
            { className: 'tp-row tp-flex-end' },
            button(
              '返回模块详情',
              () => setModal({ type: 'moduleEdit', moduleId: m.moduleId }),
              'tp-btn-primary',
            ),
          ),
          children: h(
            'div',
            { className: 'tp-stack tp-gap-3' },
            h(
              'div',
              { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
              h(
                'div',
                { className: 'tp-hint tp-m-0' },
                `AST：${String(att.astNo || '—')} · 状态：${String(att.status ?? 'pending')}${att.description ? ` · ${String(att.description)}` : ''}`,
              ),
              h(
                'div',
                { className: 'tp-row tp-gap-1', 'data-testid': 'attachment-zoom-toolbar' },
                zoomBtn('fit', '适应窗口'),
                zoomBtn(100, '100%'),
                zoomBtn(150, '150%'),
                zoomBtn(200, '200%'),
              ),
            ),
            h(
              'div',
              {
                className: 'tp-surface-box',
                style: { maxHeight: '72vh', overflow: 'auto', padding: 12 },
              },
              att.url && String(att.url).startsWith('data:image')
                ? h('img', { src: att.url, alt: String(att.fileName ?? ''), style: imgStyle })
                : h(Empty, { text: '该附图不含可预览的图片数据' }),
            ),
          ),
        })
      }
      if (m.type === 'specEdit') {
        const item = (m.item ?? null) as AnyRecord | null
        return h(Modal, {
          title: item ? `编辑公共规范 · ${item.id}` : '新建公共规范',
          wide: true,
          onClose: close,
          footer: footerButtons('保存草稿', 'tp-parity-spec-edit'),
          children: h(
            'form',
            {
              id: 'tp-parity-spec-edit',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(
                  async () => {
                    const payload: AnyRecord = { title: v.title, content: v.content, moduleId: v.moduleId || null }
                    if (item) {
                      await call(`/tp/api/public-specs/${encodeURIComponent(item.id)}`, {
                        method: 'PATCH',
                        body: JSON.stringify(payload),
                      })
                    } else {
                      await call('/tp/api/public-specs', {
                        method: 'POST',
                        body: JSON.stringify({ ...payload, source: 'manual' }),
                      })
                    }
                    setModal(null)
                  },
                  item ? '公共规范已更新' : '公共规范草稿已创建',
                )
              },
            },
            field(
              '规范标题',
              h('input', {
                className: 'tp-input',
                name: 'title',
                required: true,
                defaultValue: item?.title ?? '',
                placeholder: '如：接口鉴权公共规范',
              }),
            ),
            field(
              '所属模块',
              h(
                'select',
                { className: 'tp-select', name: 'moduleId', defaultValue: item?.moduleId ?? '' },
                h('option', { value: '' }, '项目公共（全部模块）'),
                modules.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name} · ${mod.id}`)),
              ),
            ),
            field(
              '规范内容（Markdown）',
              h('textarea', {
                className: 'tp-input tp-mono',
                name: 'content',
                rows: 10,
                defaultValue: item?.content ?? '',
              }),
            ),
            item?.status === 'confirmed'
              ? h(
                  'p',
                  { className: 'tp-field-hint' },
                  '已确认规范可直接编辑正文；修改后版本号递增，新的 AI 任务引用最新内容。',
                )
              : null,
          ),
        })
      }
      if (m.type === 'specAi') {
        return h(Modal, {
          title: 'AI 起草公共规范',
          description: '使用当前工作区真实文档与规则生成公共规范草稿，草稿需人工确认后才生效。',
          onClose: close,
          footer: h(
            ReactRuntime.Fragment,
            null,
            button('取消', close),
            button(
              '生成草稿',
              () => {
                const form = document.getElementById('tp-parity-spec-ai') as HTMLFormElement | null
                form?.requestSubmit()
              },
              'tp-btn-primary',
            ),
          ),
          children: h(
            'form',
            {
              id: 'tp-parity-spec-ai',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(async () => {
                  await call('/tp/api/public-specs/ai', {
                    method: 'POST',
                    body: JSON.stringify({ hint: v.hint || '' }),
                  })
                  setModal(null)
                }, 'AI 公共规范草稿已生成，请人工确认')
              },
            },
            field(
              '补充要求（可选）',
              h('textarea', {
                className: 'tp-input',
                name: 'hint',
                rows: 4,
                placeholder: '如：聚焦接口鉴权、幂等与错误码约定',
              }),
            ),
          ),
        })
      }
      if (m.type === 'articleEdit') {
        const item = (m.item ?? null) as AnyRecord | null
        return h(Modal, {
          title: item ? `编辑知识文章 · ${item.id}` : '新建知识文章',
          wide: true,
          onClose: close,
          footer: footerButtons('保存文章', 'tp-parity-article-edit'),
          children: h(
            'form',
            {
              id: 'tp-parity-article-edit',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(
                  async () => {
                    const payload: AnyRecord = {
                      title: v.title,
                      content: v.content,
                      folderId: v.folderId || null,
                      channel: v.channel,
                      observation: v.observation,
                      businessContext: v.businessContext,
                      externalNo: v.externalNo,
                      moduleIds: String(v.moduleIds || '')
                        .split(/[,，\s]+/)
                        .map((s) => s.trim())
                        .filter(Boolean),
                      sourceBasis: v.sourceBasis,
                      attachmentName: v.attachmentName,
                      attachmentContent: v.attachmentContent,
                      tags: String(v.tags || '')
                        .split(/[,，\s]+/)
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }
                    if (item) {
                      await call(`/tp/api/knowledge/articles/${encodeURIComponent(item.id)}`, {
                        method: 'PATCH',
                        body: JSON.stringify(payload),
                      })
                    } else {
                      await call('/tp/api/knowledge/articles', { method: 'POST', body: JSON.stringify(payload) })
                    }
                    setModal(null)
                  },
                  item ? '知识文章已更新' : '知识文章已创建',
                )
              },
            },
            field(
              '文章标题',
              h('input', { className: 'tp-input', name: 'title', required: true, defaultValue: item?.title ?? '' }),
            ),
            h(
              'div',
              { className: 'tp-parity-form-grid' },
              field(
                '所属目录',
                h(
                  'select',
                  { className: 'tp-select', name: 'folderId', defaultValue: item?.folderId ?? '' },
                  h('option', { value: '' }, '未分类'),
                  folders.map((f) => h('option', { key: f.id, value: f.id }, folderLabel(f.id).trim())),
                ),
              ),
              field(
                '渠道',
                h('input', {
                  className: 'tp-input',
                  name: 'channel',
                  defaultValue: item?.channel ?? '',
                  placeholder: '如：测试复盘 / 接口文档',
                }),
              ),
              field(
                '外部编号',
                h('input', {
                  className: 'tp-input',
                  name: 'externalNo',
                  defaultValue: item?.externalNo ?? '',
                  placeholder: '接口编号或单号',
                }),
              ),
              field(
                '适用模块（逗号分隔 MOD 编号）',
                h('input', {
                  className: 'tp-input',
                  name: 'moduleIds',
                  defaultValue: Array.isArray(item?.moduleIds) ? item.moduleIds.join(',') : '',
                  placeholder: 'MOD-001,MOD-002',
                }),
              ),
            ),
            field(
              '观察结果',
              h('textarea', {
                className: 'tp-input',
                name: 'observation',
                rows: 3,
                defaultValue: item?.observation ?? '',
              }),
            ),
            field(
              '业务上下文',
              h('textarea', {
                className: 'tp-input',
                name: 'businessContext',
                rows: 3,
                defaultValue: item?.businessContext ?? '',
              }),
            ),
            field(
              '来源依据',
              h('input', { className: 'tp-input', name: 'sourceBasis', defaultValue: item?.sourceBasis ?? '' }),
            ),
            field(
              '正文 / 经验内容（Markdown）',
              h('textarea', {
                className: 'tp-input tp-mono',
                name: 'content',
                rows: 8,
                defaultValue: item?.content ?? '',
              }),
            ),
            h(
              'div',
              { className: 'tp-parity-form-grid' },
              field(
                '来源附件名称（可选）',
                h('input', { className: 'tp-input', name: 'attachmentName', defaultValue: item?.attachmentName ?? '' }),
              ),
              field(
                '来源附件内容（可选，文本）',
                h('textarea', {
                  className: 'tp-input',
                  name: 'attachmentContent',
                  rows: 4,
                  defaultValue: item?.attachmentContent ?? '',
                }),
              ),
            ),
            field(
              '标签（逗号或空格分隔）',
              h('input', {
                className: 'tp-input',
                name: 'tags',
                defaultValue: Array.isArray(item?.tags) ? item.tags.join(',') : '',
              }),
            ),
          ),
        })
      }
      if (m.type === 'articleView') {
        const a = m.item as AnyRecord
        const rows: Array<[string, string]> = [
          ['编号', a.id],
          ['标题', a.title],
          ['所属目录', folders.find((f) => f.id === a.folderId)?.name ?? '未分类'],
          ['渠道', a.channel || '—'],
          ['外部编号', a.externalNo || '—'],
          ['适用模块', (a.moduleIds ?? []).join('、') || '—'],
          ['观察结果', a.observation || '—'],
          ['业务上下文', a.businessContext || '—'],
          ['来源依据', a.sourceBasis || '—'],
          ['来源附件', a.attachmentName || '—'],
          ['标签', (a.tags ?? []).join('、') || '—'],
        ]
        return h(Modal, {
          title: `知识文章 · ${a.title}`,
          wide: true,
          onClose: close,
          footer: h(
            ReactRuntime.Fragment,
            null,
            button('编辑', () => openModal({ type: 'articleEdit', item: a })),
            button('关闭', close),
          ),
          children: h(
            'div',
            { className: 'tp-stack' },
            h(
              'div',
              { className: 'tp-parity-kv' },
              rows.map(([k, val]) =>
                h(
                  'div',
                  { key: k, className: 'tp-parity-kv-row' },
                  h('span', { className: 'tp-cell-sub' }, k),
                  h('span', null, val),
                ),
              ),
            ),
            h('pre', { className: 'tp-parity-preview' }, String(a.content ?? '（正文为空）')),
            a.attachmentContent
              ? h(
                  'div',
                  null,
                  h('div', { className: 'tp-parity-subhead' }, h('strong', null, '来源附件内容')),
                  h('pre', { className: 'tp-parity-preview' }, String(a.attachmentContent)),
                )
              : null,
          ),
        })
      }
      if (m.type === 'syncInterface') {
        return h(Modal, {
          title: '同步接口经验',
          description: '从接口管理资产生成或更新知识文章，来源与真实接口一致。',
          onClose: close,
          footer: footerButtons('同步经验', 'tp-parity-sync-interface'),
          children: h(
            'form',
            {
              id: 'tp-parity-sync-interface',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(async () => {
                  await call('/tp/api/knowledge/sync-interface', {
                    method: 'POST',
                    body: JSON.stringify({
                      interfaceId: v.interfaceId,
                      title: v.title || undefined,
                      content: v.content || undefined,
                    }),
                  })
                  setModal(null)
                }, '接口经验已同步')
              },
            },
            field(
              '接口',
              h(
                'select',
                { className: 'tp-select', name: 'interfaceId', required: true },
                interfaces.map((it) =>
                  h('option', { key: it.id, value: it.id }, `${it.method} ${it.path} · ${it.name} (${it.id})`),
                ),
              ),
            ),
            field(
              '文章标题（可选）',
              h('input', { className: 'tp-input', name: 'title', placeholder: '默认：接口经验：METHOD /path' }),
            ),
            field(
              '正文（可选）',
              h('textarea', {
                className: 'tp-input',
                name: 'content',
                rows: 5,
                placeholder: '默认：接口名称、方法、路径、说明',
              }),
            ),
          ),
        })
      }
      if (m.type === 'sourceUpload') {
        return h(Modal, {
          title: '上传源码 ZIP',
          description: '仅接受未加密 ZIP，≤ 5 万个文件、≤ 1 GiB；校验失败不会落库。',
          onClose: close,
          footer: footerButtons('上传并归档', 'tp-parity-source-upload'),
          children: h(
            'form',
            {
              id: 'tp-parity-source-upload',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                if (!uploadFile) {
                  showToast.error('请先选择源码 ZIP')
                  return
                }
                void run(async () => {
                  await call('/tp/api/source/archives', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: v.name,
                      version: v.version,
                      fileName: uploadFile.name,
                      remark: v.remark,
                      base64: uploadFile.base64,
                    }),
                  })
                  setModal(null)
                }, '源码 ZIP 已校验并归档')
              },
            },
            field(
              '源码名称',
              h('input', { className: 'tp-input', name: 'name', required: true, placeholder: '如：订单服务源码' }),
            ),
            field('版本号', h('input', { className: 'tp-input', name: 'version', placeholder: '如：v1.2.0' })),
            field(
              '源码文件（.zip）',
              h('input', {
                type: 'file',
                accept: '.zip,application/zip',
                className: 'tp-input',
                required: true,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  const file = e.target.files?.[0]
                  if (file) readFile(file, setUploadFile)
                },
              }),
            ),
            uploadFile
              ? h(
                  'p',
                  { className: 'tp-cell-sub' },
                  `已选择：${uploadFile.name}（${((uploadFile.base64.length * 0.75) / 1024 / 1024).toFixed(2)} MB）`,
                )
              : null,
            field('备注（可选）', h('textarea', { className: 'tp-input', name: 'remark', rows: 3 })),
          ),
        })
      }
      if (m.type === 'regressionCreate') {
        return h(Modal, {
          title: '新建回归清单草稿',
          description: '可关联源码归档并填写变更文件路径；系统按关键词匹配模块与用例，确认后标记用例待更新。',
          wide: true,
          onClose: close,
          footer: footerButtons('生成回归清单', 'tp-parity-regression-create'),
          children: h(
            'form',
            {
              id: 'tp-parity-regression-create',
              className: 'tp-stack',
              onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const v = formValues(e)
                void run(async () => {
                  await call('/tp/api/source/reports', {
                    method: 'POST',
                    body: JSON.stringify({
                      kind: 'regression',
                      archiveId: v.archiveId || null,
                      changedFiles: String(v.changedFiles || '')
                        .split(/\r?\n/)
                        .map((s) => s.trim())
                        .filter(Boolean),
                      hint: v.hint || '',
                    }),
                  })
                  setModal(null)
                }, '回归清单草稿已生成')
              },
            },
            field(
              '关联源码归档（可选）',
              h(
                'select',
                { className: 'tp-select', name: 'archiveId' },
                h('option', { value: '' }, '不关联归档'),
                archives.map((a) =>
                  h('option', { key: a.id, value: a.id }, `${a.name} ${a.archiveVersion ?? ''} · ${a.id}`),
                ),
              ),
            ),
            field(
              '变更文件路径（每行一个）',
              h('textarea', {
                className: 'tp-input tp-mono',
                name: 'changedFiles',
                rows: 6,
                placeholder: 'src/order/refund.ts\nsrc/pay/callback.ts',
              }),
            ),
            field('匹配提示（可选）', h('input', { className: 'tp-input', name: 'hint', placeholder: '如：订单退款' })),
          ),
        })
      }
      if (m.type === 'reportView') {
        const r = m.report as AnyRecord
        const risks = Array.isArray(r.risks) ? r.risks : []
        const suggestions = Array.isArray(r.testSuggestions) ? r.testSuggestions : []
        const scripts = Array.isArray(r.scripts) ? r.scripts : []
        return h(Modal, {
          title: `分析报告 · ${r.title}`,
          wide: true,
          onClose: close,
          footer: h(
            ReactRuntime.Fragment,
            null,
            r.status !== 'confirmed'
              ? button(
                  '确认报告',
                  () =>
                    void run(async () => {
                      await call(`/tp/api/source/reports/${encodeURIComponent(r.id)}/confirm`, {
                        method: 'POST',
                        body: JSON.stringify({}),
                      })
                      setModal(null)
                    }, '报告已确认，关联用例已标记待更新'),
                  'tp-btn-primary',
                )
              : null,
            button('关闭', close),
          ),
          children: h(
            'div',
            { className: 'tp-stack' },
            h(
              'div',
              { className: 'tp-parity-kv' },
              [
                ['报告编号', r.id],
                ['类型', r.kind === 'regression' ? '回归清单' : '版本分析'],
                ['状态', r.status === 'confirmed' ? '已确认' : '草稿'],
                ['模型', r.model || '规则匹配'],
                ['关联归档', r.archiveId || '—'],
                ['确认时间', r.confirmedAt ? String(r.confirmedAt).slice(0, 16).replace('T', ' ') : '—'],
              ].map(([k, val]) =>
                h(
                  'div',
                  { key: k, className: 'tp-parity-kv-row' },
                  h('span', { className: 'tp-cell-sub' }, k),
                  h('span', null, val),
                ),
              ),
            ),
            h(
              'div',
              null,
              h('div', { className: 'tp-parity-subhead' }, h('strong', null, '影响结论')),
              h('p', null, r.summary || '—'),
            ),
            h(
              'div',
              null,
              h('div', { className: 'tp-parity-subhead' }, h('strong', null, `风险（${risks.length}）`)),
              risks.length
                ? h(
                    'ul',
                    null,
                    risks.map((x: any, i: number) =>
                      h('li', { key: i }, typeof x === 'string' ? x : JSON.stringify(x)),
                    ),
                  )
                : h('p', { className: 'tp-cell-sub' }, '无'),
            ),
            h(
              'div',
              null,
              h('div', { className: 'tp-parity-subhead' }, h('strong', null, `测试建议（${suggestions.length}）`)),
              suggestions.length
                ? h(
                    'ul',
                    null,
                    suggestions.map((x: any, i: number) =>
                      h('li', { key: i }, typeof x === 'string' ? x : JSON.stringify(x)),
                    ),
                  )
                : h('p', { className: 'tp-cell-sub' }, '无'),
            ),
            h(
              'p',
              { className: 'tp-cell-sub' },
              `影响模块：${(r.affectedModuleIds ?? []).join('、') || '—'}；影响用例：${(r.affectedCaseIds ?? []).join('、') || '—'}；关联自动化：${scripts.map((s: AnyRecord) => s.id).join('、') || '—'}`,
            ),
          ),
        })
      }
      return null
    }

    function renderTab(): React.ReactNode {
      if (tab === 'overview') return renderOverview()
      if (tab === 'docs') return renderDocs()
      if (tab === 'modules') return renderModules()
      if (tab === 'specs') return renderSpecs()
      if (tab === 'rules') return renderRules()
      if (tab === 'knowledge') return renderKnowledge()
      if (tab === 'source') return renderSource()
      return null
    }

    return h(
      'div',
      { className: 'tp-stack tp-parity-page' },
      h(
        'div',
        { className: 'tp-panel tp-parity-head' },
        h(
          'div',
          null,
          h('h2', { className: 'tp-panel-title' }, '功能测试对齐工作台 · F1–F9'),
          h(
            'p',
            { className: 'tp-field-hint' },
            '需求文档与 AI 设计汇总、模块需求与附图、公共规范、规则与用例统计、知识库与源码版本回归的一体化入口；旧版功能页保持可用。',
          ),
        ),
        h('div', { className: 'tp-inline-actions' }, button('刷新', reloadAll)),
      ),
      errors.length > 0 ? h(ErrorBanner, { error: errors.join('；') }) : null,
      h(
        'div',
        { className: 'tp-tabs tp-parity-tabs', role: 'tablist' },
        tabs.map((item) =>
          h(
            'button',
            {
              key: item.key,
              type: 'button',
              role: 'tab',
              'aria-selected': tab === item.key,
              className: tab === item.key ? 'tp-tab tp-tab-active' : 'tp-tab',
              onClick: () => selectTab(item.key),
            },
            item.label,
          ),
        ),
      ),
      renderTab(),
      renderModal(),
    )
  }

  return { FunctionalParityPage }
}
