/**
 * 项目文档页面的抽屉与弹窗集合：新建/编辑文档、链接与设计稿接入、规范化抽屉及 AI 回复导入。
 * 从 docs.ts 拆出，降低单文件体积与维护冲突面。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { FUNCTIONAL_ACTIONS, type DocItem } from './types.js'
import type { DocSection } from './docs.js'
import { DOC_NORMALIZED_KEYS, DOC_NORMALIZED_LABELS } from '../../../shared/utils.js'

export interface DocsPendingInfo {
  name: string
  format: string
  size: number
  chars: number
  openapi: boolean
  docx: boolean
  pdf: boolean
}

export interface DocsOverlaysProps {
  allNormExpanded: boolean
  baseFileName: (p: string) => string
  busy: boolean
  confirmNormalize: () => Promise<void>
  content: string
  createOpen: boolean
  designBusy: boolean
  designDocId: string
  designError: string | null
  designFileRef: React.RefObject<HTMLInputElement>
  designFiles: File[]
  designNote: string
  designOpen: boolean
  designPlatform: 'figma' | 'lanhu' | 'other'
  designTitle: string
  designUrl: string
  designVersion: string
  docViewMode: 'edit' | 'preview'
  editContent: string
  editIteration: boolean
  editTitle: string
  error: string | null
  exportOpen: boolean
  formIteration: boolean
  importBusy: boolean
  importFile: (file: File) => Promise<void>
  importNormalizeReply: () => void
  items: DocItem[]
  jumpDocTestpoints: (doc: DocItem) => void
  linkBusy: boolean
  linkError: string | null
  linkNote: string
  linkOpen: boolean
  linkTitle: string
  linkUrl: string
  normBusy: boolean
  normDoc: DocItem | null
  normExpanded: Record<string, boolean>
  normFilledTotal: number
  normImportError: string | null
  normImportOpen: boolean
  normImportText: string
  normNotice: string | null
  normSections: Record<string, DocSection>
  normShowOrigin: boolean
  openIterationSession: (doc: DocItem) => Promise<void>
  openNormalize: (doc: DocItem) => void
  openNormalizeSession: (doc: DocItem) => Promise<void>
  openOrganizeDocSession: (doc: DocItem) => Promise<void>
  pending: DocsPendingInfo | null
  pendingError: string | null
  pendingFile: File | null
  pickDesignFiles: (fileList: FileList | null) => void
  propagatedHint: { rules: number; points: number; cases: number } | null
  removeDoc: (doc: DocItem) => Promise<void>
  renderMarkdownPreview: (hFn: typeof React.createElement, text: string) => React.ReactNode
  saveBusy: boolean
  saveDoc: (andConfirm?: boolean) => Promise<void>
  saveNormalize: (silent?: boolean) => Promise<DocItem | null>
  selected: DocItem | null
  setContent: (v: string) => void
  setCreateOpen: (v: boolean) => void
  setDesignDocId: (v: string) => void
  setDesignFiles: React.Dispatch<React.SetStateAction<File[]>>
  setDesignNote: (v: string) => void
  setDesignOpen: (v: boolean) => void
  setDesignPlatform: (v: 'figma' | 'lanhu' | 'other') => void
  setDesignTitle: (v: string) => void
  setDesignUrl: (v: string) => void
  setDesignVersion: (v: string) => void
  setDocViewMode: (v: 'edit' | 'preview') => void
  setEditContent: (v: string) => void
  setEditIteration: (v: boolean) => void
  setEditTitle: (v: string) => void
  setExportOpen: (v: boolean) => void
  setFormIteration: (v: boolean) => void
  setLinkNote: (v: string) => void
  setLinkOpen: (v: boolean) => void
  setLinkTitle: (v: string) => void
  setLinkUrl: (v: string) => void
  setNormDoc: (v: DocItem | null) => void
  setNormExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  setNormImportError: (v: string | null) => void
  setNormImportOpen: (v: boolean) => void
  setNormImportText: (v: string) => void
  setNormShowOrigin: React.Dispatch<React.SetStateAction<boolean>>
  setPending: (v: DocsPendingInfo | null) => void
  setPendingError: (v: string | null) => void
  setPendingFile: (v: File | null) => void
  setSelected: (v: DocItem | null) => void
  setTitle: (v: string) => void
  sourceTypeBadge: (doc: DocItem) => string | null
  submitCreate: (event: React.FormEvent) => Promise<void> | void
  submitDesign: () => Promise<void>
  submitLink: () => Promise<void>
  title: string
  updateSection: (key: string, patch: Partial<DocSection>) => void
}

export function createDocsOverlays(kit: ClientKit) {
  const {
    React,
    h,
    requestPageAction,
    nowText,
    Badge,
    Drawer,
    DrawerSection,
    ErrorBanner,
    Field,
    Modal,
    Seg,
    Select,
    TagInput,
  } = kit

  function renderDocsOverlays(p: DocsOverlaysProps): JSX.Element {
    const {
      allNormExpanded,
      baseFileName,
      busy,
      confirmNormalize,
      content,
      createOpen,
      designBusy,
      designDocId,
      designError,
      designFileRef,
      designFiles,
      designNote,
      designOpen,
      designPlatform,
      designTitle,
      designUrl,
      designVersion,
      docViewMode,
      editContent,
      editIteration,
      editTitle,
      error,
      exportOpen,
      formIteration,
      importBusy,
      importFile,
      importNormalizeReply,
      items,
      jumpDocTestpoints,
      linkBusy,
      linkError,
      linkNote,
      linkOpen,
      linkTitle,
      linkUrl,
      normBusy,
      normDoc,
      normExpanded,
      normFilledTotal,
      normImportError,
      normImportOpen,
      normImportText,
      normNotice,
      normSections,
      normShowOrigin,
      openIterationSession,
      openNormalize,
      openNormalizeSession,
      openOrganizeDocSession,
      pending,
      pendingError,
      pendingFile,
      pickDesignFiles,
      propagatedHint,
      removeDoc,
      renderMarkdownPreview,
      saveBusy,
      saveDoc,
      saveNormalize,
      selected,
      setContent,
      setCreateOpen,
      setDesignDocId,
      setDesignFiles,
      setDesignNote,
      setDesignOpen,
      setDesignPlatform,
      setDesignTitle,
      setDesignUrl,
      setDesignVersion,
      setDocViewMode,
      setEditContent,
      setEditIteration,
      setEditTitle,
      setExportOpen,
      setFormIteration,
      setLinkNote,
      setLinkOpen,
      setLinkTitle,
      setLinkUrl,
      setNormDoc,
      setNormExpanded,
      setNormImportError,
      setNormImportOpen,
      setNormImportText,
      setNormShowOrigin,
      setPending,
      setPendingError,
      setPendingFile,
      setSelected,
      setTitle,
      sourceTypeBadge,
      submitCreate,
      submitDesign,
      submitLink,
      title,
      updateSection,
    } = p
    return h(
      React.Fragment,
      null,
      createOpen
        ? h(
            Drawer,
            {
              title: '新建需求文档',
              wide: true,
              dirty: Boolean(title.trim() || content.trim()),
              onClose: () => setCreateOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setCreateOpen(false) }, '取消'),
                h(
                  'button',
                  { type: 'submit', form: 'tp-doc-create-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                  busy ? '保存中…' : '保存草稿',
                ),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'form',
              { id: 'tp-doc-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(
                Field,
                { label: '文档标题' },
                h('input', {
                  className: 'tp-input',
                  value: title,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value),
                  placeholder: '例如：MuSen 商城 PRD v1',
                  required: true,
                }),
              ),
              h(
                Field,
                { label: '文档正文（Markdown / 纯文本）' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 12,
                  value: content,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setContent(e.target.value),
                  placeholder: '粘贴需求文档正文…',
                }),
              ),
              h(
                'label',
                { className: 'tp-check' },
                h('input', {
                  type: 'checkbox',
                  checked: formIteration,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setFormIteration(e.target.checked),
                }),
                '标记为迭代需求（仅有简要描述或变更点，由 AI 主动提问梳理）',
              ),
            ),
          )
        : null,
      designOpen
        ? h(
            Modal,
            {
              title: '登记设计稿',
              description:
                '登记 Figma / 蓝湖等设计稿链接与版本，并上传导出的 PNG/PDF/JSON 素材；可关联到已有需求文档，供 AI 规范化时读取。',
              onClose: () => {
                if (!designBusy) setDesignOpen(false)
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  'button',
                  { type: 'button', className: 'tp-btn', disabled: designBusy, onClick: () => setDesignOpen(false) },
                  '取消',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: designBusy,
                    onClick: () => {
                      void submitDesign()
                    },
                  },
                  designBusy ? '保存中…' : '登记设计稿',
                ),
              ),
            },
            h(ErrorBanner, { error: designError }),
            h(
              Field,
              { label: '设计平台' },
              h(
                Select,
                {
                  className: 'tp-select',
                  value: designPlatform,
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                    setDesignPlatform(event.target.value as 'figma' | 'lanhu' | 'other'),
                },
                h('option', { value: 'figma' }, 'Figma'),
                h('option', { value: 'lanhu' }, '蓝湖'),
                h('option', { value: 'other' }, '其他设计平台'),
              ),
            ),
            h(
              Field,
              { label: '设计稿标题' },
              h('input', {
                className: 'tp-input',
                value: designTitle,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDesignTitle(event.target.value),
                placeholder: '例如：登录页 V2 视觉稿',
                required: true,
              }),
            ),
            h(
              Field,
              { label: '设计稿链接（可选）' },
              h('input', {
                className: 'tp-input',
                value: designUrl,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDesignUrl(event.target.value),
                placeholder: 'https://www.figma.com/file/… 或 https://lanhuapp.com/…',
              }),
            ),
            h(
              Field,
              { label: '版本 / 更新时间（可选）' },
              h('input', {
                className: 'tp-input',
                value: designVersion,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDesignVersion(event.target.value),
                placeholder: '例如：V2 / 2026-12-03',
              }),
            ),
            h(
              Field,
              { label: '关联需求文档（可选）' },
              h(
                Select,
                {
                  className: 'tp-select',
                  value: designDocId,
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDesignDocId(event.target.value),
                },
                h('option', { value: '' }, '未指定文档'),
                ...items
                  .filter((item) => item.sourceType !== 'design')
                  .map((item) =>
                    h('option', { key: item.id, value: item.id }, `${item.title.slice(0, 24)}（${item.id}）`),
                  ),
              ),
            ),
            h(
              Field,
              { label: '补充说明（可选）' },
              h('textarea', {
                className: 'tp-input',
                rows: 3,
                value: designNote,
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDesignNote(event.target.value),
                placeholder: '例如：以 3.2 节登录失败锁定状态为准；蓝湖标注里有交互说明',
              }),
            ),
            h(
              'div',
              { className: 'tp-stack tp-gap-2' },
              h(
                'div',
                { className: 'tp-row' },
                h(
                  'button',
                  { type: 'button', className: 'tp-btn', onClick: () => designFileRef.current?.click() },
                  '选择导出素材',
                ),
                h('span', { className: 'tp-hint' }, '支持 PNG/JPG/PDF/JSON，最多 6 个，单文件 ≤ 5 MB'),
              ),
              h('input', {
                ref: designFileRef,
                type: 'file',
                accept: '.png,.jpg,.jpeg,.pdf,.json',
                multiple: true,
                className: 'tp-hidden',
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                  pickDesignFiles(event.target.files)
                  if (designFileRef.current) designFileRef.current.value = ''
                },
              }),
              designFiles.length > 0
                ? h(
                    'div',
                    { className: 'tp-tag-input-list' },
                    designFiles.map((file, idx) =>
                      h(
                        'span',
                        { key: `${file.name}-${idx}`, className: 'tp-tag-chip' },
                        h('span', { className: 'tp-tag-chip-text', title: file.name }, file.name),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-tag-chip-remove',
                            'aria-label': `移除 ${file.name}`,
                            onClick: () => setDesignFiles((prev) => prev.filter((_, i) => i !== idx)),
                          },
                          '×',
                        ),
                      ),
                    ),
                  )
                : null,
              h(
                'div',
                { className: 'tp-row' },
                h(
                  'button',
                  { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setExportOpen(true) },
                  '查看导出说明',
                ),
              ),
            ),
            h('p', { className: 'tp-hint' }, '链接会自动去除查询参数；不抓取需登录页面，AI 仅读取上传素材。'),
          )
        : null,
      exportOpen
        ? h(
            Modal,
            {
              title: '设计稿导出说明',
              description: '当前暂不支持设计平台 API 直连，请按以下步骤导出素材后上传，供 AI 结合需求整理。',
              onClose: () => setExportOpen(false),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  'button',
                  { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => setExportOpen(false) },
                  '知道了',
                ),
              ),
            },
            h(
              'ol',
              { className: 'tp-flex-col tp-m-0 tp-gap-1', style: { paddingLeft: 18 } },
              h('li', null, 'Figma：选中目标 Frame → 右侧 Export → 选择 PNG（2x）或 PDF → Export 下载。'),
              h(
                'li',
                null,
                'Figma 标注：如团队使用标注插件（如 Anima、Figma Measure），可导出 JSON 标注文件一并上传。',
              ),
              h('li', null, '蓝湖：切到「标注」模式 → 下载切图（PNG）→ 在标注面板导出 JSON（如团队已开通）。'),
              h('li', null, '上传时不要粘贴包含 token/签名的分享链接；工具会去除链接查询参数，仅保留域名与路径。'),
              h('li', null, 'AI 规范化时会标注「来自设计稿」；缺失素材的内容会进入开放问题，不会生成空解析。'),
            ),
          )
        : null,
      linkOpen
        ? h(
            Modal,
            {
              title: '登记外部链接需求',
              description:
                '登记飞书文档、Confluence 等链接来源与访问说明；本工具不抓取需要登录的页面，正文请在规范化会话中粘贴或由 AI 读取可访问内容。',
              onClose: () => {
                if (!linkBusy) setLinkOpen(false)
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  'button',
                  { type: 'button', className: 'tp-btn', disabled: linkBusy, onClick: () => setLinkOpen(false) },
                  '取消',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: linkBusy,
                    onClick: () => {
                      void submitLink()
                    },
                  },
                  linkBusy ? '保存中…' : '登记链接',
                ),
              ),
            },
            h(ErrorBanner, { error: linkError }),
            h(
              Field,
              { label: '链接标题' },
              h('input', {
                className: 'tp-input',
                value: linkTitle,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setLinkTitle(event.target.value),
                placeholder: '例如：登录失败锁定策略 PRD（飞书）',
                required: true,
              }),
            ),
            h(
              Field,
              { label: '链接 URL' },
              h('input', {
                className: 'tp-input',
                value: linkUrl,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setLinkUrl(event.target.value),
                placeholder: 'https://…',
              }),
            ),
            h(
              Field,
              { label: '访问说明' },
              h('textarea', {
                className: 'tp-input',
                rows: 4,
                value: linkNote,
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setLinkNote(event.target.value),
                placeholder: '例如：需公司账号登录；关键章节：3.2 锁定阈值、4.1 解锁流程',
              }),
            ),
          )
        : null,
      pending && pendingFile
        ? h(
            Modal,
            {
              title: '导入需求文档',
              description:
                '确认后将作为需求文档保存，可用于 AI 拆解业务规则与测试点；接口定义请到「接口自动化 → 接口管理」导入。',
              onClose: () => {
                if (importBusy) return
                setPending(null)
                setPendingFile(null)
                setPendingError(null)
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: importBusy,
                    onClick: () => {
                      setPending(null)
                      setPendingFile(null)
                      setPendingError(null)
                    },
                  },
                  '取消',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: importBusy,
                    onClick: () => {
                      if (pendingFile) void importFile(pendingFile)
                    },
                  },
                  importBusy ? '导入中…' : '确认导入',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-defect-fields' },
              h('dt', null, '文件名'),
              h('dd', null, pending.name),
              h('dt', null, '识别类型'),
              h(
                'dd',
                null,
                pending.pdf
                  ? 'PDF（提取文本层）'
                  : pending.docx
                    ? 'Word 文档（docx）'
                    : pending.openapi
                      ? `接口定义（${pending.format.toUpperCase()}，将按普通文档保存）`
                      : pending.format.toUpperCase(),
              ),
              h('dt', null, '文件大小'),
              h('dd', null, `${(pending.size / 1024).toFixed(1)} KB`),
              h('dt', null, '预估字符'),
              h(
                'dd',
                null,
                pending.docx
                  ? '—（docx 由宿主解析）'
                  : pending.pdf
                    ? '—（宿主提取 PDF 文本层）'
                    : `${pending.chars} 字符`,
              ),
            ),
            h(
              'p',
              { className: 'tp-hint' },
              '支持 MD/TXT/JSON/YAML/DOCX 及可提取文本的 PDF；扫描件/加密件不支持，图片与外部链接请用对应入口登记。',
            ),
            pending.openapi
              ? h(
                  'p',
                  { className: 'tp-hint' },
                  '检测到接口定义内容：文档会整篇保存为需求文档；若需要导入接口清单，请改用「接口自动化 → 接口管理 → 导入接口」。',
                )
              : null,
            pendingError ? h('p', { className: 'tp-field-err' }, pendingError) : null,
          )
        : null,
      selected
        ? h(
            Drawer,
            {
              title: `${selected.id} · ${selected.title}`,
              subtitle: `${selected.format.toUpperCase()} · ${editContent.length} 字符${(selected.version ?? 0) > 0 ? ` · v${selected.version}` : ''}`,
              wide: true,
              backdropDismiss: docViewMode !== 'edit',
              dirty:
                docViewMode === 'edit' &&
                (editTitle !== selected.title ||
                  editContent !== (selected.content ?? '') ||
                  editIteration !== (selected.isIteration === true)),
              headerExtra: h(Seg, {
                value: docViewMode,
                items: [
                  { value: 'edit', label: '编辑' },
                  { value: 'preview', label: '预览' },
                ],
                onChange: (value: string) => setDocViewMode(value as 'edit' | 'preview'),
              }),
              onClose: () => setSelected(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      onClick: () => {
                        const cur = selected
                        setSelected(null)
                        openNormalize(cur)
                      },
                    },
                    '规范化',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      onClick: () => {
                        if (selected.isIteration) void openIterationSession(selected)
                        else void openOrganizeDocSession(selected)
                      },
                    },
                    selected.isIteration ? 'AI 迭代梳理' : 'AI 整理需求',
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => jumpDocTestpoints(selected) },
                    '关联测试点',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm tp-btn-danger',
                      onClick: () => {
                        void removeDoc(selected)
                      },
                    },
                    '删除',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: selected.status === 'draft' ? 'tp-btn' : 'tp-btn tp-btn-primary',
                      disabled: saveBusy || !editTitle.trim(),
                      onClick: () => {
                        void saveDoc(false)
                      },
                    },
                    saveBusy ? '保存中…' : '保存修改',
                  ),
                  selected.status === 'draft'
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-primary',
                          disabled: saveBusy || !editTitle.trim(),
                          onClick: () => {
                            void saveDoc(true)
                          },
                        },
                        saveBusy ? '保存中…' : '保存并确认生效',
                      )
                    : null,
                ),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'div',
              { className: 'tp-drawer-meta-bar' },
              h(Badge, { status: selected.status }),
              sourceTypeBadge(selected)
                ? h('span', { className: 'tp-pill tp-pill-gray' }, sourceTypeBadge(selected))
                : null,
              selected.isIteration ? h('span', { className: 'tp-pill tp-pill-amber' }, '迭代需求') : null,
              h('span', null, `更新于 ${nowText(selected.updatedAt)}`),
            ),
            propagatedHint
              ? h(
                  'div',
                  { className: 'tp-callout tp-callout-warn', role: 'status' },
                  h(
                    'div',
                    { className: 'tp-stack tp-flex-1 tp-gap-1' },
                    h(
                      'span',
                      null,
                      `文档变更已同步标记下游待更新：业务规则 ${propagatedHint.rules} 条、测试点 ${propagatedHint.points} 条、测试用例 ${propagatedHint.cases} 条。`,
                    ),
                    h(
                      'div',
                      { className: 'tp-row tp-gap-1' },
                      propagatedHint.rules > 0
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              onClick: () =>
                                requestPageAction('testsuite', 'business-rules', FUNCTIONAL_ACTIONS.filterRules, {
                                  pendingOnly: true,
                                  label: '仅看待更新规则',
                                }),
                            },
                            '查看待更新规则',
                          )
                        : null,
                      propagatedHint.points > 0
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              onClick: () =>
                                requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, {
                                  docId: selected.id,
                                  pendingOnly: true,
                                  label: `来源 ${selected.id} 待更新`,
                                }),
                            },
                            '查看待更新测试点',
                          )
                        : null,
                      propagatedHint.cases > 0
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              onClick: () =>
                                requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
                                  pendingOnly: true,
                                  label: '仅看待更新用例',
                                }),
                            },
                            '查看待更新用例',
                          )
                        : null,
                    ),
                  ),
                )
              : null,
            (selected.sourceFiles && selected.sourceFiles.length > 0) || selected.sourceDocId
              ? h(
                  DrawerSection,
                  { title: '来源附件与关联信息' },
                  h(
                    'div',
                    { className: 'tp-tag-input-list' },
                    selected.sourceDocId
                      ? h('span', { className: 'tp-pill tp-pill-gray' }, `关联需求：${selected.sourceDocId}`)
                      : null,
                    ...(selected.sourceFiles ?? []).map((src, idx) =>
                      /^https?:\/\//i.test(src)
                        ? h(
                            'a',
                            {
                              key: idx,
                              href: src,
                              target: '_blank',
                              rel: 'noopener noreferrer',
                              className: 'tp-tag-chip',
                              style: { textDecoration: 'none', color: 'var(--tp-fill-primary)' },
                            },
                            h('span', { className: 'tp-tag-chip-text', title: src }, src),
                          )
                        : h(
                            'span',
                            { key: idx, className: 'tp-tag-chip', title: src },
                            h('span', { className: 'tp-tag-chip-text' }, baseFileName(src)),
                          ),
                    ),
                  ),
                )
              : null,
            docViewMode === 'preview'
              ? h(DrawerSection, { title: editTitle || selected.title }, renderMarkdownPreview(h, editContent))
              : h(
                  'div',
                  { className: 'tp-stack' },
                  h(
                    Field,
                    { label: '标题' },
                    h('input', {
                      className: 'tp-input',
                      value: editTitle,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditTitle(event.target.value),
                    }),
                  ),
                  h(
                    Field,
                    { label: '正文（Markdown / 纯文本）' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 14,
                      value: editContent,
                      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setEditContent(event.target.value),
                    }),
                  ),
                  h(
                    'label',
                    { className: 'tp-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: editIteration,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditIteration(event.target.checked),
                    }),
                    '迭代需求（变更点梳理时由 AI 主动提问）',
                  ),
                ),
          )
        : null,
      normDoc
        ? h(
            Drawer,
            {
              title: `需求文档规范化 · ${normDoc.id}`,
              subtitle: `${normDoc.title} · 已填写 ${normFilledTotal}/10 节`,
              wide: true,
              onClose: () => {
                if (!normBusy) setNormDoc(null)
              },
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      onClick: () => setNormShowOrigin((v: boolean) => !v),
                    },
                    normShowOrigin ? '收起原文' : '对照原文',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      onClick: () => {
                        const nextState = !allNormExpanded
                        setNormExpanded(Object.fromEntries(DOC_NORMALIZED_KEYS.map((k) => [k, nextState])))
                      },
                    },
                    allNormExpanded ? '全部折叠' : '展开全部',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(
                    'button',
                    { type: 'button', className: 'tp-btn', disabled: normBusy, onClick: () => setNormDoc(null) },
                    '取消',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn',
                      disabled: normBusy,
                      onClick: () => {
                        void saveNormalize()
                      },
                    },
                    normBusy ? '保存中…' : '保存草稿',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-primary',
                      disabled: normBusy,
                      onClick: () => {
                        void confirmNormalize()
                      },
                    },
                    '确认规范化',
                  ),
                ),
              ),
            },
            h(ErrorBanner, { error }),
            normNotice ? h('div', { className: 'tp-callout tp-callout-success' }, h('span', null, normNotice)) : null,
            h(
              'div',
              { className: 'tp-row tp-items-center tp-flex-wrap tp-gap-2' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  onClick: () => {
                    void openNormalizeSession(normDoc)
                  },
                },
                'AI 整理（测试模式）',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  onClick: () => {
                    setNormImportError(null)
                    setNormImportOpen(true)
                  },
                },
                '导入 AI 回复',
              ),
              h('span', { className: 'tp-hint' }, '原文与规范化同时保留，引用请逐字摘录原文片段。'),
            ),
            normShowOrigin
              ? h(
                  DrawerSection,
                  { title: `原文速览（${(normDoc.content ?? '').length} 字符）` },
                  h(
                    'div',
                    { style: { maxHeight: 220, overflowY: 'auto' } },
                    renderMarkdownPreview(h, normDoc.content ?? ''),
                  ),
                )
              : null,
            h(
              'div',
              { className: 'tp-accordion' },
              DOC_NORMALIZED_KEYS.map((key) => {
                const sec = normSections[key] ?? { text: '', refs: [] }
                const isOpen = Boolean(normExpanded[key])
                const hasText = Boolean(sec.text?.trim())
                return h(
                  'div',
                  { key, className: 'tp-accordion-item' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-accordion-head',
                      'aria-expanded': isOpen,
                      onClick: () => setNormExpanded((prev) => ({ ...prev, [key]: !prev[key] })),
                    },
                    h('span', null, DOC_NORMALIZED_LABELS[key]),
                    h(
                      'span',
                      { className: 'tp-accordion-meta' },
                      hasText
                        ? h('span', { className: 'tp-pill tp-pill-green' }, '已填')
                        : h('span', { className: 'tp-pill tp-pill-gray' }, '空'),
                      sec.refs.length > 0 ? h('span', null, `${sec.refs.length} 条引用`) : null,
                      h('span', { 'aria-hidden': 'true' }, isOpen ? '▴' : '▾'),
                    ),
                  ),
                  isOpen
                    ? h(
                        'div',
                        { className: 'tp-accordion-body' },
                        h(
                          Field,
                          { label: '章节内容' },
                          h('textarea', {
                            className: 'tp-input',
                            rows: 4,
                            value: sec.text,
                            placeholder: `填写「${DOC_NORMALIZED_LABELS[key]}」要点…`,
                            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) =>
                              updateSection(key, { text: event.target.value }),
                          }),
                        ),
                        h(
                          Field,
                          { label: '原文引用片段（逐条添加）' },
                          h(TagInput, {
                            value: sec.refs,
                            onChange: (nextRefs) => updateSection(key, { refs: nextRefs }),
                            placeholder: '输入原文逐字片段后按回车添加',
                            addLabel: '添加引用',
                          }),
                        ),
                      )
                    : null,
                )
              }),
            ),
          )
        : null,
      normImportOpen
        ? h(
            Modal,
            {
              title: '导入 AI 规范化回复',
              description: '将测试模式会话返回的 JSON 粘贴到下方；导入后仅生成可编辑草稿，需人工校对并确认。',
              onClose: () => {
                if (!normBusy) setNormImportOpen(false)
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setNormImportOpen(false) }, '取消'),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: !normImportText.trim(),
                    onClick: importNormalizeReply,
                  },
                  '导入草案',
                ),
              ),
            },
            h(
              Field,
              { label: 'AI 返回的 JSON' },
              h('textarea', {
                className: 'tp-input',
                rows: 10,
                value: normImportText,
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setNormImportText(event.target.value),
                placeholder: '粘贴包含 normalized 或 10 个章节字段的 JSON…',
              }),
            ),
            normImportError ? h('p', { className: 'tp-field-err' }, normImportError) : null,
          )
        : null,
    )
  }

  return { renderDocsOverlays }
}
