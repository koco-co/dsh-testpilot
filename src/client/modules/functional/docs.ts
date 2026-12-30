/**
 * 项目文档视图（接入菜单、筛选与分页、详情编辑与预览、下游影响提示、手风琴式规范化）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { SortState } from '../../table.js'
import { renderMarkdown } from '../../ui/markdown.js'
import { FUNCTIONAL_ACTIONS, type DocItem } from './types.js'
import { DOC_NORMALIZED_KEYS, toErrorMessage } from '../../../shared/utils.js'
import { createDocsOverlays } from './docs-drawers.js'

export type DocSection = { text: string; refs: string[] }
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
  if (doc.sourceType === 'design')
    return doc.designPlatform === 'figma' ? 'Figma' : doc.designPlatform === 'lanhu' ? '蓝湖' : '设计稿'
  return null
}

function baseFileName(raw: string): string {
  const cleaned = raw.trim()
  if (/^https?:\/\//i.test(cleaned)) return cleaned
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || cleaned
}

/** Markdown 预览：复用全局渲染器（标题/列表/表格/代码块/行内格式）。 */
function renderMarkdownPreview(h: typeof React.createElement, text: string): JSX.Element {
  return renderMarkdown(h, text, { empty: '正文为空' })
}

export function createDocsSection(kit: ClientKit) {
  const { renderDocsOverlays } = createDocsOverlays(kit)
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
    FilterBar,
    ActionMenu,
    RowActions,
    ErrorBanner,
    Empty,
    InfoTip,
    TableFrame,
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
    const [sort, setSort] = useState<SortState | null>(null)
    const docs = useLoad<{ items: DocItem[] }>(
      () => call(`/tp/api/docs${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`),
      [search],
    )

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
    const [pending, setPending] = useState<{
      name: string
      format: string
      size: number
      chars: number
      openapi: boolean
      docx: boolean
      pdf: boolean
    } | null>(null)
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
            '4. 若原文存在未写明的约束或歧义，不要臆造——执行 `tp draft clarifications --stdin` 以结构化字段（background / impact / options）写入待澄清事项。',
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
            `\n请通过 \`tp doc normalize ${doc.id} --stdin\` 传入 normalized 对象将草稿写入平台，不要直接写入正式业务规则或测试点；完成后告知用户刷新文档页即可核对并确认。` +
            (sourceNote ? '\n' + sourceNote : ''),
          context: [
            `文档编号：${doc.id}`,
            `标题：${doc.title}`,
            `接入方式：${doc.sourceType ?? 'file'}｜来源文件：${(doc.sourceFiles ?? []).join('、') || '—'}`,
            doc.sourceType === 'image'
              ? `图片文件（可在会话中读取）：${(doc.sourceFiles ?? []).join('、') || '—'}`
              : '',
            doc.sourceType === 'link'
              ? `外部链接：${(doc.sourceFiles ?? []).join('、') || '—'}（如无法访问请要求用户粘贴正文）`
              : '',
            doc.sourceType === 'design'
              ? `设计稿素材（可在会话中读取）：${(doc.sourceFiles ?? []).join('、') || '—'}`
              : '',
            '字段契约：background 背景与问题 / goal 目标与范围 / roles 角色与场景 / scope 功能清单 / mainFlow 主流程 / rules 业务规则 / exceptions 异常与边界 / acceptance 验收标准 / openQuestions 开放问题 / sources 来源引用',
            `需求原文（截断至 6000 字符）：\n${(doc.content ?? '').slice(0, 6000)}`,
          ]
            .filter(Boolean)
            .join('\n'),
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
            '1. 先执行 `tp query modules`、`tp query rules`、`tp query testpoints`、`tp query docs` 核查既有资产，必要时执行 `tp source overview` 查看源码现状；',
            '2. 输出本次变更点、受影响功能模块、可能受影响的既有规则、建议核查的源码位置；',
            '3. 最多提出 5 个高价值问题，执行 `tp draft clarifications --stdin` 写入待澄清事项草稿，并使用结构化字段 background（为什么问）、impact（影响哪个模块/规则）与 options（2–4 个候选方案，含 label/description/recommended），便于用户直接点选确认；',
            '4. 在用户回答问题前，不要创建正式测试点或业务规则；不要编造需求中没有的信息。',
          ].join('\n'),
          context: [
            `文档编号：${doc.id}`,
            `标题：${doc.title}`,
            `接入方式：${doc.sourceType ?? 'file'}｜迭代需求：是`,
            doc.isIteration && doc.sourceDocId ? `来源文档：${doc.sourceDocId}` : '',
            `需求原文（截断至 6000 字符）：\n${(doc.content ?? '').slice(0, 6000)}`,
          ]
            .filter(Boolean)
            .join('\n'),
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
            const refs = Array.isArray(section.refs)
              ? section.refs.filter((ref): ref is string => typeof ref === 'string')
              : []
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
        setImportMessage(
          `已导入 ${data.item.id}（${data.item.format}，${String(data.item.content ?? '').length} 字符）`,
        )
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
        const platformLabel =
          designPlatform === 'figma' ? 'Figma' : designPlatform === 'lanhu' ? '蓝湖' : '其他设计平台'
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
        setError(
          `不支持的文件格式${ext ? '：' + ext : ''}，仅支持 .md / .markdown / .txt / .json / .yaml / .yml / .docx / .pdf；图片请用「上传图片」，外部链接请用「登记链接」`,
        )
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
      const ok = await confirmDialog(
        `确认删除文档「${doc.title}」吗？删除后不可恢复；被测试点引用的文档需先解除引用。`,
        {
          title: '删除需求文档',
          confirmLabel: '确认删除',
          danger: true,
        },
      )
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
      setDocViewMode(doc.status === 'confirmed' ? 'preview' : 'edit')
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
    const sortedDocs = sort
      ? [...filtered].sort((a, b) => {
          const mul = sort.dir === 'asc' ? 1 : -1
          if (sort.key === 'status') return a.status.localeCompare(b.status) * mul
          if (sort.key === 'updatedAt') return (a.updatedAt ?? '').localeCompare(b.updatedAt ?? '') * mul
          return a.id.localeCompare(b.id) * mul
        })
      : filtered
    const pagedDocs = usePaged(sortedDocs)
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
            h(
              'button',
              { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setImportMessage(null) },
              '知道了',
            ),
          )
        : null,
      sourceHint
        ? h(
            'div',
            { className: 'tp-callout tp-callout-info', role: 'status' },
            h('span', null, sourceHint),
            h(
              'button',
              { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setSourceHint(null) },
              '知道了',
            ),
          )
        : null,
      h('input', {
        ref: fileRef,
        type: 'file',
        accept: '.md,.markdown,.txt,.json,.yaml,.yml,.docx,.pdf',
        className: 'tp-hidden',
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0]
          if (file) void pickFile(file)
        },
      }),
      h('input', {
        ref: imageRef,
        type: 'file',
        accept: '.png,.jpg,.jpeg',
        className: 'tp-hidden',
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
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary',
                onClick: () => {
                  setError(null)
                  setCreateOpen(true)
                },
              },
              '新建文档',
            ),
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
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'functional-docs',
                sort,
                onSortChange: (next: SortState | null) => {
                  setSort(next)
                  pagedDocs.setPage(1)
                },
                columns: [
                  {
                    label: '编号',
                    width: '10%',
                    align: 'left',
                    compact: true,
                    narrow: 'secondary',
                    sortable: true,
                    sortKey: 'id',
                  },
                  { label: '文档标题', width: '31%', align: 'left', narrow: 'primary' },
                  {
                    label: '状态',
                    width: '9%',
                    align: 'center',
                    compact: true,
                    narrow: 'badge',
                    sortable: true,
                    sortKey: 'status',
                  },
                  { label: '规范化', width: '12%', align: 'center', compact: true, narrow: 'secondary' },
                  { label: '版本', width: '7%', align: 'center', compact: true, narrow: 'hidden' },
                  {
                    label: '更新时间',
                    width: '13%',
                    align: 'right',
                    optional: true,
                    compact: true,
                    narrow: 'hidden',
                    sortable: true,
                    sortKey: 'updatedAt',
                  },
                  { label: '操作', width: '18%', align: 'center' },
                ],
              },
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
                          {
                            type: 'button',
                            className: 'tp-row-title-btn',
                            title: doc.title,
                            onClick: () => openDoc(doc),
                          },
                          h('span', { className: 'tp-row-title-text' }, doc.title),
                        ),
                        h(
                          'div',
                          { className: 'tp-row-sub-line' },
                          badge ? h('span', { className: 'tp-pill tp-pill-gray' }, badge) : null,
                          doc.isIteration ? h('span', { className: 'tp-pill tp-pill-amber' }, '迭代') : null,
                          h('span', null, doc.content ? `${doc.content.length} 字符` : '空内容'),
                          doc.sourceFiles && doc.sourceFiles.length > 0
                            ? h('span', null, `· ${doc.sourceFiles.length} 个来源附件`)
                            : null,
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
                            ? {
                                label: 'AI 迭代梳理',
                                onClick: () => {
                                  void openIterationSession(doc)
                                },
                              }
                            : {
                                label: 'AI 整理需求（拆解测试点）',
                                onClick: () => {
                                  void openOrganizeDocSession(doc)
                                },
                              },
                          { label: '查看关联测试点', onClick: () => jumpDocTestpoints(doc) },
                          doc.status === 'draft'
                            ? {
                                label: '确认生效',
                                onClick: () => {
                                  void confirmDoc(doc.id)
                                },
                              }
                            : null,
                          {
                            label: '删除',
                            danger: true,
                            onClick: () => {
                              void removeDoc(doc)
                            },
                          },
                        ],
                      }),
                    ),
                  )
                }),
              ),
            )
          : h(Empty, {
              text: items.length === 0 ? '还没有需求文档' : '没有匹配的需求文档',
              hint:
                items.length === 0 ? '新建、粘贴或上传 PRD 文档，确认后即可用 AI 拆解业务规则与测试点。' : undefined,
            }),
        filtered.length > 0
          ? h(Pager, { page: pagedDocs.page, total: filtered.length, onPage: pagedDocs.setPage })
          : null,
      ),
      renderDocsOverlays({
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
      }),
    )
  }

  return { DocsTab }
}
