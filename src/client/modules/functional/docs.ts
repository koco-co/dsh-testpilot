/**
 * 项目文档视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { DocItem } from './types.js'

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

export function createDocsSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    nowText,
    Badge,
    ErrorBanner,
    Drawer,
    Empty,
    Field,
    QaModal,
    qaConfirm,
    startTestModeAiTask,
  } = kit

  function DocsTab(): JSX.Element {
    const [search, setSearch] = useState('')
    const docs = useLoad<{ items: DocItem[] }>(() => call(`/qa/api/docs${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`), [search])
    const [selected, setSelected] = useState<DocItem | null>(null)
    const [editTitle, setEditTitle] = useState('')
    const [editContent, setEditContent] = useState('')
    const [editIteration, setEditIteration] = useState(false)
    const [saveBusy, setSaveBusy] = useState(false)
    const [openForm, setOpenForm] = useState(false)
    const [formIteration, setFormIteration] = useState(false)
    const [title, setTitle] = useState('')
    const [content, setContent] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [importBusy, setImportBusy] = useState(false)
    const [importMessage, setImportMessage] = useState<string | null>(null)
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
    const [normBusy, setNormBusy] = useState(false)
    const [normNotice, setNormNotice] = useState<string | null>(null)
    const [normImportOpen, setNormImportOpen] = useState(false)
    const [normImportText, setNormImportText] = useState('')
    const [normImportError, setNormImportError] = useState<string | null>(null)

    const openNormalize = (doc: DocItem): void => {
      setNormDoc(doc)
      setNormSections(sectionsOf(doc))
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
        const data = await call(`/qa/api/docs/${normDoc.id}/normalize`, {
          method: 'POST',
          body: JSON.stringify({ normalized: normSections }),
        })
        const item = data.item as DocItem
        setNormDoc(item)
        docs.reload()
        if (!silent) setNormNotice(`已保存规范化草稿：${item.id}`)
        return item
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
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
        const data = await call(`/qa/api/docs/${saved.id}/normalize/confirm`, { method: 'POST', body: '{}' })
        const item = data.item as DocItem
        setNormDoc(item)
        setNormNotice(`规范化已确认：${item.id}（v${item.version ?? 1}）`)
        docs.reload()
        setNormDoc(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setNormBusy(false)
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
          skill: 'qa-requirement-design',
          instruction:
            '请读取下方需求原文，按 10 个固定章节整理规范化草稿（background/goal/roles/scope/mainFlow/rules/exceptions/acceptance/openQuestions/sources），每个章节包含 text 与 refs（原文片段引用，必须逐字摘录）。' +
            '\n请优先直接调用 `qa_save_doc_normalized_draft`（传入 docId 与 normalized 对象）将草稿写入平台，不要直接写入正式业务规则或测试点；完成后告知用户刷新文档页即可核对并确认（仅当工具不可用时才输出 JSON 代码块供手动导入）。' +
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
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const openIterationSession = async (doc: DocItem): Promise<void> => {
      try {
        await startTestModeAiTask({
          title: `迭代需求梳理：${doc.title}`,
          skill: 'qa-requirement-design',
          instruction: [
            '这是一个「迭代需求」（仅有简要描述或截图），请按技能中的「迭代需求梳理协议」执行：',
            '1. 先用 qa_list_function_modules、qa_list_business_rules、qa_list_test_points、qa_list_documents 核查既有资产，必要时用 qa_get_source_overview 查看源码现状；',
            '2. 输出本次变更点、受影响功能模块、可能受影响的既有规则、建议核查的源码位置；',
            '3. 最多提出 5 个高价值问题，每个问题写清「为什么问 / 影响哪个模块 / 可选答案」，并调用 qa_create_clarifications 写入待澄清事项草稿（detail 里带全三项）；',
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
        setError(err instanceof Error ? err.message : String(err))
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
        let filled = 0
        for (const key of DOC_NORMALIZED_KEYS) {
          const value = source[key]
          if (!value) continue
          if (typeof value === 'string') {
            next[key] = { text: value, refs: [] }
            filled += 1
            continue
          }
          if (typeof value === 'object') {
            const section = value as { text?: unknown; refs?: unknown }
            const text = typeof section.text === 'string' ? section.text : ''
            const refs = Array.isArray(section.refs) ? section.refs.filter((ref): ref is string => typeof ref === 'string') : []
            next[key] = { text, refs }
            if (text.trim()) filled += 1
          }
        }
        if (filled === 0) throw new Error('JSON 中没有可识别的章节内容')
        setNormSections(next)
        setNormImportOpen(false)
        setNormImportText('')
        setNormNotice(`已导入 ${filled} 个章节的规范化草稿，请校对后确认`)
      } catch (err) {
        setNormImportError(err instanceof Error ? err.message : String(err))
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
        const data = await call('/qa/api/docs/import', {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, base64 }),
        })
        setImportMessage(`已导入 ${data.item.id}（${data.item.format}，${String(data.item.content ?? '').length} 字符）`)
        setPending(null)
        setPendingFile(null)
        docs.reload()
      } catch (err) {
        setPendingError(err instanceof Error ? err.message : String(err))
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
        const uploaded = (await call('/qa/api/uploads', {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, content: base64, encoding: 'base64' }),
        })) as { filePath: string; size: number }
        const bareName = file.name.replace(/\.[^.]+$/, '').trim() || '图片需求'
        const data = (await call('/qa/api/docs', {
          method: 'POST',
          body: JSON.stringify({
            title: `${bareName}（图片需求）`.slice(0, 200),
            content: `图片来源需求：${file.name}（已作为需求附件登记，共 ${(uploaded.size / 1024).toFixed(1)} KB）。请在规范化会话中结合图片内容整理；引用时标注图片文件名，看不清的内容请提示补充文字，不要编造。`,
            format: 'image',
            sourceType: 'image',
            sourceFiles: [uploaded.filePath],
          }),
        })) as { item: DocItem }
        setImportMessage(`已登记图片来源 ${data.item.id}（图片：${file.name}）；可在行内点「规范化」并在测试模式会话中结合图片整理。`)
        setSourceHint('图片来源已保存为需求附件；AI 解析结果会在规范化章节中标注「来自图片」，无法识别的部分会进入开放问题。')
        docs.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setImageBusy(false)
        if (imageRef.current) imageRef.current.value = ''
      }
    }

    const submitLink = async (): Promise<void> => {
      setLinkBusy(true)
      setError(null)
      try {
        const url = linkUrl.trim()
        if (!linkTitle.trim()) throw new Error('请填写链接标题')
        if (!/^https?:\/\//i.test(url)) throw new Error('链接需以 http:// 或 https:// 开头')
        const data = (await call('/qa/api/docs', {
          method: 'POST',
          body: JSON.stringify({
            title: linkTitle.trim(),
            content: `外部链接需求：${url}\n访问说明：${linkNote.trim() || '（未填写）'}`,
            format: 'link',
            sourceType: 'link',
            sourceFiles: [url],
          }),
        })) as { item: DocItem }
        setImportMessage(`已登记外部链接 ${data.item.id}（${url}）；本工具不抓取需要登录的页面，请在规范化会话中粘贴正文或提供可访问文本。`)
        setLinkOpen(false)
        setLinkTitle('')
        setLinkUrl('')
        setLinkNote('')
        docs.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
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
        // 设计平台分享链接的查询参数常含访问令牌，登记时统一去除 query/hash（#104）。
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
          const uploaded = (await call('/qa/api/uploads', {
            method: 'POST',
            body: JSON.stringify({ fileName: file.name, content: base64, encoding: 'base64' }),
          })) as { filePath: string }
          paths.push(uploaded.filePath)
        }
        const safeUrl = sanitizeDesignUrl(designUrl)
        const linked = designDocId.trim()
        const data = (await call('/qa/api/docs', {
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
            : `已登记设计稿链接 ${data.item.id}（${platformLabel}）；未上传导出素材，AI 无法读取需登录页面，建议补充 PNG/PDF 导出文件。`,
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
        setDesignError(err instanceof Error ? err.message : String(err))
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
      const ok = await qaConfirm(`确定删除文档「${doc.title}」吗？删除后不可恢复；被测试点引用的文档需先解除引用。`, {
        title: '删除需求文档',
        confirmLabel: '确定删除',
        danger: true,
      })
      if (!ok) return
      try {
        await call(`/qa/api/docs/${doc.id}`, { method: 'DELETE' })
        if (selected?.id === doc.id) setSelected(null)
        docs.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        await call('/qa/api/docs', { method: 'POST', body: JSON.stringify({ title, content, format: 'md', isIteration: formIteration }) })
        setTitle('')
        setContent('')
        setFormIteration(false)
        setOpenForm(false)
        docs.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    const confirm = async (id: string): Promise<void> => {
      try {
        await call(`/qa/api/docs/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
        docs.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const openDoc = (doc: DocItem): void => {
      setSelected(doc)
      setEditTitle(doc.title)
      setEditContent(doc.content ?? '')
      setEditIteration(doc.isIteration === true)
      setError(null)
    }

    const saveDoc = async (): Promise<void> => {
      if (!selected) return
      setSaveBusy(true)
      setError(null)
      try {
        const data = await call(`/qa/api/docs/${selected.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: editTitle.trim(), content: editContent, isIteration: editIteration }),
        })
        setSelected(data.item as DocItem)
        docs.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setSaveBusy(false)
      }
    }

    const items = docs.data?.items ?? []
    return h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
      h(ErrorBanner, { error: docs.error ?? error }),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, `需求文档（${items.length}）`),
          h(
            'div',
            { className: 'qa-row' },
            h('input', {
              value: search,
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSearch(event.target.value),
              placeholder: '搜索标题或正文…',
              'aria-label': '搜索需求文档',
              style: { width: 200 },
            }),
            h(
              'button',
              {
                className: 'qa-btn',
                disabled: importBusy,
                onClick: () => fileRef.current?.click(),
              },
              importBusy ? '导入中…' : '上传文档',
            ),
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
            h(
              'button',
              { className: 'qa-btn', disabled: imageBusy, onClick: () => imageRef.current?.click() },
              imageBusy ? '上传中…' : '上传图片',
            ),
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
            h('button', { className: 'qa-btn', onClick: () => { setLinkOpen(true); setError(null) } }, '登记链接'),
            h('button', { className: `qa-btn${openForm ? '' : ' qa-btn-primary'}`, onClick: () => setOpenForm((v) => !v) }, openForm ? '收起' : '新建文档'),
          ),
        ),
        importMessage ? h('div', { className: 'qa-hint' }, importMessage) : null,
        sourceHint ? h('div', { className: 'qa-hint' }, sourceHint) : null,
        h(
          'div',
          { className: 'qa-hint' },
          '需求文档保留原文与规范化章节（可追溯原文片段）；「功能需求」是拆解后的模块资产，两者不重复。未确认的规范化结果不会生成正式业务规则或测试点。支持 Markdown/TXT/JSON/YAML/DOCX 与 PDF 文本层；图片与外部链接以来源附件方式登记。',
        ),
        h(
          'div',
          { className: 'qa-row' },
          h('button', { className: 'qa-btn', onClick: () => { setDesignOpen(true); setDesignError(null) } }, '登记设计稿'),
          h('button', { className: 'qa-btn', onClick: () => setExportOpen(true) }, '设计稿导出说明'),
          h('span', { className: 'qa-hint' }, 'Figma / 蓝湖等设计稿：登记链接并上传导出素材（PNG/PDF/JSON），可关联到需求文档。'),
        ),
        items.length > 0
          ? h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '标题'), h('th', null, '状态'), h('th', null, '规范化'), h('th', null, '版本'), h('th', null, '更新时间'), h('th', null, '操作'))),
              h(
                'tbody',
                null,
                items.map((doc) =>
                  h(
                    'tr',
                    { key: doc.id },
                    h('td', { className: 'qa-mono' }, doc.id),
                    h(
                      'td',
                      null,
                      doc.title,
                      doc.sourceType === 'pdf'
                        ? h('span', { className: 'qa-pill qa-pill-gray', style: { marginLeft: 6 } }, 'PDF')
                        : doc.sourceType === 'image'
                          ? h('span', { className: 'qa-pill qa-pill-gray', style: { marginLeft: 6 } }, '图片')
                          : doc.sourceType === 'link'
                            ? h('span', { className: 'qa-pill qa-pill-gray', style: { marginLeft: 6 } }, '链接')
                            : doc.sourceType === 'design'
                              ? h('span', { className: 'qa-pill qa-pill-gray', style: { marginLeft: 6 } }, doc.designPlatform === 'figma' ? 'Figma' : doc.designPlatform === 'lanhu' ? '蓝湖' : '设计稿')
                              : null,
                      doc.isIteration ? h('span', { className: 'qa-pill qa-pill-amber', style: { marginLeft: 6 } }, '迭代') : null,
                      h('div', { className: 'qa-hint' }, doc.content ? `${doc.content.length} 字符` : '空内容'),
                    ),
                    h('td', null, h(Badge, { status: doc.status })),
                    h(
                      'td',
                      null,
                      doc.normalizeStatus === 'confirmed'
                        ? h('span', { className: 'qa-pill qa-pill-green' }, '已确认')
                        : h('span', { className: 'qa-pill qa-pill-gray' }, '未规范化'),
                    ),
                    h('td', { className: 'qa-hint' }, (doc.version ?? 0) > 0 ? `v${doc.version}` : '—'),
                    h('td', { className: 'qa-hint' }, nowText(doc.updatedAt)),
                    h(
                      'td',
                      null,
                      h('div', { className: 'qa-row', style: { gap: 6 } },
                        h('button', { className: 'qa-btn', onClick: () => openDoc(doc) }, '查看/编辑'),
                        h('button', { className: 'qa-btn', onClick: () => openNormalize(doc) }, '规范化'),
                        doc.isIteration ? h('button', { className: 'qa-btn', onClick: () => { void openIterationSession(doc) } }, '迭代梳理') : null,
                        doc.status === 'draft' ? h('button', { className: 'qa-btn', onClick: () => confirm(doc.id) }, '确认') : null,
                        h('button', { className: 'qa-btn qa-btn-danger', onClick: () => { void removeDoc(doc) } }, '删除'),
                      ),
                    ),
                  ),
                ),
              ),
            )
          : h(Empty, { text: '还没有需求文档', hint: '粘贴或上传 PRD、接口说明文档，保存后即可用 AI 拆解业务规则与测试点。' }),
        openForm
          ? h(
              'form',
              { className: 'qa-form', onSubmit: submit },
              h(Field, { label: '标题' }, h('input', { value: title, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value), placeholder: '例如：MuSen 商城 PRD v1', required: true })),
              h(Field, { label: '内容（Markdown / 纯文本）' }, h('textarea', { value: content, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setContent(e.target.value), placeholder: '粘贴需求文档…' })),
              h('label', { className: 'qa-check' }, h('input', { type: 'checkbox', checked: formIteration, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setFormIteration(e.target.checked) }), '标记为迭代需求（仅有简要描述或截图，由 AI 主动提问梳理变更点）'),
              h('div', { className: 'qa-form-actions' }, h('button', { type: 'button', className: 'qa-btn', onClick: () => setOpenForm(false) }, '取消'), h('button', { type: 'submit', className: 'qa-btn qa-btn-primary', disabled: busy }, busy ? '保存中…' : '保存草稿')),
            )
          : null,
      ),
      designOpen
        ? h(
            QaModal,
            {
              title: '登记设计稿',
              description: '登记 Figma / 蓝湖等设计稿链接与版本，并上传导出的 PNG/PDF/JSON 素材；可关联到已有需求文档，供 AI 规范化时读取。',
              onClose: () => { if (!designBusy) setDesignOpen(false) },
              footer: h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'flex-end' } },
                h('button', { type: 'button', className: 'qa-btn', disabled: designBusy, onClick: () => setDesignOpen(false) }, '取消'),
                h('button', { type: 'button', className: 'qa-btn qa-btn-primary', disabled: designBusy, onClick: () => { void submitDesign() } }, designBusy ? '保存中…' : '登记设计稿'),
              ),
            },
            h(ErrorBanner, { error: designError }),
            h(Field, { label: '设计平台' }, h('select', { value: designPlatform, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDesignPlatform(event.target.value as 'figma' | 'lanhu' | 'other') }, h('option', { value: 'figma' }, 'Figma'), h('option', { value: 'lanhu' }, '蓝湖'), h('option', { value: 'other' }, '其他设计平台'))),
            h(Field, { label: '设计稿标题' }, h('input', { value: designTitle, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDesignTitle(event.target.value), placeholder: '例如：登录页 V2 视觉稿', required: true })),
            h(Field, { label: '设计稿链接（可选）' }, h('input', { value: designUrl, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDesignUrl(event.target.value), placeholder: 'https://www.figma.com/file/… 或 https://lanhuapp.com/…' })),
            h(Field, { label: '版本 / 更新时间（可选）' }, h('input', { value: designVersion, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDesignVersion(event.target.value), placeholder: '例如：V2 / 2026-12-03' })),
            h(Field, { label: '关联需求文档（可选）' }, h('select', { value: designDocId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDesignDocId(event.target.value) }, h('option', { value: '' }, '不关联'), items.filter((item) => item.sourceType !== 'design').map((item) => h('option', { value: item.id }, `${item.id} ${item.title.slice(0, 24)}`)))),
            h(Field, { label: '补充说明（可选）' }, h('textarea', { rows: 3, value: designNote, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDesignNote(event.target.value), placeholder: '例如：以 3.2 节登录失败锁定状态为准；蓝湖标注里有交互说明' })),
            h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
              h('div', { className: 'qa-row' }, h('button', { type: 'button', className: 'qa-btn', onClick: () => designFileRef.current?.click() }, '选择导出素材'), h('span', { className: 'qa-hint' }, '支持 PNG/JPG/PDF/JSON，最多 6 个，单文件 ≤5MB')),
              h('input', { ref: designFileRef, type: 'file', accept: '.png,.jpg,.jpeg,.pdf,.json', multiple: true, style: { display: 'none' }, onChange: (event: React.ChangeEvent<HTMLInputElement>) => { pickDesignFiles(event.target.files); if (designFileRef.current) designFileRef.current.value = '' } }),
              designFiles.length > 0 ? h('div', { className: 'qa-hint' }, `已选素材：${designFiles.map((file) => file.name).join('、')}`) : null,
              h('div', { className: 'qa-row' }, h('button', { type: 'button', className: 'qa-btn', onClick: () => setExportOpen(true) }, '查看导出说明')),
            ),
            h('p', { className: 'qa-hint' }, '提示：登记链接会自动去除查询参数（避免写入访问令牌）；本工具不抓取需要登录的设计页面，AI 仅能读取上传的导出素材。'),
          )
        : null,
      exportOpen
        ? h(
            QaModal,
            {
              title: '设计稿导出说明',
              description: '当前暂不支持设计平台 API 直连，请按以下步骤导出素材后上传，供 AI 结合需求整理。',
              onClose: () => setExportOpen(false),
              footer: h('div', { className: 'qa-row', style: { justifyContent: 'flex-end' } }, h('button', { type: 'button', className: 'qa-btn qa-btn-primary', onClick: () => setExportOpen(false) }, '知道了')),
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
            QaModal,
            {
              title: '登记外部链接需求',
              description: '登记飞书文档、Confluence 等链接来源与访问说明；本工具不抓取需要登录的页面，正文请在规范化会话中粘贴或由 AI 读取可访问内容。',
              onClose: () => { if (!linkBusy) setLinkOpen(false) },
              footer: h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'flex-end' } },
                h('button', { type: 'button', className: 'qa-btn', disabled: linkBusy, onClick: () => setLinkOpen(false) }, '取消'),
                h('button', { type: 'button', className: 'qa-btn qa-btn-primary', disabled: linkBusy, onClick: () => { void submitLink() } }, linkBusy ? '保存中…' : '登记链接'),
              ),
            },
            h(Field, { label: '链接标题' }, h('input', { value: linkTitle, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setLinkTitle(event.target.value), placeholder: '例如：登录失败锁定策略 PRD（飞书）', required: true })),
            h(Field, { label: '链接 URL' }, h('input', { value: linkUrl, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setLinkUrl(event.target.value), placeholder: 'https://…' })),
            h(Field, { label: '访问说明' }, h('textarea', { rows: 4, value: linkNote, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setLinkNote(event.target.value), placeholder: '例如：需公司账号登录；关键章节：3.2 锁定阈值、4.1 解锁流程' })),
          )
        : null,
      pending && pendingFile
        ? h(
            QaModal,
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
                { className: 'qa-row', style: { justifyContent: 'flex-end' } },
                h('button', { type: 'button', className: 'qa-btn', disabled: importBusy, onClick: () => { setPending(null); setPendingFile(null); setPendingError(null) } }, '取消'),
                h('button', { type: 'button', className: 'qa-btn qa-btn-primary', disabled: importBusy, onClick: () => { if (pendingFile) void importFile(pendingFile) } }, importBusy ? '导入中…' : '确认导入'),
              ),
            },
            h('div', { className: 'qa-defect-fields' },
              h('dt', null, '文件名'), h('dd', null, pending.name),
              h('dt', null, '识别类型'), h('dd', null, pending.pdf ? 'PDF（提取文本层）' : pending.docx ? 'Word 文档（docx）' : pending.openapi ? `接口定义（${pending.format.toUpperCase()}，将按普通文档保存）` : pending.format.toUpperCase()),
              h('dt', null, '文件大小'), h('dd', null, `${(pending.size / 1024).toFixed(1)} KB`),
              h('dt', null, '预估字符'), h('dd', null, pending.docx ? '—（docx 由宿主解析）' : pending.pdf ? '—（宿主提取 PDF 文本层）' : `${pending.chars} 字符`),
            ),
            h(
              'p',
              { className: 'qa-hint' },
              '支持格式：Markdown / TXT / JSON / YAML / DOCX / PDF（提取文本层）。扫描件、加密 PDF 或字体未嵌入的 PDF 无法提取文字，会给出明确原因；图片请用「上传图片」登记，外部链接请用「登记链接」。',
            ),
            pending.openapi ? h('p', { className: 'qa-hint' }, '检测到接口定义内容：文档会整篇保存为需求文档；若需要导入接口清单，请改用「接口自动化 → 接口管理 → 导入接口」。') : null,
            pendingError ? h('p', { className: 'qa-field-err' }, pendingError) : null,
          )
        : null,
      selected
        ? h(
            Drawer,
            {
              title: `文档 ${selected.id}`,
              subtitle: `${selected.format} · ${selected.content.length} 字符 · ${selected.status}`,
              wide: true,
              onClose: () => setSelected(null),
            },
            h(ErrorBanner, { error }),
            h(
              'div',
              { className: 'qa-doc-editor' },
              h(Field, { label: '标题' }, h('input', { value: editTitle, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditTitle(event.target.value) })),
              h(Field, { label: '正文（Markdown / 纯文本）' }, h('textarea', { value: editContent, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setEditContent(event.target.value) })),
              h('label', { className: 'qa-check' }, h('input', { type: 'checkbox', checked: editIteration, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditIteration(event.target.checked) }), '迭代需求（变更点梳理时由 AI 主动提问）'),
              h(
                'div',
                { className: 'qa-row' },
                h('button', { className: 'qa-btn qa-btn-primary', disabled: saveBusy || !editTitle.trim(), onClick: () => { void saveDoc() } }, saveBusy ? '保存中…' : '保存'),
                selected.status === 'draft'
                  ? h('button', { className: 'qa-btn', onClick: () => { void confirm(selected.id); setSelected(null) } }, '确认生效')
                  : h('span', { className: 'qa-hint' }, '已生效（修改会自动保存为已生效内容）'),
              ),
            ),
          )
        : null,
      normDoc
        ? h(
            Drawer,
            {
              title: `需求文档规范化 ${normDoc.id}`,
              subtitle: `${normDoc.title} · ${normDoc.normalizeStatus === 'confirmed' ? `已确认 v${normDoc.version ?? 1}` : '草稿'}`,
              wide: true,
              onClose: () => { if (!normBusy) setNormDoc(null) },
              footer: h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'flex-end' } },
                h('button', { type: 'button', className: 'qa-btn', disabled: normBusy, onClick: () => setNormDoc(null) }, '取消'),
                h('button', { type: 'button', className: 'qa-btn', disabled: normBusy, onClick: () => { void saveNormalize() } }, normBusy ? '保存中…' : '保存草稿'),
                h('button', { type: 'button', className: 'qa-btn qa-btn-primary', disabled: normBusy, onClick: () => { void confirmNormalize() } }, '确认规范化'),
              ),
            },
            h(ErrorBanner, { error }),
            normNotice ? h('div', { className: 'qa-hint' }, normNotice) : null,
            h(
              'div',
              { className: 'qa-row', style: { alignItems: 'center' } },
              h('button', { type: 'button', className: 'qa-btn', onClick: () => { void openNormalizeSession(normDoc) } }, 'AI 整理（测试模式）'),
              h('button', { type: 'button', className: 'qa-btn', onClick: () => { setNormImportError(null); setNormImportOpen(true) } }, '导入 AI 回复'),
              h('span', { className: 'qa-hint' }, '原文与规范化结果同时保留；每个章节的引用须逐字摘自原文。'),
            ),
            ...DOC_NORMALIZED_KEYS.map((key) =>
              h(
                'div',
                { key, style: { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 } },
                h(Field, { label: DOC_NORMALIZED_LABELS[key] }, h('textarea', { rows: 3, value: normSections[key]?.text ?? '', onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => updateSection(key, { text: event.target.value }) })),
                h('input', {
                  value: (normSections[key]?.refs ?? []).join(' | '),
                  placeholder: '原文片段引用（多条用 | 分隔，可留空）',
                  'aria-label': `${DOC_NORMALIZED_LABELS[key]}原文引用`,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateSection(key, { refs: event.target.value.split('|').map((item) => item.trim()).filter(Boolean) }),
                }),
              ),
            ),
          )
        : null,
      normImportOpen
        ? h(
            QaModal,
            {
              title: '导入 AI 规范化回复',
              description: '将测试模式会话返回的 JSON 粘贴到下方；导入后仅生成可编辑草稿，需人工校对并确认。',
              onClose: () => { if (!normBusy) setNormImportOpen(false) },
              footer: h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'flex-end' } },
                h('button', { type: 'button', className: 'qa-btn', onClick: () => setNormImportOpen(false) }, '取消'),
                h('button', { type: 'button', className: 'qa-btn qa-btn-primary', disabled: !normImportText.trim(), onClick: importNormalizeReply }, '导入草案'),
              ),
            },
            h(Field, { label: 'AI 返回的 JSON' }, h('textarea', { rows: 10, value: normImportText, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setNormImportText(event.target.value), placeholder: '粘贴包含 normalized 或 10 个章节字段的 JSON…' })),
            normImportError ? h('p', { className: 'qa-field-err' }, normImportError) : null,
          )
        : null,
    )
  }


  return { DocsTab }
}
