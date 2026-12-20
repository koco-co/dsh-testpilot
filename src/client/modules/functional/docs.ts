/**
 * 项目文档视图（接入菜单、筛选与分页、详情编辑与预览、下游影响提示、手风琴式规范化）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { FUNCTIONAL_ACTIONS, type DocItem } from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

const DOC_NORMALIZED_KEYS = [
  'background',
  'goal',
  'roles',
  'scope',
  'mainFlow',
  'rules',
  'exceptions',
  'acceptance',
  'openQuestions',
  'sources',
] as const
const DOC_NORMALIZED_LABELS: Record<(typeof DOC_NORMALIZED_KEYS)[number], string> = {
  background: '背景与问题',
  goal: '目标与范围',
  roles: '角色与场景',
  scope: '功能清单',
  mainFlow: '主流程',
  rules: '业务规则',
  exceptions: '异常与边界',
  acceptance: '验收标准',
  openQuestions: '开放问题',
  sources: '来源引用',
}
type DocSection = { text: string; refs: string[] }
const emptyDocSections = (): Record<string, DocSection> =>
  Object.fromEntries(DOC_NORMALIZED_KEYS.map((key) => [key, { text: '', refs: [] }])) as Record<string, DocSection>
const sectionsOf = (doc: DocItem): Record<string, DocSection> => {
  const base = emptyDocSections()
  const saved = doc.normalized ?? {}
  for (const key of DOC_NORMALIZED_KEYS) {
    const section = saved[key]
    if (section) base[key] = { text: section.text ?? '', refs: Array.isArray(section.refs) ? [...section.refs] : [] }
  }
  return base
}

function countFilledSections(doc: DocItem): number {
  const saved = doc.normalized ?? {}
  let count = 0
  for (const key of DOC_NORMALIZED_KEYS) {
    if (saved[key]?.text?.trim()) count += 1
  }
  return count
}

function sourceTypeBadge(doc: DocItem): string | null {
  if (doc.sourceType === 'pdf') return 'PDF'
  if (doc.sourceType === 'image') return '图片'
  if (doc.sourceType === 'link') return '链接'
  if (doc.sourceType === 'design') return doc.designPlatform === 'figma' ? 'Figma' : doc.designPlatform === 'lanhu' ? '蓝湖' : '设计稿'
  return null
}

function baseFileName(raw: string): string {
  const cleaned = raw.trim()
  if (/^https?:\/\//i.test(cleaned)) return cleaned
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || cleaned
}

/** 纯 React 轻量 Markdown 预览（无 dangerouslySetInnerHTML），改善长篇需求阅读体验。 */
function renderMarkdownPreview(h: typeof React.createElement, text: string): JSX.Element {
  const raw = text.trim()
  if (!raw) return h('div', { className: 'tp-hint' }, '正文为空')
  const lines = raw.split(/\r?\n/)
  const nodes: JSX.Element[] = []
  let idx = 0
  let key = 0
  while (idx < lines.length) {
    const line = lines[idx]
    const trimmed = line.trim()
    if (!trimmed) {
      idx += 1
      continue
    }
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = []
      idx += 1
      while (idx < lines.length && !lines[idx].trim().startsWith('```')) {
        codeLines.push(lines[idx])
        idx += 1
      }
      idx += 1
      nodes.push(h('pre', { key: key++, className: 'tp-code', style: { margin: '6px 0' } }, codeLines.join('\n')))
      continue
    }
    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      const level = heading[1].length
      const fontSize = level === 1 ? 17 : level === 2 ? 15 : 14
      nodes.push(
        h('div', { key: key++, style: { fontSize, fontWeight: 600, marginTop: level === 1 ? 10 : 8, marginBottom: 4, color: 'var(--tp-text-primary)' } }, heading[2]),
      )
      idx += 1
      continue
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = []
      while (idx < lines.length && /^[-*•]\s+/.test(lines[idx].trim())) {
        items.push(lines[idx].trim().replace(/^[-*•]\s+/, ''))
        idx += 1
      }
      nodes.push(
        h(
          'ul',
          { key: key++, style: { margin: '4px 0 8px', paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 4 } },
          items.map((item, i) => h('li', { key: i, style: { lineHeight: 1.6 } }, item)),
        ),
      )
      continue
    }
    if (/^\d+[.、)]\s+/.test(trimmed)) {
      const items: string[] = []
      while (idx < lines.length && /^\d+[.、)]\s+/.test(lines[idx].trim())) {
        items.push(lines[idx].trim().replace(/^\d+[.、)]\s+/, ''))
        idx += 1
      }
      nodes.push(
        h(
          'ol',
          { key: key++, style: { margin: '4px 0 8px', paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 4 } },
          items.map((item, i) => h('li', { key: i, style: { lineHeight: 1.6 } }, item)),
        ),
      )
      continue
    }
    const para: string[] = [line]
    idx += 1
    while (
      idx < lines.length &&
      lines[idx].trim() &&
      !lines[idx].trim().startsWith('#') &&
      !lines[idx].trim().startsWith('```') &&
      !/^[-*•]\s+/.test(lines[idx].trim()) &&
      !/^\d+[.、)]\s+/.test(lines[idx].trim())
    ) {
      para.push(lines[idx])
      idx += 1
    }
    nodes.push(h('p', { key: key++, className: 'tp-drawer-text-block', style: { margin: '0 0 8px' } }, para.join('\n')))
  }
  return h('div', { className: 'tp-stack', style: { gap: 4 } }, ...nodes)
}

export function createDocsSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageMemory,
    requestPageAction,
    nowText,
    Badge,
    Select,
    Seg,
    FilterBar,
    ActionMenu,
    RowActions,
    TagInput,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    Field,
    InfoTip,
    Modal,
    Pager,
    usePaged,
    confirmDialog,
    showToast,
    startTestModeAiTask,
  } = kit

  function DocsTab(): JSX.Element {
    const [search, setSearch] = usePageMemory('docs:search', '')
    const [statusFilter, setStatusFilter] = usePageMemory('docs:status', '')
    const [sourceFilter, setSourceFilter] = usePageMemory('docs:source', '')
    const docs = useLoad<{ items: DocItem[] }>(() => call(`/tp/api/docs${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`), [search])

    const [selected, setSelected] = useState<DocItem | null>(null)
    const [docViewMode, setDocViewMode] = useState<'edit' | 'preview'>('edit')
    const [editTitle, setEditTitle] = useState('')
    const [editContent, setEditContent] = useState('')
    const [editIteration, setEditIteration] = useState(false)
    const [saveBusy, setSaveBusy] = useState(false)
    const [propagatedHint, setPropagatedHint] = useState<{ rules: number; points: number; cases: number } | null>(null)

    const [createOpen, setCreateOpen] = useState(false)
    const [formIteration, setFormIteration] = useState(false)
    const [title, setTitle] = useState('')
    const [content, setContent] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [importBusy, setImportBusy] = useState(false)
    const [importMessage, setImportMessage] = useState<string | null>(null)
    useEffect(() => {
      if (importMessage) showToast.success(importMessage)
    }, [importMessage])
    const [pendingFile, setPendingFile] = useState<File | null>(null)
    const [pendingError, setPendingError] = useState<string | null>(null)
    const [pending, setPending] = useState<{ name: string; format: string; size: number; chars: number; openapi: boolean; docx: boolean; pdf: boolean } | null>(null)
    const fileRef = React.useRef<HTMLInputElement | null>(null)
    const imageRef = React.useRef<HTMLInputElement | null>(null)
    const [imageBusy, setImageBusy] = useState(false)

    const [linkOpen, setLinkOpen] = useState(false)
    const [linkTitle, setLinkTitle] = useState('')
    const [linkUrl, setLinkUrl] = useState('')
    const [linkNote, setLinkNote] = useState('')
    const [linkBusy, setLinkBusy] = useState(false)
    const [linkError, setLinkError] = useState<string | null>(null)

    const [sourceHint, setSourceHint] = useState<string | null>(null)
    const [designOpen, setDesignOpen] = useState(false)
    const [exportOpen, setExportOpen] = useState(false)
    const [designPlatform, setDesignPlatform] = useState<'figma' | 'lanhu' | 'other'>('figma')
    const [designTitle, setDesignTitle] = useState('')
    const [designUrl, setDesignUrl] = useState('')
    const [designVersion, setDesignVersion] = useState('')
    const [designNote, setDesignNote] = useState('')
    const [designFiles, setDesignFiles] = useState<File[]>([])
    const [designDocId, setDesignDocId] = useState('')
    const [designBusy, setDesignBusy] = useState(false)
    const [designError, setDesignError] = useState<string | null>(null)
    const designFileRef = React.useRef<HTMLInputElement | null>(null)

    const [normDoc, setNormDoc] = useState<DocItem | null>(null)
    const [normSections, setNormSections] = useState<Record<string, DocSection>>(emptyDocSections())
    const [normExpanded, setNormExpanded] = useState<Record<string, boolean>>({})
    const [normShowOrigin, setNormShowOrigin] = useState(false)
    const [normBusy, setNormBusy] = useState(false)
    const [normNotice, setNormNotice] = useState<string | null>(null)
    const [normImportOpen, setNormImportOpen] = useState(false)
    const [normImportText, setNormImportText] = useState('')
    const [normImportError, setNormImportError] = useState<string | null>(null)

    const openNormalize = (doc: DocItem): void => {
      const sections = sectionsOf(doc)
      setNormDoc(doc)
      setNormSections(sections)
      // 默认展开已填章节（最多前 3 个），若都未填则展开前 2 个，避免一屏铺开 20 个输入框
      const initialExpanded: Record<string, boolean> = {}
      const filledKeys = DOC_NORMALIZED_KEYS.filter((k) => sections[k]?.text?.trim())
      const toOpen = filledKeys.length > 0 ? filledKeys.slice(0, 3) : DOC_NORMALIZED_KEYS.slice(0, 2)
      for (const key of toOpen) initialExpanded[key] = true
      setNormExpanded(initialExpanded)
      setNormShowOrigin(false)
      setNormNotice(null)
      setError(null)
    }

    const updateSection = (key: string, patch: Partial<DocSection>): void => {
      setNormSections((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }))
    }

    const saveNormalize = async (silent = false): Promise<DocItem | null> => {
      if (!normDoc) return null
      setNormBusy(true)
      setError(null)
      try {
        const data = await call(`/tp/api/docs/${normDoc.id}/normalize`, {
          method: 'POST',
          body: JSON.stringify({ normalized: normSections }),
        })
        const item = data.item as DocItem
        setNormDoc(item)
        docs.reload()
        if (!silent) setNormNotice(`已保存规范化草稿：${item.id}`)
        return item
      } catch (err) {
        setError(toErrorMessage(err))
        return null
      } finally {
        setNormBusy(false)
      }
    }

    const confirmNormalize = async (): Promise<void> => {
      if (!normDoc) return
      const saved = await saveNormalize(true)
      if (!saved) return
      setNormBusy(true)
      try {
        const data = await call(`/tp/api/docs/${saved.id}/normalize/confirm`, { method: 'POST', body: '{}' })
        const item = data.item as DocItem
        setNormDoc(item)
        setImportMessage(`规范化已确认：${item.id}（v${item.version ?? 1}），可继续拆解功能模块与测试点。`)
        docs.reload()
        setNormDoc(null)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setNormBusy(false)
      }
    }

    const openOrganizeDocSession = async (doc: DocItem): Promise<void> => {
      try {
        await startTestModeAiTask({
          title: `拆解需求文档并生成规则与测试点：${doc.title}`,
          skill: 'requirement-design',
          instruction: [
            '请依据 `requirement-design` 技能的标准流程处理下方需求文档：',
            '1. 先查重当前工作区已有的功能模块、业务规则、测试点与待澄清事项，避免重复创建。',
            '2. 梳理对应功能模块（缺失时先创建模块草稿），沉淀核心业务规则草稿并绑定 `moduleId`。',
            '3. 围绕正常主流程、边界值、异常与容错、安全与越权、兼容与并发五个维度生成测试点草稿（携带 `moduleId` 与 `docId`），全部保持 `draft` 状态。',
            '4. 若原文存在未写明的约束或歧义，不要臆造——调用 `create_clarifications` 以结构化字段（background / impact / options）写入待澄清事项。',
          ].join('\n'),
          context: [
            `文档编号：${doc.id}`,
            `标题：${doc.title}`,
            `状态：${doc.status}｜规范化：${doc.normalizeStatus ?? 'draft'}`,
            `需求正文（截断至 6000 字符）：\n${(doc.content ?? '').slice(0, 6000)}`,
          ].join('\n'),
        })
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const openNormalizeSession = async (doc: DocItem): Promise<void> => {
      try {
        const sourceNote =
          doc.sourceType === 'image'
            ? '本需求来源为图片：请读取下方图片文件路径（可用文件读取能力查看图片内容），引用时在 refs 中标注图片文件名；无法识别或看不清的内容写入 openQuestions 并提示用户补充文字，不要编造。'
            : doc.sourceType === 'link'
              ? '本需求来源为外部链接：若当前会话无法访问该链接内容，请让用户粘贴正文或提供可访问文本，不要抓取需要登录的页面，也不要编造。'
              : doc.sourceType === 'pdf'
                ? '本需求来自 PDF 文本层提取：引用原文时在 refs 中标注来源 PDF 文件名。'
                : doc.sourceType === 'design'
                  ? '本需求来源为设计稿：上下文给出设计稿平台与导出素材路径（图片/PDF/JSON），请结合素材整理，看不清或无法读取的交互写入 openQuestions 并提示补充文字，不要编造图层或交互细节。'
                  : ''
        await startTestModeAiTask({
          title: `需求文档规范化：${doc.title}`,
          skill: 'requirement-design',
          instruction:
            '请读取下方需求原文，按 10 个固定章节整理规范化草稿（background/goal/roles/scope/mainFlow/rules/exceptions/acceptance/openQuestions/sources），每个章节包含 text 与 refs（原文片段引用，必须逐字摘录）。' +
            '\n请优先直接调用 `save_doc_normalized_draft`（传入 docId 与 normalized 对象）将草稿写入平台，不要直接写入正式业务规则或测试点；完成后告知用户刷新文档页即可核对并确认（仅当工具不可用时才输出 JSON 代码块供手动导入）。' +
            (sourceNote ? '\n' + sourceNote : ''),
          context: [
            `文档编号：${doc.id}`,
            `标题：${doc.title}`,
            `接入方式：${doc.sourceType ?? 'file'}｜来源文件：${(doc.sourceFiles ?? []).join('、') || '—'}`,
            doc.sourceType === 'image' ? `图片文件（可在会话中读取）：${(doc.sourceFiles ?? []).join('、') || '—'}` : '',
            doc.sourceType === 'link' ? `外部链接：${(doc.sourceFiles ?? []).join('、') || '—'}（如无法访问请要求用户粘贴正文）` : '',
            doc.sourceType === 'design' ? `设计稿素材（可在会话中读取）：${(doc.sourceFiles ?? []).join('、') || '—'}` : '',
            '字段契约：background 背景与问题 / goal 目标与范围 / roles 角色与场景 / scope 功能清单 / mainFlow 主流程 / rules 业务规则 / exceptions 异常与边界 / acceptance 验收标准 / openQuestions 开放问题 / sources 来源引用',
            `需求原文（截断至 6000 字符）：\n${(doc.content ?? '').slice(0, 6000)}`,
          ].filter(Boolean).join('\n'),
        })
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const openIterationSession = async (doc: DocItem): Promise<void> => {
      try {
        await startTestModeAiTask({
          title: `迭代需求梳理：${doc.title}`,
          skill: 'requirement-design',
          instruction: [
            '这是一个「迭代需求」（仅有简要描述或截图），请按技能中的「迭代需求梳理协议」执行：',
            '1. 先用 list_function_modules、list_business_rules、list_test_points、list_documents 核查既有资产，必要时用 get_source_overview 查看源码现状；',
            '2. 输出本次变更点、受影响功能模块、可能受影响的既有规则、建议核查的源码位置；',
            '3. 最多提出 5 个高价值问题，调用 create_clarifications 写入待澄清事项草稿，并使用结构化字段 background（为什么问）、impact（影响哪个模块/规则）与 options（2–4 个候选方案，含 label/description/recommended），便于用户直接点选确认；',
            '4. 在用户回答问题前，不要创建正式测试点或业务规则；不要编造需求中没有的信息。',
          ].join('\n'),
          context: [
            `文档编号：${doc.id}`,
            `标题：${doc.title}`,
            `接入方式：${doc.sourceType ?? 'file'}｜迭代需求：是`,
            doc.isIteration && doc.sourceDocId ? `来源文档：${doc.sourceDocId}` : '',
            `需求原文（截断至 6000 字符）：\n${(doc.content ?? '').slice(0, 6000)}`,
          ].filter(Boolean).join('\n'),
        })
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const importNormalizeReply = (): void => {
      setNormImportError(null)
      try {
        const start = normImportText.indexOf('{')
        const end = normImportText.lastIndexOf('}')
        if (start < 0 || end <= start) throw new Error('未找到 JSON 对象，请粘贴 AI 返回的完整 JSON')
        const parsed = JSON.parse(normImportText.slice(start, end + 1)) as Record<string, unknown>
        const source = (parsed.normalized ?? parsed) as Record<string, unknown>
        const next = emptyDocSections()
        const nextExpanded: Record<string, boolean> = {}
        let filled = 0
        for (const key of DOC_NORMALIZED_KEYS) {
          const value = source[key]
          if (!value) continue
          if (typeof value === 'string') {
            next[key] = { text: value, refs: [] }
            if (value.trim()) {
              filled += 1
              nextExpanded[key] = true
            }
            continue
          }
          if (typeof value === 'object') {
            const section = value as { text?: unknown; refs?: unknown }
            const text = typeof section.text === 'string' ? section.text : ''
            const refs = Array.isArray(section.refs) ? section.refs.filter((ref): ref is string => typeof ref === 'string') : []
            next[key] = { text, refs }
            if (text.trim()) {
              filled += 1
              nextExpanded[key] = true
            }
          }
        }
        if (filled === 0) throw new Error('JSON 中没有可识别的章节内容')
        setNormSections(next)
        setNormExpanded(nextExpanded)
        setNormImportOpen(false)
        setNormImportText('')
        setNormNotice(`已导入 ${filled} 个章节的规范化草稿，请校对后确认`)
      } catch (err) {
        setNormImportError(toErrorMessage(err))
      }
    }

    const importFile = async (file: File): Promise<void> => {
      setImportBusy(true)
      setError(null)
      setPendingError(null)
      setImportMessage(null)
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result ?? ''))
          reader.onerror = () => reject(new Error('读取文件失败'))
          reader.readAsDataURL(file)
        })
        const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
        const data = await call('/tp/api/docs/import', {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, base64 }),
        })
        setImportMessage(`已导入 ${data.item.id}（${data.item.format}，${String(data.item.content ?? '').length} 字符）`)
        setPending(null)
        setPendingFile(null)
        docs.reload()
      } catch (err) {
        setPendingError(toErrorMessage(err))
      } finally {
        setImportBusy(false)
        if (fileRef.current) fileRef.current.value = ''
      }
    }

    const pickImage = async (file: File): Promise<void> => {
      setImportMessage(null)
      setSourceHint(null)
      setError(null)
      const ext = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')).toLowerCase() : ''
      if (!['.png', '.jpg', '.jpeg'].includes(ext)) {
        setError(`图片仅支持 PNG / JPG（当前：${ext || '未知格式'}）`)
        return
      }
      if (file.size > 5 * 1024 * 1024) {
        setError(`图片过大（${(file.size / 1024 / 1024).toFixed(1)} MB），单张上限 5 MB`)
        return
      }
      setImageBusy(true)
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result ?? ''))
          reader.onerror = () => reject(new Error('读取图片失败'))
          reader.readAsDataURL(file)
        })
        const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
        const uploaded = (await call('/tp/api/uploads', {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, content: base64, encoding: 'base64' }),
        })) as { filePath: string; size: number }
        const bareName = file.name.replace(/\.[^.]+$/, '').trim() || '图片需求'
        const data = (await call('/tp/api/docs', {
          method: 'POST',
          body: JSON.stringify({
            title: `${bareName}（图片需求）`.slice(0, 200),
            content: `图片来源需求：${file.name}（已作为需求附件登记，共 ${(uploaded.size / 1024).toFixed(1)} KB）。请在规范化会话中结合图片内容整理；引用时标注图片文件名，看不清的内容请提示补充文字，不要编造。`,
            format: 'image',
            sourceType: 'image',
            sourceFiles: [uploaded.filePath],
          }),
        })) as { item: DocItem }
        setImportMessage(`已登记图片来源 ${data.item.id}（图片：${file.name}），可在行内点「规范化」结合图片整理。`)
        docs.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setImageBusy(false)
        if (imageRef.current) imageRef.current.value = ''
      }
    }

    const submitLink = async (): Promise<void> => {
      setLinkBusy(true)
      setLinkError(null)
      try {
        const url = linkUrl.trim()
        if (!linkTitle.trim()) throw new Error('请填写链接标题')
        if (!/^https?:\/\//i.test(url)) throw new Error('链接需以 http:// 或 https:// 开头')
        const data = (await call('/tp/api/docs', {
          method: 'POST',
          body: JSON.stringify({
            title: linkTitle.trim(),
            content: `外部链接需求：${url}\n访问说明：${linkNote.trim() || '（未填写）'}`,
            format: 'link',
            sourceType: 'link',
            sourceFiles: [url],
          }),
        })) as { item: DocItem }
        setImportMessage(`已登记外部链接 ${data.item.id}（${url}）。`)
        setLinkOpen(false)
        setLinkTitle('')
        setLinkUrl('')
        setLinkNote('')
        docs.reload()
      } catch (err) {
        setLinkError(toErrorMessage(err))
      } finally {
        setLinkBusy(false)
      }
    }

    const pickDesignFiles = (fileList: FileList | null): void => {
      setDesignError(null)
      if (!fileList) return
      const next: File[] = []
      for (const file of Array.from(fileList)) {
        const ext = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')).toLowerCase() : ''
        if (!['.png', '.jpg', '.jpeg', '.pdf', '.json'].includes(ext)) {
          setDesignError(`导出素材仅支持 PNG/JPG/PDF/JSON（收到：${file.name}）`)
          return
        }
        if (file.size > 5 * 1024 * 1024) {
          setDesignError(`素材过大（${file.name}），单文件上限 5 MB`)
          return
        }
        next.push(file)
      }
      setDesignFiles((prev) => [...prev, ...next].slice(0, 6))
    }

    const sanitizeDesignUrl = (raw: string): string => {
      const trimmed = raw.trim()
      if (!trimmed) return ''
      try {
        const url = new URL(trimmed)
        if (!/^https?:$/i.test(url.protocol)) return ''
        return `${url.origin}${url.pathname}`.replace(/\/$/, '')
      } catch {
        return ''
      }
    }

    const submitDesign = async (): Promise<void> => {
      setDesignBusy(true)
      setDesignError(null)
      setError(null)
      try {
        if (!designTitle.trim()) throw new Error('请填写设计稿标题')
        if (!designUrl.trim() && designFiles.length === 0) {
          throw new Error('请至少提供设计稿链接或上传导出素材（PNG/JPG/PDF/JSON）')
        }
        if (designUrl.trim() && !sanitizeDesignUrl(designUrl)) throw new Error('设计稿链接需为 http(s) 地址')
        const platformLabel = designPlatform === 'figma' ? 'Figma' : designPlatform === 'lanhu' ? '蓝湖' : '其他设计平台'
        if (designUrl.trim() && /[?&](token|access_token|sign|signature|code)=/i.test(designUrl)) {
          setSourceHint('已自动去除链接中的查询参数，避免把访问令牌等敏感信息写入需求内容与日志。')
        }
        const paths: string[] = []
        for (const file of designFiles) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result ?? ''))
            reader.onerror = () => reject(new Error('读取素材失败'))
            reader.readAsDataURL(file)
          })
          const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
          const uploaded = (await call('/tp/api/uploads', {
            method: 'POST',
            body: JSON.stringify({ fileName: file.name, content: base64, encoding: 'base64' }),
          })) as { filePath: string }
          paths.push(uploaded.filePath)
        }
        const safeUrl = sanitizeDesignUrl(designUrl)
        const linked = designDocId.trim()
        const data = (await call('/tp/api/docs', {
          method: 'POST',
          body: JSON.stringify({
            title: designTitle.trim().slice(0, 200),
            content: [
              `设计稿来源：${platformLabel}`,
              `设计稿链接：${safeUrl || '（未提供，仅上传导出素材）'}`,
              `版本 / 更新时间：${designVersion.trim() || '未标注'}`,
              `关联需求文档：${linked || '（未关联）'}`,
              `导出素材：${designFiles.map((file) => file.name).join('、') || '（未上传，仅登记链接）'}`,
              `补充说明：${designNote.trim() || '（无）'}`,
              '提示：设计稿链接不包含访问令牌；AI 解析需结合导出素材，无法读取的图层/交互会进入开放问题。',
            ].join('\n'),
            format: 'design',
            sourceType: 'design',
            designPlatform,
            sourceFiles: [...(safeUrl ? [safeUrl] : []), ...paths],
            sourceDocId: linked || null,
          }),
        })) as { item: DocItem }
        setImportMessage(
          designFiles.length > 0
            ? `已登记设计稿 ${data.item.id}（${platformLabel}，导出素材 ${designFiles.length} 个）${linked ? `，已关联 ${linked}` : ''}。`
            : `已登记设计稿链接 ${data.item.id}（${platformLabel}）；建议补充 PNG/PDF 导出素材以便 AI 完整读取。`,
        )
        setDesignOpen(false)
        setDesignTitle('')
        setDesignUrl('')
        setDesignVersion('')
        setDesignNote('')
        setDesignFiles([])
        setDesignDocId('')
        docs.reload()
      } catch (err) {
        setDesignError(toErrorMessage(err))
      } finally {
        setDesignBusy(false)
      }
    }

    const pickFile = async (file: File): Promise<void> => {
      setImportMessage(null)
      setPendingError(null)
      const ext = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')).toLowerCase() : ''
      if (!['.md', '.markdown', '.txt', '.json', '.yaml', '.yml', '.docx', '.pdf'].includes(ext)) {
        setError(`不支持的文件格式${ext ? '：' + ext : ''}，仅支持 .md / .markdown / .txt / .json / .yaml / .yml / .docx / .pdf；图片请用「上传图片」，外部链接请用「登记链接」`)
        return
      }
      if (file.size > 6 * 1024 * 1024) {
        setError(`文件过大（${(file.size / 1024 / 1024).toFixed(1)} MB），单个文档上限 6 MB`)
        return
      }
      let chars = 0
      let openapi = false
      if (ext !== '.docx' && ext !== '.pdf') {
        try {
          const text = await file.text()
          chars = text.length
          openapi = /["']?openapi["']?\s*:/.test(text) || /["']?swagger["']?\s*:/.test(text)
        } catch {
          chars = 0
        }
      }
      setError(null)
      setPendingFile(file)
      setPending({
        name: file.name,
        format: ext.replace('.', ''),
        size: file.size,
        chars,
        openapi: openapi && (ext === '.json' || ext === '.yaml' || ext === '.yml'),
        docx: ext === '.docx',
        pdf: ext === '.pdf',
      })
    }

    const removeDoc = async (doc: DocItem): Promise<void> => {
      const ok = await confirmDialog(`确定删除文档「${doc.title}」吗？删除后不可恢复；被测试点引用的文档需先解除引用。`, {
        title: '删除需求文档',
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!ok) return
      try {
        await call(`/tp/api/docs/${doc.id}`, { method: 'DELETE' })
        if (selected?.id === doc.id) setSelected(null)
        setImportMessage(`已删除需求文档 ${doc.id}`)
        docs.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const submitCreate = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!title.trim()) return
      setBusy(true)
      setError(null)
      try {
        const res = await call('/tp/api/docs', {
          method: 'POST',
          body: JSON.stringify({ title: title.trim(), content, format: 'md', isIteration: formIteration }),
        })
        setTitle('')
        setContent('')
        setFormIteration(false)
        setCreateOpen(false)
        setImportMessage(`已新建需求文档 ${res?.item?.id ?? ''}`)
        docs.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const confirmDoc = async (id: string): Promise<void> => {
      try {
        await call(`/tp/api/docs/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
        setImportMessage(`文档 ${id} 已确认生效`)
        docs.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const openDoc = (doc: DocItem): void => {
      setSelected(doc)
      setEditTitle(doc.title)
      setEditContent(doc.content ?? '')
      setEditIteration(doc.isIteration === true)
      setDocViewMode('edit')
      setPropagatedHint(null)
      setError(null)
    }

    const saveDoc = async (andConfirm = false): Promise<void> => {
      if (!selected || !editTitle.trim()) return
      setSaveBusy(true)
      setError(null)
      try {
        const body: Record<string, unknown> = {
          title: editTitle.trim(),
          content: editContent,
          isIteration: editIteration,
          ...(andConfirm ? { status: 'confirmed' } : {}),
          ...(typeof selected.version === 'number' ? { expectedVersion: selected.version } : {}),
          ...(selected.updatedAt ? { expectedUpdatedAt: selected.updatedAt } : {}),
        }
        const data = await call(`/tp/api/docs/${selected.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        })
        const updated = data.item as DocItem
        setSelected(updated)
        const prop = data.propagated as { rules?: number; points?: number; cases?: number } | undefined
        const totalProp = (prop?.rules ?? 0) + (prop?.points ?? 0) + (prop?.cases ?? 0)
        if (totalProp > 0) {
          setPropagatedHint({ rules: prop?.rules ?? 0, points: prop?.points ?? 0, cases: prop?.cases ?? 0 })
        } else {
          setPropagatedHint(null)
        }
        setImportMessage(andConfirm ? `已保存并确认生效：${updated.id}` : `已保存修改：${updated.id}`)
        docs.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) docs.reload()
      } finally {
        setSaveBusy(false)
      }
    }

    const jumpDocTestpoints = (doc: DocItem): void => {
      requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, {
        docId: doc.id,
        label: `来源文档：${doc.title}（${doc.id}）`,
      })
    }

    const items = docs.data?.items ?? []
    const filtered = items.filter((doc) => {
      if (statusFilter && doc.status !== statusFilter) return false
      if (sourceFilter === 'iteration') {
        if (!doc.isIteration) return false
      } else if (sourceFilter === 'file') {
        if (doc.sourceType && doc.sourceType !== 'file') return false
      } else if (sourceFilter) {
        if (doc.sourceType !== sourceFilter) return false
      }
      return true
    })
    const pagedDocs = usePaged(filtered)
    const activeFilterCount = [search.trim(), statusFilter, sourceFilter].filter(Boolean).length

    const normFilledTotal = DOC_NORMALIZED_KEYS.filter((k) => normSections[k]?.text?.trim()).length
    const allNormExpanded = DOC_NORMALIZED_KEYS.every((k) => normExpanded[k])

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: docs.error ?? error }),
      importMessage
        ? h(
            'div',
            { className: 'tp-callout tp-callout-success', role: 'status' },
            h('span', null, importMessage),
            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setImportMessage(null) }, '知道了'),
          )
        : null,
      sourceHint
        ? h(
            'div',
            { className: 'tp-callout tp-callout-info', role: 'status' },
            h('span', null, sourceHint),
            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setSourceHint(null) }, '知道了'),
          )
        : null,
      h('input', {
        ref: fileRef,
        type: 'file',
        accept: '.md,.markdown,.txt,.json,.yaml,.yml,.docx,.pdf',
        style: { display: 'none' },
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0]
          if (file) void pickFile(file)
        },
      }),
      h('input', {
        ref: imageRef,
        type: 'file',
        accept: '.png,.jpg,.jpeg',
        style: { display: 'none' },
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0]
          if (file) void pickImage(file)
        },
      }),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'h3',
            null,
            `需求文档（${filtered.length}${filtered.length !== items.length ? ` / ${items.length}` : ''}）`,
            h(InfoTip, {
              text: '保留原文与规范化章节（确认后作为正式规则/测试点依据）；支持 MD/TXT/JSON/YAML/DOCX/PDF，图片、外部链接与设计稿按附件登记。',
            }),
          ),
          h(
            'div',
            { className: 'tp-toolbar' },
            h(ActionMenu, {
              label: importBusy ? '导入中…' : imageBusy ? '上传中…' : '导入 / 登记',
              disabled: importBusy || imageBusy,
              items: [
                { key: 'upload-doc', label: '上传文档（MD/TXT/DOCX/PDF…）', onClick: () => fileRef.current?.click() },
                { key: 'upload-img', label: '上传图片需求（PNG/JPG）', onClick: () => imageRef.current?.click() },
                {
                  key: 'link',
                  label: '登记外部链接（飞书 / Confluence）',
                  onClick: () => {
                    setLinkError(null)
                    setLinkOpen(true)
                  },
                },
                {
                  key: 'design',
                  label: '登记设计稿（Figma / 蓝湖）',
                  onClick: () => {
                    setDesignError(null)
                    setDesignOpen(true)
                  },
                },
                { key: 'export-guide', label: '设计稿导出说明', onClick: () => setExportOpen(true) },
              ],
            }),
            h('button', { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => { setError(null); setCreateOpen(true) } }, '新建文档'),
          ),
        ),
        h(
          FilterBar,
          {
            activeCount: activeFilterCount,
            onReset: () => {
              setSearch('')
              setStatusFilter('')
              setSourceFilter('')
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: search,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSearch(event.target.value),
            placeholder: '搜索标题或正文…',
            'aria-label': '搜索需求文档',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: statusFilter,
              'aria-label': '按状态筛选',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value),
            },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'draft' }, '草稿'),
            h('option', { value: 'confirmed' }, '已确认'),
          ),
          h(
            Select,
            {
              className: 'tp-select',
              value: sourceFilter,
              'aria-label': '按来源筛选',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setSourceFilter(e.target.value),
            },
            h('option', { value: '' }, '全部来源'),
            h('option', { value: 'file' }, '文本 / 文档'),
            h('option', { value: 'pdf' }, 'PDF'),
            h('option', { value: 'image' }, '图片'),
            h('option', { value: 'link' }, '外部链接'),
            h('option', { value: 'design' }, '设计稿'),
            h('option', { value: 'iteration' }, '仅迭代需求'),
          ),
        ),
        filtered.length > 0
          ? h(
              'table',
              { className: 'tp-table' },
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  h('th', { style: { width: 96 } }, '编号'),
                  h('th', null, '文档标题'),
                  h('th', { style: { width: 90 } }, '状态'),
                  h('th', { style: { width: 112 } }, '规范化'),
                  h('th', { style: { width: 64 } }, '版本'),
                  h('th', { style: { width: 132 } }, '更新时间'),
                  h('th', { style: { width: 196 } }, '操作'),
                ),
              ),
              h(
                'tbody',
                null,
                pagedDocs.items.map((doc) => {
                  const badge = sourceTypeBadge(doc)
                  const filledCount = countFilledSections(doc)
                  return h(
                    'tr',
                    { key: doc.id },
                    h('td', { className: 'tp-mono' }, doc.id),
                    h(
                      'td',
                      null,
                      h(
                        'div',
                        { className: 'tp-row-title-wrap' },
                        h(
                          'button',
                          { type: 'button', className: 'tp-row-title-btn', title: doc.title, onClick: () => openDoc(doc) },
                          h('span', { className: 'tp-row-title-text' }, doc.title),
                        ),
                        h(
                          'div',
                          { className: 'tp-row-sub-line' },
                          badge ? h('span', { className: 'tp-pill tp-pill-gray' }, badge) : null,
                          doc.isIteration ? h('span', { className: 'tp-pill tp-pill-amber' }, '迭代') : null,
                          h('span', null, doc.content ? `${doc.content.length} 字符` : '空内容'),
                          doc.sourceFiles && doc.sourceFiles.length > 0 ? h('span', null, `· ${doc.sourceFiles.length} 个来源附件`) : null,
                        ),
                      ),
                    ),
                    h('td', null, h(Badge, { status: doc.status })),
                    h(
                      'td',
                      null,
                      doc.normalizeStatus === 'confirmed'
                        ? h('span', { className: 'tp-pill tp-pill-green' }, '已确认')
                        : filledCount > 0
                          ? h('span', { className: 'tp-pill tp-pill-amber' }, `草稿 ${filledCount}/10`)
                          : h('span', { className: 'tp-pill tp-pill-gray' }, '未规范化'),
                    ),
                    h('td', { className: 'tp-hint tp-mono' }, (doc.version ?? 0) > 0 ? `v${doc.version}` : '—'),
                    h('td', { className: 'tp-hint' }, nowText(doc.updatedAt)),
                    h(
                      'td',
                      null,
                      h(RowActions, {
                        direct: [
                          { label: '查看', onClick: () => openDoc(doc) },
                          { label: '规范化', onClick: () => openNormalize(doc) },
                        ],
                        overflow: [
                          doc.isIteration
                            ? { label: 'AI 迭代梳理', onClick: () => { void openIterationSession(doc) } }
                            : { label: 'AI 整理需求（拆解测试点）', onClick: () => { void openOrganizeDocSession(doc) } },
                          { label: '查看关联测试点', onClick: () => jumpDocTestpoints(doc) },
                          doc.status === 'draft' ? { label: '确认生效', onClick: () => { void confirmDoc(doc.id) } } : null,
                          { label: '删除', danger: true, onClick: () => { void removeDoc(doc) } },
                        ],
                      }),
                    ),
                  )
                }),
              ),
            )
          : h(Empty, {
              text: items.length === 0 ? '还没有需求文档' : '没有匹配的需求文档',
              hint: items.length === 0 ? '新建、粘贴或上传 PRD 文档，确认后即可用 AI 拆解业务规则与测试点。' : undefined,
            }),
        filtered.length > 0 ? h(Pager, { page: pagedDocs.page, total: filtered.length, onPage: pagedDocs.setPage }) : null,
      ),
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
                h('button', { type: 'submit', form: 'tp-doc-create-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存草稿'),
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
                h('input', { type: 'checkbox', checked: formIteration, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setFormIteration(e.target.checked) }),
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
              description: '登记 Figma / 蓝湖等设计稿链接与版本，并上传导出的 PNG/PDF/JSON 素材；可关联到已有需求文档，供 AI 规范化时读取。',
              onClose: () => { if (!designBusy) setDesignOpen(false) },
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end' } },
                h('button', { type: 'button', className: 'tp-btn', disabled: designBusy, onClick: () => setDesignOpen(false) }, '取消'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: designBusy, onClick: () => { void submitDesign() } }, designBusy ? '保存中…' : '登记设计稿'),
              ),
            },
            h(ErrorBanner, { error: designError }),
            h(
              Field,
              { label: '设计平台' },
              h(
                Select,
                { className: 'tp-select', value: designPlatform, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDesignPlatform(event.target.value as 'figma' | 'lanhu' | 'other') },
                h('option', { value: 'figma' }, 'Figma'),
                h('option', { value: 'lanhu' }, '蓝湖'),
                h('option', { value: 'other' }, '其他设计平台'),
              ),
            ),
            h(Field, { label: '设计稿标题' }, h('input', { className: 'tp-input', value: designTitle, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDesignTitle(event.target.value), placeholder: '例如：登录页 V2 视觉稿', required: true })),
            h(Field, { label: '设计稿链接（可选）' }, h('input', { className: 'tp-input', value: designUrl, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDesignUrl(event.target.value), placeholder: 'https://www.figma.com/file/… 或 https://lanhuapp.com/…' })),
            h(Field, { label: '版本 / 更新时间（可选）' }, h('input', { className: 'tp-input', value: designVersion, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDesignVersion(event.target.value), placeholder: '例如：V2 / 2026-12-03' })),
            h(
              Field,
              { label: '关联需求文档（可选）' },
              h(
                Select,
                { className: 'tp-select', value: designDocId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDesignDocId(event.target.value) },
                h('option', { value: '' }, '未指定文档'),
                ...items.filter((item) => item.sourceType !== 'design').map((item) => h('option', { key: item.id, value: item.id }, `${item.title.slice(0, 24)}（${item.id}）`)),
              ),
            ),
            h(Field, { label: '补充说明（可选）' }, h('textarea', { className: 'tp-input', rows: 3, value: designNote, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDesignNote(event.target.value), placeholder: '例如：以 3.2 节登录失败锁定状态为准；蓝湖标注里有交互说明' })),
            h(
              'div',
              { className: 'tp-stack', style: { gap: 8 } },
              h('div', { className: 'tp-row' }, h('button', { type: 'button', className: 'tp-btn', onClick: () => designFileRef.current?.click() }, '选择导出素材'), h('span', { className: 'tp-hint' }, '支持 PNG/JPG/PDF/JSON，最多 6 个，单文件 ≤ 5 MB')),
              h('input', { ref: designFileRef, type: 'file', accept: '.png,.jpg,.jpeg,.pdf,.json', multiple: true, style: { display: 'none' }, onChange: (event: React.ChangeEvent<HTMLInputElement>) => { pickDesignFiles(event.target.files); if (designFileRef.current) designFileRef.current.value = '' } }),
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
              h('div', { className: 'tp-row' }, h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setExportOpen(true) }, '查看导出说明')),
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
              footer: h('div', { className: 'tp-row', style: { justifyContent: 'flex-end' } }, h('button', { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => setExportOpen(false) }, '知道了')),
            },
            h('ol', { style: { paddingLeft: 18, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 } },
              h('li', null, 'Figma：选中目标 Frame → 右侧 Export → 选择 PNG（2x）或 PDF → Export 下载。'),
              h('li', null, 'Figma 标注：如团队使用标注插件（如 Anima、Figma Measure），可导出 JSON 标注文件一并上传。'),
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
              description: '登记飞书文档、Confluence 等链接来源与访问说明；本工具不抓取需要登录的页面，正文请在规范化会话中粘贴或由 AI 读取可访问内容。',
              onClose: () => { if (!linkBusy) setLinkOpen(false) },
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end' } },
                h('button', { type: 'button', className: 'tp-btn', disabled: linkBusy, onClick: () => setLinkOpen(false) }, '取消'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: linkBusy, onClick: () => { void submitLink() } }, linkBusy ? '保存中…' : '登记链接'),
              ),
            },
            h(ErrorBanner, { error: linkError }),
            h(Field, { label: '链接标题' }, h('input', { className: 'tp-input', value: linkTitle, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setLinkTitle(event.target.value), placeholder: '例如：登录失败锁定策略 PRD（飞书）', required: true })),
            h(Field, { label: '链接 URL' }, h('input', { className: 'tp-input', value: linkUrl, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setLinkUrl(event.target.value), placeholder: 'https://…' })),
            h(Field, { label: '访问说明' }, h('textarea', { className: 'tp-input', rows: 4, value: linkNote, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setLinkNote(event.target.value), placeholder: '例如：需公司账号登录；关键章节：3.2 锁定阈值、4.1 解锁流程' })),
          )
        : null,
      pending && pendingFile
        ? h(
            Modal,
            {
              title: '导入需求文档',
              description: '确认后将作为需求文档保存，可用于 AI 拆解业务规则与测试点；接口定义请到「接口自动化 → 接口管理」导入。',
              onClose: () => {
                if (importBusy) return
                setPending(null)
                setPendingFile(null)
                setPendingError(null)
              },
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end' } },
                h('button', { type: 'button', className: 'tp-btn', disabled: importBusy, onClick: () => { setPending(null); setPendingFile(null); setPendingError(null) } }, '取消'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: importBusy, onClick: () => { if (pendingFile) void importFile(pendingFile) } }, importBusy ? '导入中…' : '确认导入'),
              ),
            },
            h('div', { className: 'tp-defect-fields' },
              h('dt', null, '文件名'), h('dd', null, pending.name),
              h('dt', null, '识别类型'), h('dd', null, pending.pdf ? 'PDF（提取文本层）' : pending.docx ? 'Word 文档（docx）' : pending.openapi ? `接口定义（${pending.format.toUpperCase()}，将按普通文档保存）` : pending.format.toUpperCase()),
              h('dt', null, '文件大小'), h('dd', null, `${(pending.size / 1024).toFixed(1)} KB`),
              h('dt', null, '预估字符'), h('dd', null, pending.docx ? '—（docx 由宿主解析）' : pending.pdf ? '—（宿主提取 PDF 文本层）' : `${pending.chars} 字符`),
            ),
            h('p', { className: 'tp-hint' }, '支持 MD/TXT/JSON/YAML/DOCX 及可提取文本的 PDF；扫描件/加密件不支持，图片与外部链接请用对应入口登记。'),
            pending.openapi ? h('p', { className: 'tp-hint' }, '检测到接口定义内容：文档会整篇保存为需求文档；若需要导入接口清单，请改用「接口自动化 → 接口管理 → 导入接口」。') : null,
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
              dirty: docViewMode === 'edit' && (editTitle !== selected.title || editContent !== (selected.content ?? '') || editIteration !== (selected.isIteration === true)),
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
                  h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => { const cur = selected; setSelected(null); openNormalize(cur) } }, '规范化'),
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
                  h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => jumpDocTestpoints(selected) }, '关联测试点'),
                  h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', onClick: () => { void removeDoc(selected) } }, '删除'),
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(
                    'button',
                    { type: 'button', className: selected.status === 'draft' ? 'tp-btn' : 'tp-btn tp-btn-primary', disabled: saveBusy || !editTitle.trim(), onClick: () => { void saveDoc(false) } },
                    saveBusy ? '保存中…' : '保存修改',
                  ),
                  selected.status === 'draft'
                    ? h(
                        'button',
                        { type: 'button', className: 'tp-btn tp-btn-primary', disabled: saveBusy || !editTitle.trim(), onClick: () => { void saveDoc(true) } },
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
              sourceTypeBadge(selected) ? h('span', { className: 'tp-pill tp-pill-gray' }, sourceTypeBadge(selected)) : null,
              selected.isIteration ? h('span', { className: 'tp-pill tp-pill-amber' }, '迭代需求') : null,
              h('span', null, `更新于 ${nowText(selected.updatedAt)}`),
            ),
            propagatedHint
              ? h(
                  'div',
                  { className: 'tp-callout tp-callout-warn', role: 'status' },
                  h(
                    'div',
                    { className: 'tp-stack', style: { gap: 6, flex: '1 1 auto' } },
                    h(
                      'span',
                      null,
                      `文档变更已同步标记下游待更新：业务规则 ${propagatedHint.rules} 条、测试点 ${propagatedHint.points} 条、测试用例 ${propagatedHint.cases} 条。`,
                    ),
                    h(
                      'div',
                      { className: 'tp-row', style: { gap: 6 } },
                      propagatedHint.rules > 0
                        ? h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => requestPageAction('testsuite', 'business-rules', FUNCTIONAL_ACTIONS.filterRules, { pendingOnly: true, label: '仅看待更新规则' }) }, '查看待更新规则')
                        : null,
                      propagatedHint.points > 0
                        ? h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, { docId: selected.id, pendingOnly: true, label: `来源 ${selected.id} 待更新` }) }, '查看待更新测试点')
                        : null,
                      propagatedHint.cases > 0
                        ? h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, { pendingOnly: true, label: '仅看待更新用例' }) }, '查看待更新用例')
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
                    selected.sourceDocId ? h('span', { className: 'tp-pill tp-pill-gray' }, `关联需求：${selected.sourceDocId}`) : null,
                    ...(selected.sourceFiles ?? []).map((src, idx) =>
                      /^https?:\/\//i.test(src)
                        ? h(
                            'a',
                            { key: idx, href: src, target: '_blank', rel: 'noopener noreferrer', className: 'tp-tag-chip', style: { textDecoration: 'none', color: 'var(--tp-fill-primary)' } },
                            h('span', { className: 'tp-tag-chip-text', title: src }, src),
                          )
                        : h('span', { key: idx, className: 'tp-tag-chip', title: src }, h('span', { className: 'tp-tag-chip-text' }, baseFileName(src))),
                    ),
                  ),
                )
              : null,
            docViewMode === 'preview'
              ? h(DrawerSection, { title: editTitle || selected.title }, renderMarkdownPreview(h, editContent))
              : h(
                  'div',
                  { className: 'tp-stack' },
                  h(Field, { label: '标题' }, h('input', { className: 'tp-input', value: editTitle, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditTitle(event.target.value) })),
                  h(Field, { label: '正文（Markdown / 纯文本）' }, h('textarea', { className: 'tp-input', rows: 14, value: editContent, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setEditContent(event.target.value) })),
                  h('label', { className: 'tp-check' }, h('input', { type: 'checkbox', checked: editIteration, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditIteration(event.target.checked) }), '迭代需求（变更点梳理时由 AI 主动提问）'),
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
              onClose: () => { if (!normBusy) setNormDoc(null) },
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setNormShowOrigin((v) => !v) }, normShowOrigin ? '收起原文' : '对照原文'),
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
                  h('button', { type: 'button', className: 'tp-btn', disabled: normBusy, onClick: () => setNormDoc(null) }, '取消'),
                  h('button', { type: 'button', className: 'tp-btn', disabled: normBusy, onClick: () => { void saveNormalize() } }, normBusy ? '保存中…' : '保存草稿'),
                  h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: normBusy, onClick: () => { void confirmNormalize() } }, '确认规范化'),
                ),
              ),
            },
            h(ErrorBanner, { error }),
            normNotice ? h('div', { className: 'tp-callout tp-callout-success' }, h('span', null, normNotice)) : null,
            h(
              'div',
              { className: 'tp-row', style: { alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
              h('button', { type: 'button', className: 'tp-btn', onClick: () => { void openNormalizeSession(normDoc) } }, 'AI 整理（测试模式）'),
              h('button', { type: 'button', className: 'tp-btn', onClick: () => { setNormImportError(null); setNormImportOpen(true) } }, '导入 AI 回复'),
              h('span', { className: 'tp-hint' }, '原文与规范化同时保留，引用请逐字摘录原文片段。'),
            ),
            normShowOrigin
              ? h(
                  DrawerSection,
                  { title: `原文速览（${(normDoc.content ?? '').length} 字符）` },
                  h('div', { style: { maxHeight: 220, overflowY: 'auto' } }, renderMarkdownPreview(h, normDoc.content ?? '')),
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
                      hasText ? h('span', { className: 'tp-pill tp-pill-green' }, '已填') : h('span', { className: 'tp-pill tp-pill-gray' }, '空'),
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
                            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => updateSection(key, { text: event.target.value }),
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
              onClose: () => { if (!normBusy) setNormImportOpen(false) },
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end' } },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setNormImportOpen(false) }, '取消'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: !normImportText.trim(), onClick: importNormalizeReply }, '导入草案'),
              ),
            },
            h(Field, { label: 'AI 返回的 JSON' }, h('textarea', { className: 'tp-input', rows: 10, value: normImportText, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setNormImportText(event.target.value), placeholder: '粘贴包含 normalized 或 10 个章节字段的 JSON…' })),
            normImportError ? h('p', { className: 'tp-field-err' }, normImportError) : null,
          )
        : null,
    )
  }

  return { DocsTab }
}
