/**
 * 用例规范视图（#101）：上传团队样例用例 → AI 解析草案 → 人工编辑确认 → 保存为新版本。
 *
 * 规范字段与 src/shared/entities.ts 的 CASE_SPEC_FIELD_KEYS 保持一致；
 * 页面只负责采集与确认，草案解析由宿主 POST /qa/api/case-specs/parse 完成。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'

const CASE_SPEC_FIELD_KEYS = ['title', 'precondition', 'steps', 'expected', 'priority', 'tags', 'module', 'dataSetup', 'cleanup', 'forbidden'] as const
type FieldKey = (typeof CASE_SPEC_FIELD_KEYS)[number]

const FIELD_LABELS: Record<FieldKey, string> = {
  title: '标题',
  precondition: '前置条件',
  steps: '操作步骤',
  expected: '预期结果',
  priority: '优先级',
  tags: '标签',
  module: '模块归属',
  dataSetup: '数据构造',
  cleanup: '清理步骤',
  forbidden: '禁止模式',
}

interface CaseSpecFieldValue {
  required?: boolean
  rule?: string
  sample?: string
}

interface CaseSpecItem {
  id: string
  lineage: string
  version: number
  title: string
  status: 'draft' | 'confirmed'
  source: 'manual' | 'ai'
  sourceFiles: string[]
  notes: string
  confidence: number | null
  fields: Record<string, CaseSpecFieldValue>
  createdAt: string
  updatedAt: string
}

interface DraftFile {
  name: string
  size: number
  content: string
  path: string
  status: 'ready' | 'error'
  error?: string
}

interface DraftEvidence {
  field?: string
  file: string
  excerpt: string
}

interface CaseSpecSuggestionItem {
  id: string
  specId: string
  specVersion: number
  caseId: string
  fromSpecId: string | null
  fromVersion: number
  status: 'pending' | 'accepted' | 'ignored' | 'failed' | 'skipped'
  changes: Array<{ field: string; label: string; reason: string }>
  failureReason: string
  updatedAt: string
}

interface RegenImpact {
  scopeCount: number
  considering: number
  skippedConfirmed: number
  aligned: number
  alreadySuggested: number
  willCreate: number
}

interface ParsedDraft {
  title: string
  notes: string
  confidence: number
  fields: Record<string, CaseSpecFieldValue>
  evidence: DraftEvidence[]
  model: string
  sourceFiles: string[]
}

const fileSizeText = (size: number): string => (size >= 1024 ? `${(size / 1024).toFixed(1)} KB` : `${size} B`)
const fieldLabel = (key: string): string => FIELD_LABELS[key as FieldKey] ?? key

export function createCaseSpecsSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    Badge,
    QaButton,
    ErrorBanner,
    Empty,
    Drawer,
    DrawerSection,
    Field,
    formatDate,
    startTestModeAiTask,
    qaConfirm,
  } = kit

  const MAX_FILES = 5
  const MAX_FILE_BYTES = 200 * 1024
  const ALLOWED_EXTENSIONS = ['.md', '.markdown', '.csv', '.txt', '.yaml', '.yml']

  /** #105：常见用例文件格式的识别与可执行导出引导（不解析二进制内容，仅按扩展名提示）。 */
  const FORMAT_GUIDANCE: Record<string, { label: string; hint: string }> = {
    '.xmind': {
      label: 'XMind 思维导图',
      hint: 'XMind 文件为压缩包格式，当前版本不直接解析。请在 XMind 中使用「文件 → 导出 → Markdown（或 CSV）」，再上传导出的文件；也可点击「在测试模式中继续完善」，在会话中引用原文件路径，由 AI 结合导出的文本提炼规范。',
    },
    '.xlsx': {
      label: 'Excel 工作簿',
      hint: '请将用例表另存为 CSV（UTF-8）后上传，或复制「用例标题 / 步骤 / 预期 / 优先级」等列粘贴为 CSV 或 Markdown 表格。当前版本不直接解析 Excel 二进制，以免产生不完整的正式数据。',
    },
    '.xls': {
      label: 'Excel 工作簿',
      hint: '请另存为 CSV（UTF-8）或 Markdown 后上传。',
    },
  }

  function CaseSpecsPage(): JSX.Element {
    const specs = useLoad<{ items: CaseSpecItem[] }>(() => call('/qa/api/case-specs'), [])
    const [files, setFiles] = useState<DraftFile[]>([])
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [draft, setDraft] = useState<ParsedDraft | null>(null)
    const [saving, setSaving] = useState(false)
    const [history, setHistory] = useState<CaseSpecItem | null>(null)
    const [usingBuiltin, setUsingBuiltin] = useState(false)
    const [formatHint, setFormatHint] = useState<{ label: string; hint: string } | null>(null)
    const [importOpen, setImportOpen] = useState(false)
    const [importText, setImportText] = useState('')
    const [importError, setImportError] = useState<string | null>(null)
    const [diffOpen, setDiffOpen] = useState(false)
    const [diffBase, setDiffBase] = useState('')
    const [diffTarget, setDiffTarget] = useState('')
    const [regenOpen, setRegenOpen] = useState(false)
    const [regenKind, setRegenKind] = useState<'module' | 'testpoint' | 'case'>('module')
    const [regenTarget, setRegenTarget] = useState('')
    const [regenIds, setRegenIds] = useState<string[]>([])
    const [regenCaseText, setRegenCaseText] = useState('')
    const [regenImpact, setRegenImpact] = useState<RegenImpact | null>(null)
    const [regenBusy, setRegenBusy] = useState(false)
    const [regenError, setRegenError] = useState<string | null>(null)
    const suggestionsLoad = useLoad<{ items: CaseSpecSuggestionItem[] }>(() => call('/qa/api/case-spec-suggestions'), [])
    const modulesLoad = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/qa/api/function-modules'), [])
    const testPointsLoad = useLoad<{ items: Array<{ id: string; title: string }> }>(() => call('/qa/api/testpoints'), [])
    const inputRef = React.useRef<HTMLInputElement | null>(null)

    const items = specs.data?.items ?? []
    const current = items.find((item) => item.status === 'confirmed') ?? null
    const pendingDraft = items.find((item) => item.status === 'draft') ?? null

    const pickFiles = (): void => {
      setError(null)
      inputRef.current?.click()
    }

    const onFilesPicked = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
      const picked = Array.from(event.target.files ?? [])
      event.target.value = ''
      if (picked.length === 0) return
      setError(null)
      setNotice(null)
      const next: DraftFile[] = [...files]
      for (const file of picked) {
        if (next.length >= MAX_FILES) {
          setError(`单次最多支持 ${MAX_FILES} 个样例文件`)
          break
        }
        const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
        if (!ALLOWED_EXTENSIONS.includes(ext)) {
          const guidance = FORMAT_GUIDANCE[ext]
          if (guidance) {
            setFormatHint(guidance)
            setError(null)
          } else {
            setFormatHint(null)
            setError(`不支持的样例格式：${file.name}（支持 Markdown / CSV / TXT / YAML；XMind/Excel 请先导出为 Markdown 或 CSV）`)
          }
          continue
        }
        setFormatHint(null)
        if (file.size > MAX_FILE_BYTES) {
          setError(`样例文件过大：${file.name}（单个不超过 200 KB）`)
          continue
        }
        try {
          const content = await file.text()
          const uploaded = await call('/qa/api/uploads', {
            method: 'POST',
            body: JSON.stringify({ fileName: file.name, content }),
          })
          next.push({ name: file.name, size: file.size, content, path: String(uploaded.filePath ?? ''), status: 'ready' })
        } catch (err) {
          next.push({
            name: file.name,
            size: file.size,
            content: '',
            path: '',
            status: 'error',
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }
      setFiles(next)
    }

    const removeFile = (name: string): void => {
      setFiles(files.filter((file) => file.name !== name))
    }

    const draftFromAiJson = (raw: unknown): ParsedDraft | null => {
      if (!raw || typeof raw !== 'object') return null
      const source = raw as Record<string, unknown>
      const rawFields = (source.fields ?? {}) as Record<string, unknown>
      const fields: Record<string, CaseSpecFieldValue> = {}
      for (const key of CASE_SPEC_FIELD_KEYS) {
        const value = (rawFields[key] ?? {}) as Record<string, unknown>
        fields[key] = {
          required: Boolean(value.required),
          rule: typeof value.rule === 'string' ? value.rule : '',
          sample: typeof value.sample === 'string' ? value.sample : '',
        }
      }
      const evidence = Array.isArray(source.evidence)
        ? (source.evidence as Array<Record<string, unknown>>)
            .filter((row) => row && typeof row === 'object')
            .map((row) => ({
              field: typeof row.field === 'string' ? row.field : undefined,
              file: typeof row.file === 'string' ? row.file : 'AI 回复',
              excerpt: typeof row.excerpt === 'string' ? row.excerpt : '',
            }))
        : []
      return {
        title: typeof source.title === 'string' && source.title.trim() ? source.title.trim() : '团队用例规范',
        notes: typeof source.notes === 'string' ? source.notes : '',
        confidence: typeof source.confidence === 'number' ? source.confidence : 0,
        fields,
        evidence,
        model: typeof source.model === 'string' ? source.model : '测试模式会话',
        sourceFiles: files.filter((file) => file.path !== '').map((file) => file.path),
      }
    }

    const extractJson = (text: string): unknown => {
      const trimmed = text.trim()
      const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
      const candidate = fenced ? fenced[1] : trimmed
      const start = candidate.indexOf('{')
      const end = candidate.lastIndexOf('}')
      if (start < 0 || end <= start) return null
      try {
        return JSON.parse(candidate.slice(start, end + 1))
      } catch {
        return null
      }
    }

    const importAiReply = (): void => {
      const parsed = extractJson(importText)
      if (!parsed) {
        setImportError('未能从粘贴内容中识别 JSON 对象，请确认已完整复制 AI 回复')
        return
      }
      const next = draftFromAiJson(parsed)
      if (!next) {
        setImportError('AI 回复结构不合法：需要 title 与 fields 字段')
        return
      }
      if (CASE_SPEC_FIELD_KEYS.every((key) => (next.fields[key]?.rule ?? '') === '')) {
        setImportError('AI 回复中没有可用的字段规则，请让 AI 按 qa-case-spec 技能重新输出')
        return
      }
      setDraft(next)
      setImportOpen(false)
      setImportText('')
      setImportError(null)
      setNotice('已导入 AI 回复并生成规范草案，请核对后保存确认。')
    }

    const updateField = (key: string, patch: Partial<CaseSpecFieldValue>): void => {
      if (!draft) return
      setDraft({
        ...draft,
        fields: { ...draft.fields, [key]: { ...draft.fields[key], ...patch } },
      })
    }

    const saveAndConfirm = async (): Promise<void> => {
      if (!draft) return
      const confirmed = await qaConfirm(
        `将把「${draft.title}」保存为团队用例规范并立即生效${current ? `（当前为 v${current.version}，本次将生成 v${current.version + 1}）` : '（首个版本）'}。AI 只生成草案，请确认已核对规则与样例。`,
        { title: '确认保存团队用例规范', confirmLabel: '保存并确认' },
      )
      if (!confirmed) return
      setSaving(true)
      setError(null)
      try {
        const created = await call('/qa/api/case-specs', {
          method: 'POST',
          body: JSON.stringify({
            title: draft.title,
            notes: draft.notes,
            confidence: draft.confidence,
            source: 'ai',
            sourceFiles: draft.sourceFiles,
            lineage: current?.lineage,
            fields: draft.fields,
          }),
        })
        const id = String(created.item?.id ?? '')
        if (!id) throw new Error('规范保存失败：宿主未返回编号')
        await call(`/qa/api/case-specs/${id}/confirm`, { method: 'POST' })
        const version = String(created.item?.version ?? '')
        setDraft(null)
        setFiles([])
        setNotice(`已保存并确认团队用例规范：${id}（v${version}）`)
        specs.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setSaving(false)
      }
    }

    const confirmPendingDraft = async (): Promise<void> => {
      if (!pendingDraft) return
      const ok = await qaConfirm(`确认后将把 ${pendingDraft.id}（v${pendingDraft.version}）作为当前团队用例规范生效，之后需重新解析才能修改。`, {
        title: '确认团队用例规范',
        confirmLabel: '确认生效',
      })
      if (!ok) return
      setError(null)
      try {
        await call(`/qa/api/case-specs/${pendingDraft.id}/confirm`, { method: 'POST' })
        setNotice(`已确认团队用例规范：${pendingDraft.id}（v${pendingDraft.version}）`)
        specs.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const openAiSession = (): void => {
      const fileList = files.length > 0 ? files.map((file) => file.path || file.name).join('\n') : '（可在页面先上传样例文件）'
      const assets = [
        current ? `- 当前团队规范：${current.id}（v${current.version}，置信度 ${current.confidence ?? '未提供'}）` : '- 当前团队规范：未配置，使用插件内置规范',
        pendingDraft ? `- 待确认草稿：${pendingDraft.id}（v${pendingDraft.version}）` : '',
      ]
        .filter(Boolean)
        .join('\n')
      void startTestModeAiTask({
        title: '请依据团队样例用例提炼/校对用例规范草案：',
        skill: 'qa-case-spec',
        instruction: '请依据 `qa-case-spec` 技能的字段契约，读取上面列出的样例文件，输出团队用例规范的 JSON 草案（title、notes、confidence、fields、evidence），用一个 JSON 代码块返回，便于我复制回页面「导入 AI 回复」；不要直接写入正式资产，用户确认后会在用例规范页面保存。',
        context: `- 样例文件（工作区临时目录）：\n${fileList}\n${assets}`,
      }).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
    }

    const suggestions = suggestionsLoad.data?.items ?? []
    const confirmedItems = items.filter((item) => item.status === 'confirmed')

    const applySuggestions = async (ids: string[], action: 'accept' | 'ignore'): Promise<void> => {
      if (ids.length === 0) return
      try {
        const result = await call('/qa/api/case-spec-suggestions/apply', {
          method: 'POST',
          body: JSON.stringify({ ids, action }),
        })
        const applied = Array.isArray(result.applied) ? result.applied.length : 0
        const failed = Array.isArray(result.failed) ? result.failed : []
        setNotice(
          failed.length === 0
            ? `${action === 'accept' ? '已应用' : '已忽略'} ${applied} 条规范差异建议`
            : `${action === 'accept' ? '已应用' : '已忽略'} ${applied} 条，${failed.length} 条未处理：${failed.map((row: { reason: string }) => row.reason).join('；')}`,
        )
        suggestionsLoad.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const retrySuggestion = async (id: string): Promise<void> => {
      try {
        await call(`/qa/api/case-spec-suggestions/${encodeURIComponent(id)}/retry`, { method: 'POST', body: '{}' })
        setNotice(`建议 ${id} 已重置为待处理，可重新接受`)
        suggestionsLoad.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const regenScopeIds = (): string[] => {
      if (regenKind === 'case') {
        return regenCaseText
          .split(/[\s,，;；]+/)
          .map((item) => item.trim())
          .filter((item) => /^CASE-\d{3,}$/.test(item))
      }
      return regenIds
    }

    const previewRegen = async (): Promise<void> => {
      setRegenError(null)
      setRegenImpact(null)
      if (!regenTarget) {
        setRegenError('请选择目标规范版本')
        return
      }
      const ids = regenScopeIds()
      if (ids.length === 0) {
        setRegenError(regenKind === 'case' ? '请输入至少一个 CASE 编号' : '请至少选择一个范围对象')
        return
      }
      setRegenBusy(true)
      try {
        const result = await call(`/qa/api/case-specs/${encodeURIComponent(regenTarget)}/regenerate`, {
          method: 'POST',
          body: JSON.stringify({ scopeKind: regenKind, ids, dryRun: true, limit: 100 }),
        })
        setRegenImpact(result.impact as RegenImpact)
      } catch (err) {
        setRegenError(err instanceof Error ? err.message : String(err))
      } finally {
        setRegenBusy(false)
      }
    }

    const runRegen = async (): Promise<void> => {
      if (!regenImpact || !regenTarget) return
      setRegenBusy(true)
      setRegenError(null)
      try {
        const result = await call(`/qa/api/case-specs/${encodeURIComponent(regenTarget)}/regenerate`, {
          method: 'POST',
          body: JSON.stringify({ scopeKind: regenKind, ids: regenScopeIds(), dryRun: false, limit: 100 }),
        })
        const impact = result.impact as RegenImpact
        setNotice(
          `已生成 ${impact.willCreate} 条规范差异建议（跳过人工确认用例 ${impact.skippedConfirmed} 条、无差异 ${impact.aligned} 条、已存在建议 ${impact.alreadySuggested} 条）；请逐条接受或忽略，接受只更新规范来源与团队覆盖字段，不覆盖用例内容。`,
        )
        setRegenOpen(false)
        setRegenImpact(null)
        setRegenIds([])
        setRegenCaseText('')
        suggestionsLoad.reload()
      } catch (err) {
        setRegenError(err instanceof Error ? err.message : String(err))
      } finally {
        setRegenBusy(false)
      }
    }

    const diffRows = (() => {
      const base = items.find((item) => item.id === diffBase)
      const target = items.find((item) => item.id === diffTarget)
      if (!base || !target) return []
      return CASE_SPEC_FIELD_KEYS.flatMap((key) => {
        const before = base.fields[key] ?? {}
        const after = target.fields[key] ?? {}
        const beforeText = `${before.rule ?? ''}${before.required ? '（必填）' : ''}`
        const afterText = `${after.rule ?? ''}${after.required ? '（必填）' : ''}`
        if (beforeText === afterText && (before.sample ?? '') === (after.sample ?? '')) return []
        return [{ key, label: fieldLabel(key), before: beforeText || '（空）', after: afterText || '（空）', sample: [before.sample ?? '', after.sample ?? ''] as [string, string] }]
      })
    })()

    const confidenceText = (value: number | null | undefined): string =>
      typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value * 100)}%` : '未评估'
    const lowConfidence = (value: number | null | undefined): boolean => typeof value === 'number' && value < 0.6

    const renderEvidence = (key: string): React.ReactNode => {
      if (!draft) return null
      const rows = draft.evidence.filter((row) => row.field === key)
      if (rows.length === 0) return null
      return h(
        'div',
        { className: 'qa-hint', style: { marginTop: 4 } },
        rows.map((row, index) => h('div', { key: index }, `证据 ${row.file}：${row.excerpt}`)),
      )
    }

    const historyRows = items.map((item) =>
      h(
        'tr',
        { key: item.id },
        h('td', null, h('span', { className: 'qa-code' }, item.id)),
        h('td', null, `v${item.version}`),
        h('td', null, h(Badge, { status: item.status })),
        h('td', null, item.title),
        h('td', null, item.source === 'ai' ? h('span', { className: 'qa-pill qa-pill-amber' }, 'AI') : h('span', { className: 'qa-pill qa-pill-gray' }, '人工')),
        h('td', null, confidenceText(item.confidence)),
        h('td', null, formatDate(item.updatedAt)),
        h(
          'td',
          { className: 'qa-table-actions' },
          h(QaButton, { size: 'sm', onClick: () => setHistory(item) }, '查看'),
          item.status === 'draft'
            ? h(QaButton, { size: 'sm', variant: 'primary', onClick: () => void confirmPendingDraft() }, '确认')
            : null,
        ),
      ),
    )

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: specs.error ?? error }),
      notice ? h('div', { className: 'qa-hint', role: 'status' }, notice) : null,
      formatHint
        ? h(
            'div',
            { className: 'qa-card', style: { borderLeft: '3px solid #d69e2e', padding: '10px 14px' } },
            h('strong', { style: { fontSize: 13 } }, `${formatHint.label}：请先导出为 Markdown 或 CSV`),
            h('p', { className: 'qa-hint', style: { margin: '6px 0 0', whiteSpace: 'normal' } }, formatHint.hint),
            h(
              'div',
              { style: { marginTop: 8 } },
              h(QaButton, { size: 'sm', onClick: () => setFormatHint(null) }, '知道了'),
              h(QaButton, { size: 'sm', onClick: openAiSession }, '在测试模式中继续完善'),
            ),
          )
        : null,
      h(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } },
        h('label', { className: 'qa-btn qa-btn-primary', htmlFor: 'qa-casespec-upload', role: 'button', style: { cursor: 'pointer' } }, '上传样例用例'),
        h(QaButton, { onClick: openAiSession }, '在测试模式中继续完善'),
        h(QaButton, { onClick: () => { setImportOpen(true); setImportError(null) } }, '导入 AI 回复'),
        h('input', {
          id: 'qa-casespec-upload',
          ref: inputRef,
          type: 'file',
          accept: ALLOWED_EXTENSIONS.join(','),
          multiple: true,
          style: { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' },
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => void onFilesPicked(event),
        }),
      ),

      files.length > 0
        ? h(
            'div',
            { className: 'qa-card' },
            h('h3', { style: { marginTop: 0 } }, `样例文件（${files.length}/${MAX_FILES}）`),
            files.map((file) =>
              h(
                'div',
                { key: file.name, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' } },
                h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, file.name),
                h('span', { className: 'qa-hint' }, fileSizeText(file.size)),
                file.status === 'error'
                  ? h('span', { className: 'qa-hint', style: { color: 'var(--dsw-alias-text-danger, #d64545)' } }, `上传失败：${file.error ?? ''}`)
                  : h('span', { className: 'qa-hint' }, '已上传，待解析'),
                h(QaButton, { size: 'sm', onClick: () => removeFile(file.name) }, '移除'),
              ),
            ),
            h(
              'div',
              { style: { display: 'flex', gap: 8, marginTop: 8 } },
              h(QaButton, { variant: 'primary', onClick: openAiSession }, 'AI 解析（测试模式）'),
              h(QaButton, { onClick: () => { setImportOpen(true); setImportError(null) } }, '导入 AI 回复'),
              h(QaButton, { onClick: () => setFiles([]) }, '清空'),
            ),
            h('p', { className: 'qa-hint', style: { marginBottom: 0 } }, '支持 Markdown / CSV / TXT / YAML，单文件不超过 200 KB。XMind 请先导出 Markdown/CSV，Excel 请另存为 CSV 后上传（当前版本不直接解析二进制，以免生成不完整的正式数据）。AI 解析在测试模式会话中完成：会话返回 JSON 草案后，用「导入 AI 回复」粘贴回来即可编辑；确认后才生效。'),
          )
        : !current && !pendingDraft
          ? h(Empty, {
              text: usingBuiltin ? '当前使用插件内置用例规范' : '未配置团队用例规范，AI 将使用插件内置规范',
              hint: '上传团队高质量样例用例，AI 可提炼标题、步骤、预期、优先级与清理要求等规范；未配置时一切照常使用内置规范。',
              action: h(
                'div',
                { style: { display: 'flex', gap: 8, justifyContent: 'center' } },
                h('label', { className: 'qa-btn qa-btn-primary', htmlFor: 'qa-casespec-upload', role: 'button', style: { cursor: 'pointer' } }, '上传样例用例'),
                h(QaButton, { onClick: () => setUsingBuiltin(true) }, '先使用内置规范'),
              ),
            })
          : null,

      current
        ? h(
            'div',
            { className: 'qa-card' },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
              h(
                'div',
                null,
                h('h3', { style: { marginTop: 0, marginBottom: 4 } }, `${current.title}`),
                h(
                  'div',
                  { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                  h('span', { className: 'qa-code' }, current.id),
                  h(Badge, { status: 'confirmed' }),
                  h('span', { className: 'qa-hint' }, `v${current.version} · 置信度 ${confidenceText(current.confidence)} · 更新于 ${formatDate(current.updatedAt)}`),
                  current.sourceFiles.length > 0 ? h('span', { className: 'qa-hint' }, `样例 ${current.sourceFiles.length} 个`) : null,
                ),
              ),
              h(QaButton, { size: 'sm', onClick: () => setHistory(current) }, '查看完整规范'),
            ),
            h(
              'div',
              { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 8, marginTop: 10 } },
              CASE_SPEC_FIELD_KEYS.filter((key) => (current.fields[key]?.rule ?? '') !== '').map((key) =>
                h(
                  'div',
                  { key, className: 'qa-defect-fields', style: { display: 'block' } },
                  h('div', { className: 'qa-hint' }, fieldLabel(key)),
                  h('div', null, current.fields[key]?.rule ?? ''),
                ),
              ),
            ),
          )
        : null,

      pendingDraft
        ? h(
            'div',
            { className: 'qa-card' },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
              h(
                'div',
                null,
                h('h3', { style: { marginTop: 0, marginBottom: 4 } }, `团队用例规范草稿 ${pendingDraft.id}`),
                h('span', { className: 'qa-hint' }, `v${pendingDraft.version} · 待确认 · 更新于 ${formatDate(pendingDraft.updatedAt)}`),
              ),
              h(
                'div',
                { style: { display: 'flex', gap: 8 } },
                h(QaButton, { size: 'sm', onClick: () => setHistory(pendingDraft) }, '查看'),
                h(QaButton, { size: 'sm', variant: 'primary', onClick: () => void confirmPendingDraft() }, '确认生效'),
              ),
            ),
          )
        : null,

      items.length > 0
        ? h(
            'div',
            { className: 'qa-card', style: { padding: 0, overflow: 'hidden' } },
            h('h3', { style: { margin: 0, padding: '12px 16px' } }, `规范版本历史（${items.length}）`),
            h(
              'div',
              { className: 'qa-table-scroll' },
              h(
                'table',
                { className: 'qa-table' },
                h('thead', null, h('tr', null, ['编号', '版本', '状态', '标题', '来源', '置信度', '更新时间', '操作'].map((label) => h('th', { key: label }, label)))),
                h('tbody', null, historyRows),
              ),
            ),
          )
        : null,

      confirmedItems.length > 0 || suggestions.length > 0
        ? h(
            'div',
            { className: 'qa-card' },
            h('h3', { style: { marginTop: 0 } }, '版本对比与批量重新生成'),
            h(
              'p',
              { className: 'qa-hint', style: { marginTop: 0 } },
              '版本对比展示两个规范版本在 10 个字段上的规则差异；批量重新生成会按目标版本与范围产出差异建议，接受建议只更新用例的规范来源（caseSpecId / caseSpecVersion / caseSpecCoveredFields），不会改写用例正文；人工已确认的用例自动跳过。',
            ),
            h(
              'div',
              { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8 } },
              h(Field, { label: '基准版本' }, h('select', { value: diffBase, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDiffBase(event.target.value) }, h('option', { value: '' }, '请选择'), items.map((item) => h('option', { key: item.id, value: item.id }, `${item.id}（v${item.version} · ${item.status === 'confirmed' ? '已确认' : '草稿'}）`)))),
              h(Field, { label: '目标版本' }, h('select', { value: diffTarget, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDiffTarget(event.target.value) }, h('option', { value: '' }, '请选择'), items.map((item) => h('option', { key: item.id, value: item.id }, `${item.id}（v${item.version} · ${item.status === 'confirmed' ? '已确认' : '草稿'}）`)))),
              h(QaButton, { onClick: () => setRegenOpen(true) }, '批量重新生成…'),
            ),
            diffRows.length > 0
              ? h(
                  'div',
                  { style: { marginTop: 10 } },
                  h('div', { className: 'qa-hint' }, `差异 ${diffRows.length} 项（${diffBase} → ${diffTarget}）`),
                  diffRows.map((row) =>
                    h(
                      'div',
                      { key: row.key, style: { padding: '8px 0', borderBottom: '0.5px solid var(--dsw-alias-border-l1, #e9e9e9)' } },
                      h('strong', null, `${row.label}（${row.key}）`),
                      h('div', { className: 'qa-hint', style: { marginTop: 2 } }, `基准：${row.before}`),
                      h('div', { style: { marginTop: 2 } }, `目标：${row.after}`),
                      row.sample[0] !== row.sample[1] ? h('div', { className: 'qa-hint' }, `样例：${row.sample[0] || '（空）'} → ${row.sample[1] || '（空）'}`) : null,
                    ),
                  ),
                )
              : diffBase && diffTarget
                ? h('p', { className: 'qa-hint' }, '两个版本在 10 个字段上无差异。')
                : null,
          )
        : null,

      suggestions.length > 0
        ? h(
            'div',
            { className: 'qa-card', style: { padding: 0, overflow: 'hidden' } },
            h('h3', { style: { margin: 0, padding: '12px 16px' } }, `规范差异建议（${suggestions.length}）`),
            h(
              'div',
              { className: 'qa-table-scroll' },
              h(
                'table',
                { className: 'qa-table' },
                h('thead', null, h('tr', null, ['建议编号', '用例', '目标规范', '差异数', '状态', '更新时间', '操作'].map((label) => h('th', { key: label }, label)))),
                h(
                  'tbody',
                  null,
                  suggestions.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', null, h('span', { className: 'qa-code' }, item.id)),
                      h('td', null, item.caseId),
                      h('td', null, `${item.specId}（v${item.specVersion}）`),
                      h('td', null, String(item.changes.length)),
                      h(
                        'td',
                        null,
                        h(
                          'span',
                          { className: item.status === 'pending' ? 'qa-pill qa-pill-amber' : item.status === 'accepted' ? 'qa-pill qa-pill-green' : 'qa-pill qa-pill-gray' },
                          item.status === 'pending' ? '待处理' : item.status === 'accepted' ? '已接受' : item.status === 'ignored' ? '已忽略' : item.status === 'failed' ? '失败' : '已跳过',
                        ),
                        item.failureReason ? h('div', { className: 'qa-hint' }, item.failureReason) : null,
                      ),
                      h('td', null, formatDate(item.updatedAt)),
                      h(
                        'td',
                        { className: 'qa-table-actions' },
                        item.status === 'pending'
                          ? h(QaButton, { size: 'sm', variant: 'primary', onClick: () => void applySuggestions([item.id], 'accept') }, '接受')
                          : null,
                        item.status === 'pending' ? h(QaButton, { size: 'sm', onClick: () => void applySuggestions([item.id], 'ignore') }, '忽略') : null,
                        item.status === 'failed' ? h(QaButton, { size: 'sm', variant: 'primary', onClick: () => void retrySuggestion(item.id) }, '重试') : null,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          )
        : null,

      importOpen
        ? h(
            'div',
            { className: 'qa-modal-mask' },
            h(
              'div',
              { className: 'qa-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '导入 AI 回复', onClick: (event: React.MouseEvent) => event.stopPropagation() },
              h('h3', null, '导入 AI 回复 JSON'),
              h('p', { className: 'qa-hint' }, '在测试模式会话中让 AI 按 qa-case-spec 技能输出 JSON 草案，然后把整个回复粘贴到下方；页面会校验并生成可编辑的规范草案。'),
              h(Field, { label: 'AI 回复内容' }, h('textarea', { rows: 12, value: importText, placeholder: '粘贴包含 fields / evidence 的 JSON 对象…', onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setImportText(event.target.value) })),
              importError ? h('p', { className: 'qa-hint', style: { color: 'var(--dsw-alias-text-danger, #d64545)' } }, importError) : null,
              h(
                'div',
                { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
                h(QaButton, { onClick: () => { setImportOpen(false); setImportError(null) } }, '取消'),
                h(QaButton, { variant: 'primary', onClick: importAiReply }, '解析为草案'),
              ),
            ),
          )
        : null,

      draft
        ? h(
            Drawer,
            {
              title: '编辑用例规范草案',
              subtitle: `由 ${draft.model || 'AI'} 从 ${draft.sourceFiles.length} 个样例文件解析；低置信度字段请重点核对。`,
              wide: true,
              onClose: () => setDraft(null),
              footer: [
                h(QaButton, { key: 'cancel', onClick: () => setDraft(null), disabled: saving }, '取消'),
                h(QaButton, { key: 'save', variant: 'primary', onClick: () => void saveAndConfirm(), disabled: saving }, saving ? '保存中…' : '保存并确认规范'),
              ],
            },
            h(
              DrawerSection,
              { title: '规范标题与说明' },
              h(Field, { label: '规范标题' }, h('input', { value: draft.title, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, title: event.target.value }) })),
              h(Field, { label: '补充说明' }, h('textarea', { rows: 3, value: draft.notes, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDraft({ ...draft, notes: event.target.value }) })),
              h('p', { className: 'qa-hint', style: { marginBottom: 0 } }, `解析置信度：${confidenceText(draft.confidence)}${lowConfidence(draft.confidence) ? '（待确认：样例覆盖不足，建议补充样例或人工完善规则）' : ''}`),
            ),
            h(
              DrawerSection,
              { title: '字段规则' },
              CASE_SPEC_FIELD_KEYS.map((key) =>
                h(
                  'div',
                  { key, style: { padding: '10px 0', borderBottom: '0.5px solid var(--dsw-alias-border-l1, #e9e9e9)' } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 } }, h('strong', null, `${fieldLabel(key)}（${key}）`), lowConfidence(draft.confidence) ? h('span', { className: 'qa-pill qa-pill-amber' }, '待确认') : null),
                  h(Field, { label: '规则' }, h('textarea', { rows: 2, value: draft.fields[key]?.rule ?? '', onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => updateField(key, { rule: event.target.value }) })),
                  h(Field, { label: '样例摘录' }, h('input', { value: draft.fields[key]?.sample ?? '', onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateField(key, { sample: event.target.value }) })),
                  renderEvidence(key),
                ),
              ),
            ),
            draft.evidence.length > 0
              ? h(
                  DrawerSection,
                  { title: '解析证据' },
                  draft.evidence.map((row, index) => h('p', { key: index, className: 'qa-hint', style: { margin: '2px 0' } }, `${row.field ? `${fieldLabel(row.field)} · ` : ''}${row.file}：${row.excerpt}`)),
                )
              : null,
          )
        : null,

      regenOpen
        ? h(
            'div',
            { className: 'qa-modal-mask' },
            h(
              'div',
              { className: 'qa-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '批量重新生成规范差异建议', onClick: (event: React.MouseEvent) => event.stopPropagation() },
              h('h3', null, '批量重新生成规范差异建议'),
              h('p', { className: 'qa-hint' }, '选择目标规范版本与范围，先预览影响，再生成差异建议。只处理草稿用例；人工已确认用例不覆盖，失败项可在建议列表中重试。'),
              h(Field, { label: '目标规范版本' }, h('select', { value: regenTarget, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { setRegenTarget(event.target.value); setRegenImpact(null) } }, h('option', { value: '' }, '请选择已确认版本'), confirmedItems.map((item) => h('option', { key: item.id, value: item.id }, `${item.id}（v${item.version}）${item.title}`)))),
              h(Field, { label: '范围类型' }, h('select', { value: regenKind, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { setRegenKind(event.target.value as 'module' | 'testpoint' | 'case'); setRegenIds([]); setRegenImpact(null) } }, h('option', { value: 'module' }, '按模块'), h('option', { value: 'testpoint' }, '按测试点'), h('option', { value: 'case' }, '按现有用例（输入编号）'))),
              regenKind === 'case'
                ? h(Field, { label: '用例编号（逗号 / 空格分隔，最多 100 个）' }, h('textarea', { rows: 3, value: regenCaseText, placeholder: 'CASE-001, CASE-002', onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => { setRegenCaseText(event.target.value); setRegenImpact(null) } }))
                : h(
                    Field,
                    { label: regenKind === 'module' ? '选择模块' : '选择测试点' },
                    h(
                      'div',
                      { style: { maxHeight: 180, overflowY: 'auto', border: '0.5px solid var(--dsw-alias-border-l1, #e9e9e9)', borderRadius: 8, padding: 8 } },
                      (regenKind === 'module' ? modulesLoad.data?.items ?? [] : testPointsLoad.data?.items ?? []).map((item) =>
                        h(
                          'label',
                          { key: item.id, style: { display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0' } },
                          h('input', {
                            type: 'checkbox',
                            checked: regenIds.includes(item.id),
                            onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                              setRegenImpact(null)
                              setRegenIds(event.target.checked ? [...regenIds, item.id] : regenIds.filter((id) => id !== item.id))
                            },
                          }),
                          h('span', null, `${item.id} ${'name' in item ? (item as { name: string }).name : (item as { title: string }).title}`),
                        ),
                      ),
                    ),
                  ),
              regenImpact
                ? h('p', { className: 'qa-hint' }, `预估：范围 ${regenImpact.scopeCount} 条，纳入 ${regenImpact.considering} 条；将生成 ${regenImpact.willCreate} 条差异建议；跳过已确认 ${regenImpact.skippedConfirmed} 条；无差异 ${regenImpact.aligned} 条；已存在建议 ${regenImpact.alreadySuggested} 条。`)
                : null,
              regenError ? h('p', { className: 'qa-hint', style: { color: 'var(--dsw-alias-text-danger, #d64545)' } }, regenError) : null,
              h(
                'div',
                { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
                h(QaButton, { onClick: () => { setRegenOpen(false); setRegenImpact(null); setRegenError(null) }, disabled: regenBusy }, '取消'),
                h(QaButton, { onClick: () => void previewRegen(), disabled: regenBusy }, regenBusy ? '处理中…' : '预览影响'),
                h(QaButton, { variant: 'primary', onClick: () => void runRegen(), disabled: regenBusy || !regenImpact }, '生成差异建议'),
              ),
            ),
          )
        : null,

      history
        ? h(
            Drawer,
            {
              title: `用例规范 ${history.id}`,
              subtitle: `v${history.version} · ${history.status === 'confirmed' ? '已确认' : '草稿'} · 更新于 ${formatDate(history.updatedAt)}`,
              wide: true,
              onClose: () => setHistory(null),
            },
            h(
              DrawerSection,
              { title: '基本信息' },
              h('p', null, history.title),
              h('p', { className: 'qa-hint' }, `来源：${history.source === 'ai' ? 'AI 解析' : '人工整理'} · 置信度：${confidenceText(history.confidence)} · 样例文件：${history.sourceFiles.length} 个`),
              history.notes ? h('p', { className: 'qa-hint' }, `说明：${history.notes}`) : null,
            ),
            h(
              DrawerSection,
              { title: '字段规范' },
              CASE_SPEC_FIELD_KEYS.map((key) =>
                h(
                  'div',
                  { key, style: { padding: '8px 0', borderBottom: '0.5px solid var(--dsw-alias-border-l1, #e9e9e9)' } },
                  h('strong', null, fieldLabel(key)),
                  h('p', { style: { margin: '4px 0' } }, history.fields[key]?.rule || '—'),
                  history.fields[key]?.sample ? h('p', { className: 'qa-hint', style: { margin: 0 } }, `样例：${history.fields[key]?.sample ?? ''}`) : null,
                ),
              ),
            ),
          )
        : null,
    )
  }

  return { CaseSpecsPage }
}
