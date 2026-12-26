/**
 * 用例规范视图（3 标签页收口：当前规范 / 版本历史与对比 / 规范差异建议；支持手动新建与编辑草稿、一键解析、必填配置与差异明细批量处理）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { renderMarkdown } from '../../ui/markdown.js'
import { BUILTIN_CASE_SPEC_MARKDOWN } from '../../../shared/case-spec-fields.js'
import { formatBytes, toErrorMessage } from '../../../shared/utils.js'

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

interface EditableDraft {
  /** 若存在则走 PATCH 更新既有草稿；否则新建。 */
  editId?: string
  source: 'manual' | 'ai'
  title: string
  notes: string
  confidence: number
  fields: Record<string, CaseSpecFieldValue>
  evidence: DraftEvidence[]
  model: string
  sourceFiles: string[]
}

const fileSizeText = (size: number): string => formatBytes(size)
const fieldLabel = (key: string): string => FIELD_LABELS[key as FieldKey] ?? key

function emptySpecFields(): Record<string, CaseSpecFieldValue> {
  const out: Record<string, CaseSpecFieldValue> = {}
  for (const key of CASE_SPEC_FIELD_KEYS) out[key] = { required: false, rule: '', sample: '' }
  return out
}

export function createCaseSpecsSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    Badge,
    Button,
    Select,
    Seg,
    ActionMenu,
    RowActions,
    BatchBar,
    EntityRef,
    Modal,
    ErrorBanner,
    Empty,
    Drawer,
    DrawerSection,
    Field,
    formatDate,
    startTestModeAiTask,
    confirmDialog,
    Pager,
    usePaged,
  } = kit

  const MAX_FILES = 5
  const MAX_FILE_BYTES = 200 * 1024
  const ALLOWED_EXTENSIONS = ['.md', '.markdown', '.csv', '.txt', '.yaml', '.yml']

  const FORMAT_GUIDANCE: Record<string, { label: string; hint: string }> = {
    '.xmind': {
      label: 'XMind 思维导图',
      hint: 'XMind 文件为压缩包格式，当前版本不直接解析。请在 XMind 中使用「文件 → 导出 → Markdown（或 CSV）」，再上传导出的文件；也可点击「在测试模式中继续完善」。',
    },
    '.xlsx': {
      label: 'Excel 工作簿',
      hint: '请将用例表另存为 CSV（UTF-8）后上传，或复制核心列粘贴为 CSV/Markdown 表格。',
    },
    '.xls': {
      label: 'Excel 工作簿',
      hint: '请另存为 CSV（UTF-8）或 Markdown 后上传。',
    },
  }

  function CaseSpecsPage(): JSX.Element {
    const specs = useLoad<{ items: CaseSpecItem[] }>(() => call('/tp/api/case-specs'), [])
    const suggestionsLoad = useLoad<{ items: CaseSpecSuggestionItem[] }>(() => call('/tp/api/case-spec-suggestions'), [])
    const modulesLoad = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/function-modules'), [])
    const testPointsLoad = useLoad<{ items: Array<{ id: string; title: string }> }>(() => call('/tp/api/testpoints?limit=500'), [])
    const casesLoad = useLoad<{ items: Array<{ id: string; title: string }> }>(() => call('/tp/api/cases?limit=1000'), [])

    const [activeTab, setActiveTab] = useState<'current' | 'history' | 'suggestions'>('current')
    const [files, setFiles] = useState<DraftFile[]>([])
    const [parsing, setParsing] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [draft, setDraft] = useState<EditableDraft | null>(null)
    const [saving, setSaving] = useState(false)
    const [history, setHistory] = useState<CaseSpecItem | null>(null)
    const [inspectSuggestion, setInspectSuggestion] = useState<CaseSpecSuggestionItem | null>(null)
    const [pickedSugs, setPickedSugs] = useState<string[]>([])
    const [usingBuiltin, setUsingBuiltin] = useState(false)
    const [formatHint, setFormatHint] = useState<{ label: string; hint: string } | null>(null)
    const [importOpen, setImportOpen] = useState(false)
    const [importText, setImportText] = useState('')
    const [importError, setImportError] = useState<string | null>(null)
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
    const inputRef = React.useRef<HTMLInputElement | null>(null)

    const items = specs.data?.items ?? []
    const current = items.find((item) => item.status === 'confirmed') ?? null
    const pendingDraft = items.find((item) => item.status === 'draft') ?? null
    const suggestions = suggestionsLoad.data?.items ?? []
    const pendingSuggestions = suggestions.filter((s) => s.status === 'pending')
    const confirmedItems = items.filter((item) => item.status === 'confirmed')
    const caseTitleMap = new Map((casesLoad.data?.items ?? []).map((c) => [c.id, c.title]))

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
          const uploaded = await call('/tp/api/uploads', {
            method: 'POST',
            body: JSON.stringify({ fileName: file.name, content }),
          })
          next.push({ name: file.name, size: file.size, content, path: String(uploaded.filePath ?? ''), status: 'ready' })
        } catch (err) {
          next.push({ name: file.name, size: file.size, content: '', path: '', status: 'error', error: toErrorMessage(err) })
        }
      }
      setFiles(next)
      setActiveTab('current')
    }

    const removeFile = (name: string): void => setFiles(files.filter((file) => file.name !== name))

    const openManualDraft = (base?: CaseSpecItem | null, editExisting = false): void => {
      const fields = emptySpecFields()
      if (base) {
        for (const key of CASE_SPEC_FIELD_KEYS) {
          fields[key] = {
            required: Boolean(base.fields[key]?.required),
            rule: base.fields[key]?.rule ?? '',
            sample: base.fields[key]?.sample ?? '',
          }
        }
      }
      setDraft({
        ...(editExisting && base ? { editId: base.id } : {}),
        source: base?.source ?? 'manual',
        title: base ? base.title : '团队用例规范',
        notes: base?.notes ?? '',
        confidence: base?.confidence ?? 1,
        fields,
        evidence: [],
        model: editExisting ? '编辑草稿' : '人工新建',
        sourceFiles: base?.sourceFiles ? [...base.sourceFiles] : [],
      })
      setError(null)
    }

    const parseSamplesDirect = async (): Promise<void> => {
      const readyFiles = files.filter((f) => f.status === 'ready')
      if (readyFiles.length === 0) return
      setParsing(true)
      setError(null)
      try {
        const res = await call('/tp/api/case-specs/parse', {
          method: 'POST',
          body: JSON.stringify({
            files: readyFiles.map((f) => ({ name: f.name, content: f.content })),
          }),
        })
        const next = draftFromAiJson(res?.draft ?? res)
        if (!next) throw new Error('宿主解析结果缺少 fields 字段，请改用测试模式会话解析')
        setDraft(next)
        setNotice('已完成样例自动解析并生成草案，请逐项核对规则与必填勾选后保存。')
      } catch (err) {
        setError(`${toErrorMessage(err)}（也可点击「AI 解析（测试模式）」在会话中提炼）`)
      } finally {
        setParsing(false)
      }
    }

    const draftFromAiJson = (raw: unknown): EditableDraft | null => {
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
        source: 'ai',
        title: typeof source.title === 'string' && source.title.trim() ? source.title.trim() : '团队用例规范',
        notes: typeof source.notes === 'string' ? source.notes : '',
        confidence: typeof source.confidence === 'number' ? source.confidence : 0,
        fields,
        evidence,
        model: typeof source.model === 'string' ? source.model : 'AI 解析',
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
        setImportError('AI 回复中没有可用的字段规则，请让 AI 按 case-spec 技能重新输出')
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

    const saveDraft = async (andConfirm: boolean): Promise<void> => {
      if (!draft || !draft.title.trim()) return
      if (andConfirm) {
        const confirmed = await confirmDialog(
          `将把「${draft.title}」保存并立即生效${current && !draft.editId ? `（当前为 v${current.version}，本次将生成 v${current.version + 1}）` : ''}。请确认已核对规则与必填项。`,
          { title: '确认保存并生效用例规范', confirmLabel: '保存并确认' },
        )
        if (!confirmed) return
      }
      setSaving(true)
      setError(null)
      try {
        let targetId = draft.editId ?? ''
        let versionText = ''
        if (targetId) {
          const updated = await call(`/tp/api/case-specs/${encodeURIComponent(targetId)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              title: draft.title.trim(),
              notes: draft.notes,
              fields: draft.fields,
            }),
          })
          versionText = String(updated.item?.version ?? '')
        } else {
          const created = await call('/tp/api/case-specs', {
            method: 'POST',
            body: JSON.stringify({
              title: draft.title.trim(),
              notes: draft.notes,
              confidence: draft.confidence,
              source: draft.source,
              sourceFiles: draft.sourceFiles,
              lineage: current?.lineage,
              fields: draft.fields,
            }),
          })
          targetId = String(created.item?.id ?? '')
          versionText = String(created.item?.version ?? '')
        }
        if (!targetId) throw new Error('规范保存失败：宿主未返回编号')
        if (andConfirm) {
          await call(`/tp/api/case-specs/${encodeURIComponent(targetId)}/confirm`, { method: 'POST' })
        }
        setDraft(null)
        setFiles([])
        setNotice(andConfirm ? `已保存并确认团队用例规范：${targetId}${versionText ? `（v${versionText}）` : ''}` : `已保存用例规范草稿：${targetId}`)
        specs.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setSaving(false)
      }
    }

    const confirmSpecItem = async (target: CaseSpecItem): Promise<void> => {
      const ok = await confirmDialog(`确认后将把 ${target.id}（v${target.version}）作为当前生效的团队用例规范。`, {
        title: '确认团队用例规范',
        confirmLabel: '确认生效',
      })
      if (!ok) return
      setError(null)
      try {
        await call(`/tp/api/case-specs/${encodeURIComponent(target.id)}/confirm`, { method: 'POST' })
        setNotice(`已确认团队用例规范：${target.id}（v${target.version}）`)
        specs.reload()
      } catch (err) {
        setError(toErrorMessage(err))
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
        skill: 'case-spec',
        instruction: '请依据 `case-spec` 技能的字段契约，读取上面列出的样例文件，输出团队用例规范的 JSON 草案（title、notes、confidence、fields、evidence），用一个 JSON 代码块返回，便于复制回页面「导入 AI 回复」；不要直接写入正式资产。',
        context: `- 样例文件（工作区临时目录）：\n${fileList}\n${assets}`,
      }).catch((err: unknown) => setError(toErrorMessage(err)))
    }

    const applySuggestions = async (ids: string[], action: 'accept' | 'ignore'): Promise<void> => {
      if (ids.length === 0) return
      try {
        const result = await call('/tp/api/case-spec-suggestions/apply', {
          method: 'POST',
          body: JSON.stringify({ ids, action }),
        })
        const applied = Array.isArray(result.applied) ? result.applied.length : 0
        const skipped = Array.isArray(result.skipped) ? result.skipped.length : 0
        const failed = Array.isArray(result.failed) ? result.failed.length : 0
        setPickedSugs([])
        if (inspectSuggestion && ids.includes(inspectSuggestion.id)) setInspectSuggestion(null)
        setNotice(`${action === 'accept' ? '已接受' : '已忽略'} ${applied} 条建议${skipped ? `，跳过 ${skipped} 条` : ''}${failed ? `，失败 ${failed} 条` : ''}`)
        suggestionsLoad.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const retrySuggestion = async (id: string): Promise<void> => {
      try {
        await call(`/tp/api/case-spec-suggestions/${encodeURIComponent(id)}/retry`, { method: 'POST' })
        setNotice(`已重新入队建议 ${id}，状态回到待处理`)
        suggestionsLoad.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const collectRegenScope = (): { kind: 'module' | 'testpoint' | 'case'; ids: string[] } | null => {
      if (regenKind === 'case') {
        const ids = regenCaseText
          .split(/[\s,，、]+/)
          .map((item) => item.trim())
          .filter(Boolean)
        return ids.length > 0 ? { kind: 'case', ids } : null
      }
      return regenIds.length > 0 ? { kind: regenKind, ids: regenIds } : null
    }

    const previewRegen = async (): Promise<void> => {
      const targetId = regenTarget || current?.id || ''
      const scope = collectRegenScope()
      if (!targetId) {
        setRegenError('请先选择已确认的目标规范版本')
        return
      }
      if (!scope) {
        setRegenError('请至少选择一个模块、测试点或用例编号')
        return
      }
      setRegenBusy(true)
      setRegenError(null)
      try {
        const res = await call(`/tp/api/case-specs/${encodeURIComponent(targetId)}/regenerate`, {
          method: 'POST',
          body: JSON.stringify({ scope, dryRun: true }),
        })
        setRegenImpact(res.impact as RegenImpact)
      } catch (err) {
        setRegenError(toErrorMessage(err))
      } finally {
        setRegenBusy(false)
      }
    }

    const runRegen = async (): Promise<void> => {
      const targetId = regenTarget || current?.id || ''
      const scope = collectRegenScope()
      if (!targetId || !scope) return
      setRegenBusy(true)
      setRegenError(null)
      try {
        const res = await call(`/tp/api/case-specs/${encodeURIComponent(targetId)}/regenerate`, {
          method: 'POST',
          body: JSON.stringify({ scope, dryRun: false }),
        })
        const created = Array.isArray(res.created) ? res.created.length : 0
        setRegenOpen(false)
        setRegenImpact(null)
        setActiveTab('suggestions')
        setNotice(`已生成 ${created} 条规范差异建议（仅对草稿用例生效，人工已确认用例自动跳过）`)
        suggestionsLoad.reload()
      } catch (err) {
        setRegenError(toErrorMessage(err))
      } finally {
        setRegenBusy(false)
      }
    }

    const baseItem = items.find((item) => item.id === diffBase) ?? null
    const targetItem = items.find((item) => item.id === diffTarget) ?? null
    const diffRows =
      baseItem && targetItem
        ? CASE_SPEC_FIELD_KEYS.map((key) => {
            const left = baseItem.fields[key] ?? {}
            const right = targetItem.fields[key] ?? {}
            const same = Boolean(left.required) === Boolean(right.required) && (left.rule ?? '') === (right.rule ?? '') && (left.sample ?? '') === (right.sample ?? '')
            return {
              key,
              label: fieldLabel(key),
              same,
              before: `${left.required ? '（必填）' : ''}${left.rule ?? '（空）'}`,
              after: `${right.required ? '（必填）' : ''}${right.rule ?? '（空）'}`,
              sample: [left.sample ?? '', right.sample ?? ''] as [string, string],
            }
          }).filter((row) => !row.same)
        : []

    const confidenceText = (value: number | null): string => (value === null ? '未提供' : `${Math.round(value * 100)}%`)
    const lowConfidence = (value: number | null): boolean => value !== null && value < 0.7

    const renderEvidence = (fieldKey: string): JSX.Element | null => {
      if (!draft) return null
      const matched = draft.evidence.filter((row) => row.field === fieldKey)
      if (matched.length === 0) return null
      return h(
        'div',
        { className: 'tp-hint', style: { marginTop: 4 } },
        matched.map((row, idx) => h('div', { key: idx }, `证据（${row.file}）：${row.excerpt}`)),
      )
    }

    const pendingSugIds = pendingSuggestions.map((s) => s.id)
    const allPendingSugSelected = pendingSugIds.length > 0 && pendingSugIds.every((id) => pickedSugs.includes(id))

    const pagedItems = usePaged(items)
    const pagedSuggestions = usePaged(suggestions)
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: specs.error ?? error }),
      notice
        ? h(
            'div',
            { className: 'tp-callout tp-callout-success', role: 'status' },
            h('span', null, notice),
            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setNotice(null) }, '知道了'),
          )
        : null,
      formatHint
        ? h(
            'div',
            { className: 'tp-callout tp-callout-warn' },
            h(
              'div',
              { className: 'tp-stack', style: { gap: 6, flex: '1 1 auto' } },
              h('strong', null, `${formatHint.label}：请先导出为 Markdown 或 CSV`),
              h('span', null, formatHint.hint),
              h(
                'div',
                { className: 'tp-row', style: { gap: 6 } },
                h(Button, { size: 'sm', onClick: () => setFormatHint(null) }, '知道了'),
                h(Button, { size: 'sm', onClick: openAiSession }, '在测试模式中继续完善'),
              ),
            ),
          )
        : null,
      h('input', {
        id: 'tp-casespec-upload',
        ref: inputRef,
        type: 'file',
        accept: ALLOWED_EXTENSIONS.join(','),
        multiple: true,
        style: { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' },
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => void onFilesPicked(event),
      }),
      h(
        'div',
        { className: 'tp-toolbar tp-toolbar-spread' },
        h(Seg, {
          value: activeTab,
          items: [
            { value: 'current', label: '当前规范' },
            { value: 'history', label: `版本历史与对比（${items.length}）` },
            { value: 'suggestions', label: `差异建议${pendingSuggestions.length > 0 ? `（${pendingSuggestions.length} 待处理）` : `（${suggestions.length}）`}` },
          ],
          onChange: (v: string) => setActiveTab(v as 'current' | 'history' | 'suggestions'),
        }),
        h(
          'div',
          { className: 'tp-toolbar' },
          h(ActionMenu, {
            label: '从样例 / AI 导入',
            items: [
              { key: 'upload', label: '上传样例用例（MD/CSV/TXT/YAML）', onClick: () => inputRef.current?.click() },
              { key: 'ai', label: '在测试模式中提炼规范', onClick: openAiSession },
              { key: 'import', label: '导入 AI 回复 JSON', onClick: () => { setImportOpen(true); setImportError(null) } },
            ],
          }),
          h(Button, { variant: 'primary', onClick: () => openManualDraft(current, false) }, current ? '基于当前新建版本' : '新建规范'),
        ),
      ),

      activeTab === 'current'
        ? h(
            'div',
            { className: 'tp-stack' },
            files.length > 0
              ? h(
                  'div',
                  { className: 'tp-panel' },
                  h(
                    'div',
                    { className: 'tp-panel-head' },
                    h('h3', null, `已上传样例文件（${files.length}/${MAX_FILES}）`),
                    h(
                      'div',
                      { className: 'tp-toolbar' },
                      h(Button, { size: 'sm', variant: 'primary', disabled: parsing, onClick: () => void parseSamplesDirect() }, parsing ? '解析中…' : '一键 AI 解析'),
                      h(Button, { size: 'sm', onClick: openAiSession }, '在测试模式中继续完善'),
                      h(Button, { size: 'sm', onClick: () => setFiles([]) }, '清空'),
                    ),
                  ),
                  h(
                    'div',
                    { className: 'tp-stack', style: { padding: '0 16px 14px', gap: 6 } },
                    files.map((file) =>
                      h(
                        'div',
                        { key: file.name, className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                        h('span', null, file.name, ' ', h('span', { className: 'tp-hint' }, `(${fileSizeText(file.size)})`)),
                        h(Button, { size: 'sm', onClick: () => removeFile(file.name) }, '移除'),
                      ),
                    ),
                  ),
                )
              : null,
            pendingDraft
              ? h(
                  'div',
                  { className: 'tp-callout tp-callout-warn' },
                  h(
                    'div',
                    null,
                    h('strong', null, `待确认草稿：${pendingDraft.title}（${pendingDraft.id} · v${pendingDraft.version}）`),
                    h('div', { className: 'tp-hint' }, `更新于 ${formatDate(pendingDraft.updatedAt)}`),
                  ),
                  h(
                    'div',
                    { className: 'tp-row', style: { gap: 6 } },
                    h(Button, { size: 'sm', onClick: () => openManualDraft(pendingDraft, true) }, '编辑草稿'),
                    h(Button, { size: 'sm', variant: 'primary', onClick: () => void confirmSpecItem(pendingDraft) }, '确认生效'),
                  ),
                )
              : null,
            current
              ? h(
                  'div',
                  { className: 'tp-panel' },
                  h(
                    'div',
                    { className: 'tp-panel-head' },
                    h(
                      'div',
                      null,
                      h('h3', null, `${current.title}（v${current.version}）`),
                      h(
                        'div',
                        { className: 'tp-row', style: { gap: 6, marginTop: 4, flexWrap: 'wrap', alignItems: 'center' } },
                        h('span', { className: 'tp-code' }, current.id),
                        h(Badge, { status: 'confirmed' }),
                        h('span', { className: 'tp-hint' }, `置信度 ${confidenceText(current.confidence)} · 更新于 ${formatDate(current.updatedAt)}`),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-toolbar' },
                      h(Button, { size: 'sm', onClick: () => setHistory(current) }, '完整详情'),
                      h(Button, { size: 'sm', onClick: () => setRegenOpen(true) }, '检测用例差异…'),
                    ),
                  ),
                  h(
                    'div',
                    { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10, padding: '0 16px 16px' } },
                    CASE_SPEC_FIELD_KEYS.filter((key) => (current.fields[key]?.rule ?? '') !== '' || current.fields[key]?.required).map((key) =>
                      h(
                        'div',
                        { key, className: 'tp-drawer-section', style: { padding: '10px 12px' } },
                        h(
                          'div',
                          { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                          h('strong', { style: { fontSize: 'var(--tp-fs-base)' } }, fieldLabel(key)),
                          current.fields[key]?.required ? h('span', { className: 'tp-pill tp-pill-amber' }, '必填') : null,
                        ),
                        h('div', { style: { fontSize: 'var(--tp-fs-base)', lineHeight: 1.5 } }, current.fields[key]?.rule || '—'),
                        current.fields[key]?.sample ? h('div', { className: 'tp-hint', style: { fontSize: 'var(--tp-fs-sm)' } }, `样例：${current.fields[key]?.sample}`) : null,
                      ),
                    ),
                  ),
                )
              : !pendingDraft && files.length === 0
                ? h(Empty, {
                    text: usingBuiltin ? '当前使用插件内置用例规范' : '未配置团队用例规范，AI 将使用插件内置规范',
                    hint: '可上传团队高质量样例用例由 AI 提炼规范草案，或直接点击「新建规范」手工配置。',
                    action: h(
                      'div',
                      { className: 'tp-row', style: { justifyContent: 'center', gap: 8 } },
                      h(Button, { variant: 'default', onClick: () => inputRef.current?.click() }, '上传样例用例'),
                      h(Button, { onClick: () => openManualDraft(null, false) }, '手工新建规范'),
                      usingBuiltin ? null : h(Button, { onClick: () => setUsingBuiltin(true) }, '查看内置规范'),
                    ),
                  })
                : null,
          !pendingDraft && files.length === 0 && !current
            ? h('div', { className: 'tp-panel', style: { padding: '16px 20px' } }, renderMarkdown(h, BUILTIN_CASE_SPEC_MARKDOWN))
            : null,
          )
        : null,

      activeTab === 'history'
        ? h(
            'div',
            { className: 'tp-stack' },
            h(
              'div',
              { className: 'tp-panel' },
              h(
                'div',
                { className: 'tp-panel-head' },
                h('h3', null, `规范版本历史（${items.length}）`),
                confirmedItems.length > 0 ? h(Button, { size: 'sm', onClick: () => setRegenOpen(true) }, '批量重新生成差异建议…') : null,
              ),
              items.length === 0
                ? h(Empty, { text: '暂无规范版本记录' })
                : h(
                    'table',
                    { className: 'tp-table' },
                    h('thead', null, h('tr', null, ['编号', '版本', '状态', '标题', '来源', '置信度', '更新时间', '操作'].map((label) => h('th', { key: label }, label)))),
                    h(
                      'tbody',
                      null,
                      pagedItems.items.map((item) =>
                        h(
                          'tr',
                          { key: item.id },
                          h('td', { className: 'tp-mono' }, item.id),
                          h('td', { className: 'tp-mono' }, `v${item.version}`),
                          h('td', null, h(Badge, { status: item.status })),
                          h('td', null, h('button', { type: 'button', className: 'tp-row-title-btn', onClick: () => setHistory(item) }, h('span', { className: 'tp-row-title-text' }, item.title))),
                          h('td', null, item.source === 'ai' ? h('span', { className: 'tp-pill tp-pill-amber' }, 'AI') : h('span', { className: 'tp-pill tp-pill-gray' }, '人工')),
                          h('td', null, confidenceText(item.confidence)),
                          h('td', { className: 'tp-hint' }, formatDate(item.updatedAt)),
                          h(
                            'td',
                            null,
                            h(RowActions, {
                              direct: [{ label: '查看', onClick: () => setHistory(item) }],
                              overflow: [
                                item.status === 'draft' ? { label: '编辑草稿', onClick: () => openManualDraft(item, true) } : null,
                                item.status === 'draft' ? { label: '确认生效', onClick: () => void confirmSpecItem(item) } : null,
                                { label: '基于此版新建草稿', onClick: () => openManualDraft(item, false) },
                              ],
                            }),
                          ),
                        ),
                      ),
                    ),
                  ),
              h(Pager, { page: pagedItems.page, total: items.length, onPage: pagedItems.setPage }),
            ),
            items.length >= 2
              ? h(
                  'div',
                  { className: 'tp-panel' },
                  h('div', { className: 'tp-panel-head' }, h('h3', null, '版本字段对比')),
                  h(
                    'div',
                    { className: 'tp-stack', style: { padding: '0 16px 16px' } },
                    h(
                      'div',
                      { className: 'tp-row', style: { flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' } },
                      h(
                        Field,
                        { label: '基准版本' },
                        h(
                          Select,
                          { className: 'tp-select', value: diffBase, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setDiffBase(e.target.value) },
                          h('option', { value: '' }, '请选择基准版本'),
                          ...items.map((item) => h('option', { key: item.id, value: item.id }, `${item.id}（v${item.version} · ${item.status === 'confirmed' ? '已确认' : '草稿'}）`)),
                        ),
                      ),
                      h(
                        Field,
                        { label: '目标版本' },
                        h(
                          Select,
                          { className: 'tp-select', value: diffTarget, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setDiffTarget(e.target.value) },
                          h('option', { value: '' }, '请选择目标版本'),
                          ...items.map((item) => h('option', { key: item.id, value: item.id }, `${item.id}（v${item.version} · ${item.status === 'confirmed' ? '已确认' : '草稿'}）`)),
                        ),
                      ),
                    ),
                    diffRows.length > 0
                      ? h(
                          'div',
                          { className: 'tp-stack', style: { gap: 8 } },
                          h('div', { className: 'tp-hint' }, `共 ${diffRows.length} 项字段差异（${diffBase} → ${diffTarget}）`),
                          diffRows.map((row) =>
                            h(
                              'div',
                              { key: row.key, className: 'tp-drawer-section', style: { padding: '10px 12px' } },
                              h('strong', null, `${row.label}（${row.key}）`),
                              h('div', { className: 'tp-hint' }, `基准：${row.before}`),
                              h('div', null, `目标：${row.after}`),
                              row.sample[0] !== row.sample[1] ? h('div', { className: 'tp-hint' }, `样例：${row.sample[0] || '（空）'} → ${row.sample[1] || '（空）'}`) : null,
                            ),
                          ),
                        )
                      : diffBase && diffTarget
                        ? h('div', { className: 'tp-hint' }, '两个版本在 10 个字段上无差异。')
                        : null,
                  ),
                )
              : null,
          )
        : null,

      activeTab === 'suggestions'
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, `规范差异建议（${suggestions.length}）`),
              confirmedItems.length > 0 ? h(Button, { size: 'sm', variant: 'primary', onClick: () => setRegenOpen(true) }, '生成差异建议…') : null,
            ),
            h(
              BatchBar,
              { selectedCount: pickedSugs.length, onClear: () => setPickedSugs([]) },
              h(Button, { size: 'sm', variant: 'primary', onClick: () => void applySuggestions(pickedSugs, 'accept') }, '批量接受'),
              h(Button, { size: 'sm', onClick: () => void applySuggestions(pickedSugs, 'ignore') }, '批量忽略'),
            ),
            suggestions.length === 0
              ? h(Empty, { text: '暂无规范差异建议', hint: '规范升级后，可点击「生成差异建议…」检查草稿用例的字段缺口。' })
              : h(
                  'table',
                  { className: 'tp-table' },
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      h(
                        'th',
                        { style: { width: 36 } },
                        h('input', {
                          type: 'checkbox',
                          checked: allPendingSugSelected,
                          disabled: pendingSugIds.length === 0,
                          'aria-label': '全选待处理建议',
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setPickedSugs(e.target.checked ? pendingSugIds : []),
                        }),
                      ),
                      h('th', { style: { width: 112 } }, '建议编号'),
                      h('th', null, '关联用例'),
                      h('th', { style: { width: 130 } }, '目标规范'),
                      h('th', { style: { width: 80 } }, '差异项'),
                      h('th', { style: { width: 96 } }, '状态'),
                      h('th', { style: { width: 168 } }, '操作'),
                    ),
                  ),
                  h(
                    'tbody',
                    null,
                    pagedSuggestions.items.map((item) =>
                      h(
                        'tr',
                        { key: item.id },
                        h(
                          'td',
                          null,
                          item.status === 'pending'
                            ? h('input', {
                                type: 'checkbox',
                                checked: pickedSugs.includes(item.id),
                                'aria-label': `选择建议 ${item.id}`,
                                onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                  setPickedSugs((prev) => (e.target.checked ? Array.from(new Set([...prev, item.id])) : prev.filter((x) => x !== item.id))),
                              })
                            : null,
                        ),
                        h('td', { className: 'tp-mono' }, item.id),
                        h('td', null, h(EntityRef, { id: item.caseId, name: caseTitleMap.get(item.caseId) ?? null })),
                        h('td', { className: 'tp-mono' }, `${item.specId} v${item.specVersion}`),
                        h(
                          'td',
                          null,
                          h('button', { type: 'button', className: 'tp-entity-ref tp-entity-ref-link tp-mono', onClick: () => setInspectSuggestion(item) }, `${item.changes.length} 项`),
                        ),
                        h(
                          'td',
                          null,
                          h(
                            'span',
                            { className: item.status === 'pending' ? 'tp-pill tp-pill-amber' : item.status === 'accepted' ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-gray' },
                            item.status === 'pending' ? '待处理' : item.status === 'accepted' ? '已接受' : item.status === 'ignored' ? '已忽略' : item.status === 'failed' ? '失败' : '已跳过',
                          ),
                        ),
                        h(
                          'td',
                          null,
                          h(RowActions, {
                            direct: [{ label: '查看差异', onClick: () => setInspectSuggestion(item) }],
                            overflow: [
                              item.status === 'pending' ? { label: '接受建议', onClick: () => void applySuggestions([item.id], 'accept') } : null,
                              item.status === 'pending' ? { label: '忽略建议', onClick: () => void applySuggestions([item.id], 'ignore') } : null,
                              item.status === 'failed' ? { label: '重试', onClick: () => void retrySuggestion(item.id) } : null,
                            ],
                          }),
                        ),
                      ),
                    ),
                  ),
                ),
              h(Pager, { page: pagedSuggestions.page, total: suggestions.length, onPage: pagedSuggestions.setPage }),
          )
        : null,

      inspectSuggestion
        ? h(
            Drawer,
            {
              title: `规范差异明细 · ${inspectSuggestion.id}`,
              subtitle: `用例 ${inspectSuggestion.caseId} → 目标规范 ${inspectSuggestion.specId}（v${inspectSuggestion.specVersion}）`,
              wide: true,
              backdropDismiss: true,
              onClose: () => setInspectSuggestion(null),
              footer:
                inspectSuggestion.status === 'pending'
                  ? h(
                      'div',
                      { className: 'tp-drawer-foot-split' },
                      h(Button, { onClick: () => void applySuggestions([inspectSuggestion.id], 'ignore') }, '忽略'),
                      h(Button, { variant: 'primary', onClick: () => void applySuggestions([inspectSuggestion.id], 'accept') }, '接受建议'),
                    )
                  : h('div', { className: 'tp-row', style: { justifyContent: 'flex-end', width: '100%' } }, h(Button, { onClick: () => setInspectSuggestion(null) }, '关闭')),
            },
            inspectSuggestion.failureReason ? h('div', { className: 'tp-callout tp-callout-danger' }, h('span', null, inspectSuggestion.failureReason)) : null,
            h(
              DrawerSection,
              { title: `字段级差异（${inspectSuggestion.changes.length} 项）` },
              inspectSuggestion.changes.length === 0
                ? h('div', { className: 'tp-hint' }, '无差异字段')
                : inspectSuggestion.changes.map((chg, idx) =>
                    h(
                      'div',
                      { key: idx, className: 'tp-drawer-section', style: { padding: '10px 12px' } },
                      h('strong', null, `${chg.label || fieldLabel(chg.field)}（${chg.field}）`),
                      renderMarkdown(h, String(chg.reason ?? '')),
                    ),
                  ),
            ),
          )
        : null,

      importOpen
        ? h(
            Modal,
            {
              title: '导入 AI 回复 JSON',
              description: '粘贴测试模式按 case-spec 技能输出的 JSON 回复，校验后生成可编辑草案。',
              onClose: () => { setImportOpen(false); setImportError(null) },
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', gap: 8 } },
                h(Button, { onClick: () => { setImportOpen(false); setImportError(null) } }, '取消'),
                h(Button, { variant: 'primary', onClick: importAiReply }, '解析为草案'),
              ),
            },
            h(ErrorBanner, { error: importError }),
            h(Field, { label: 'AI 回复内容' }, h('textarea', { className: 'tp-input', rows: 12, value: importText, placeholder: '粘贴包含 fields / evidence 的 JSON 对象…', onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setImportText(event.target.value) })),
          )
        : null,

      draft
        ? h(
            Drawer,
            {
              title: draft.editId ? `编辑用例规范草稿 · ${draft.editId}` : '编辑用例规范草案',
              subtitle: `来源：${draft.model || '人工编辑'}；可勾选每个字段是否为必填项。`,
              wide: true,
              onClose: () => setDraft(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(Button, { onClick: () => setDraft(null), disabled: saving }, '取消'),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(Button, { onClick: () => void saveDraft(false), disabled: saving }, saving ? '保存中…' : '存为草稿'),
                  h(Button, { variant: 'primary', onClick: () => void saveDraft(true), disabled: saving }, saving ? '保存中…' : '保存并确认生效'),
                ),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              DrawerSection,
              { title: '规范标题与说明' },
              h(Field, { label: '规范标题' }, h('input', { className: 'tp-input', value: draft.title, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, title: event.target.value }) })),
              h(Field, { label: '补充说明' }, h('textarea', { className: 'tp-input', rows: 3, value: draft.notes, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDraft({ ...draft, notes: event.target.value }) })),
              h('p', { className: 'tp-hint', style: { marginBottom: 0 } }, `解析置信度：${confidenceText(draft.confidence)}${lowConfidence(draft.confidence) ? '（建议补充样例或人工校对规则）' : ''}`),
            ),
            h(
              DrawerSection,
              { title: '字段规则与必填约束' },
              CASE_SPEC_FIELD_KEYS.map((key) =>
                h(
                  'div',
                  { key, style: { padding: '10px 0', borderBottom: '0.5px solid var(--tp-border-1)' } },
                  h(
                    'div',
                    { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 } },
                    h('strong', null, `${fieldLabel(key)}（${key}）`),
                    h(
                      'label',
                      { className: 'tp-check-inline' },
                      h('input', {
                        type: 'checkbox',
                        checked: Boolean(draft.fields[key]?.required),
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) => updateField(key, { required: e.target.checked }),
                      }),
                      h('span', null, '必填'),
                    ),
                  ),
                  h(Field, { label: '规则' }, h('textarea', { className: 'tp-input', rows: 2, value: draft.fields[key]?.rule ?? '', onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => updateField(key, { rule: event.target.value }) })),
                  h(Field, { label: '样例摘录' }, h('input', { className: 'tp-input', value: draft.fields[key]?.sample ?? '', onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateField(key, { sample: event.target.value }) })),
                  renderEvidence(key),
                ),
              ),
            ),
            draft.evidence.length > 0
              ? h(
                  DrawerSection,
                  { title: '解析证据' },
                  draft.evidence.map((row, index) => h('p', { key: index, className: 'tp-hint', style: { margin: '2px 0' } }, `${row.field ? `${fieldLabel(row.field)} · ` : ''}${row.file}：${row.excerpt}`)),
                )
              : null,
          )
        : null,

      regenOpen
        ? h(
            Modal,
            {
              title: '批量重新生成规范差异建议',
              description: '先预览影响再生成差异建议；仅处理草稿用例，不覆盖已确认用例。',
              onClose: () => { if (!regenBusy) { setRegenOpen(false); setRegenImpact(null); setRegenError(null) } },
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', gap: 8 } },
                h(Button, { onClick: () => { setRegenOpen(false); setRegenImpact(null); setRegenError(null) }, disabled: regenBusy }, '取消'),
                h(Button, { onClick: () => void previewRegen(), disabled: regenBusy }, regenBusy ? '处理中…' : '预览影响'),
                h(Button, { variant: 'primary', onClick: () => void runRegen(), disabled: regenBusy || !regenImpact }, '生成差异建议'),
              ),
            },
            h(ErrorBanner, { error: regenError }),
            h(
              Field,
              { label: '目标规范版本' },
              h(
                Select,
                { className: 'tp-select', value: regenTarget, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { setRegenTarget(e.target.value); setRegenImpact(null) } },
                h('option', { value: '' }, '请选择已确认版本'),
                ...confirmedItems.map((item) => h('option', { key: item.id, value: item.id }, `${item.id}（v${item.version}）${item.title}`)),
              ),
            ),
            h(
              Field,
              { label: '范围类型' },
              h(
                Select,
                { className: 'tp-select', value: regenKind, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { setRegenKind(e.target.value as 'module' | 'testpoint' | 'case'); setRegenIds([]); setRegenImpact(null) } },
                h('option', { value: 'module' }, '按模块'),
                h('option', { value: 'testpoint' }, '按测试点'),
                h('option', { value: 'case' }, '按现有用例（输入编号）'),
              ),
            ),
            regenKind === 'case'
              ? h(Field, { label: '用例编号（逗号 / 空格分隔，最多 100 个）' }, h('textarea', { className: 'tp-input', rows: 3, value: regenCaseText, placeholder: 'CASE-001, CASE-002', onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => { setRegenCaseText(event.target.value); setRegenImpact(null) } }))
              : h(
                  Field,
                  { label: regenKind === 'module' ? '选择模块' : '选择测试点' },
                  h(
                    'div',
                    { style: { maxHeight: 180, overflowY: 'auto', border: '0.5px solid var(--tp-border-2)', borderRadius: 8, padding: 8 } },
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
                        h('span', null, `${'name' in item ? (item as { name: string }).name : (item as { title: string }).title}（${item.id}）`),
                      ),
                    ),
                  ),
                ),
            regenImpact
              ? h('div', { className: 'tp-callout tp-callout-info' }, h('span', null, `预估：范围 ${regenImpact.scopeCount} 条，纳入 ${regenImpact.considering} 条；将生成 ${regenImpact.willCreate} 条建议；跳过已确认 ${regenImpact.skippedConfirmed} 条；无差异 ${regenImpact.aligned} 条。`))
              : null,
          )
        : null,

      history
        ? h(
            Drawer,
            {
              title: `用例规范 ${history.id}`,
              subtitle: `v${history.version} · ${history.status === 'confirmed' ? '已确认' : '草稿'} · 更新于 ${formatDate(history.updatedAt)}`,
              wide: true,
              backdropDismiss: true,
              onClose: () => setHistory(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  history.status === 'draft'
                    ? h(Button, { size: 'sm', onClick: () => { const target = history; setHistory(null); openManualDraft(target, true) } }, '编辑草稿')
                    : h(Button, { size: 'sm', onClick: () => { const target = history; setHistory(null); openManualDraft(target, false) } }, '基于此版新建草稿'),
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  history.status === 'draft' ? h(Button, { size: 'sm', variant: 'primary', onClick: () => { const target = history; setHistory(null); void confirmSpecItem(target) } }, '确认生效') : null,
                  h(Button, { size: 'sm', onClick: () => setHistory(null) }, '关闭'),
                ),
              ),
            },
            h(
              DrawerSection,
              { title: '基本信息' },
              h('p', { style: { margin: 0, fontWeight: 500 } }, history.title),
              h('p', { className: 'tp-hint', style: { margin: 0 } }, `来源：${history.source === 'ai' ? 'AI 解析' : '人工整理'} · 置信度：${confidenceText(history.confidence)} · 样例文件：${history.sourceFiles.length} 个`),
              history.notes ? renderMarkdown(h, String(history.notes ?? '')) : null,
            ),
            h(
              DrawerSection,
              { title: '字段规范' },
              CASE_SPEC_FIELD_KEYS.map((key) =>
                h(
                  'div',
                  { key, style: { padding: '8px 0', borderBottom: '0.5px solid var(--tp-border-1)' } },
                  h(
                    'div',
                    { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                    h('strong', null, fieldLabel(key)),
                    history.fields[key]?.required ? h('span', { className: 'tp-pill tp-pill-amber' }, '必填') : null,
                  ),
                  h('p', { style: { margin: '4px 0' } }, history.fields[key]?.rule || '—'),
                  history.fields[key]?.sample ? h('p', { className: 'tp-hint', style: { margin: 0 } }, `样例：${history.fields[key]?.sample ?? ''}`) : null,
                ),
              ),
            ),
          )
        : null,
    )
  }

  return { CaseSpecsPage }
}
