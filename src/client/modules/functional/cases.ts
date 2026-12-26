/**
 * 功能测试用例视图：结构化编辑、AI 预评审、L2 批量通过、带原因打回与跨页上下文筛选。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { renderMarkdown } from '../../ui/markdown.js'
import { STATUS_LABEL } from '../../workbench-config.js'
import {
  FUNCTIONAL_ACTIONS,
  type CaseItem,
  type FunctionModuleItem,
  type FunctionalFilterPayload,
  type StructuredStepItem,
} from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { caseSpecCoverageLabel } from '../../../shared/case-spec-fields.js'

export function createCasesSection(kit: ClientKit, ReviewBadge: (props: { review: string }) => JSX.Element) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    usePageMemory,
    nowText,
    Badge,
    Button,
    ActionMenu,
    Select,
    Seg,
    Modal,
    ErrorBanner,
    Empty,
    Field,
    StatCard,
    Drawer,
    DrawerSection,
    Kv,
    RunDrawer,
    showToast,
    confirmDialog,
    TableFrame,
    RowActions,
    BatchBar,
    EntityRef,
    TagInput,
    FilterBar,
    InfoTip,
    Pager,
    usePaged,
    DrawerNav,
    startTestModeAiTask,
    buildWebScriptFromCaseAiTask,
    buildCaseRevisionAiTask,
    buildAppScriptFromCaseAiTask,
    buildBatchWebScriptsAiTask,
    navigateWorkbench,
  } = kit
  const { runStatusLabel } = { runStatusLabel: (s: string) => ({ passed: '通过', failed: '失败', error: '异常', running: '运行中', queued: '排队中', canceled: '已取消' }[s] ?? s) }

  const REVIEW_LABEL: Record<string, string> = { pending: '待评审', passed: '评审通过', rejected: '评审不通过' }
  const PRIORITY_OPTIONS = ['P0', 'P1', 'P2', 'P3']

  /** 从用例对象提取可编辑的结构化步骤（无缝兼容旧纯文本 steps）。 */
  function toEditableSteps(item: Pick<CaseItem, 'steps' | 'structuredSteps'>): StructuredStepItem[] {
    if (Array.isArray(item.structuredSteps) && item.structuredSteps.length > 0) {
      return item.structuredSteps.map((s, i) => ({ seq: i + 1, action: s.action ?? '', expected: s.expected ?? '' }))
    }
    if (Array.isArray(item.steps) && item.steps.length > 0) {
      return item.steps.map((line, i) => ({ seq: i + 1, action: line, expected: '' }))
    }
    return [{ seq: 1, action: '', expected: '' }]
  }

  /** 将结构化步骤序列化为后端需要的 structuredSteps + 兼容纯文本 steps 数组。 */
  function packSteps(rows: StructuredStepItem[]): { steps: string[]; structuredSteps: StructuredStepItem[] } {
    const cleaned = rows
      .map((row) => ({ action: row.action.trim(), expected: row.expected.trim() }))
      .filter((row) => row.action.length > 0 || row.expected.length > 0)
      .map((row, idx) => ({ seq: idx + 1, action: row.action, expected: row.expected }))
    const steps = cleaned.map((row) => (row.expected ? `${row.action} → 预期：${row.expected}` : row.action)).filter(Boolean)
    return { steps, structuredSteps: cleaned }
  }

  /** 功能测试用例：结构化编辑、AI 预评审、L2 批量通过、带原因打回与跨页上下文筛选。 */
  function FunctionalCasesPage(): JSX.Element {
    const list = useLoad<{ items: CaseItem[] }>(() => call('/tp/api/cases?limit=1000'), [])
    const modulesQuery = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = usePageMemory('cases:query', '')
    const [moduleFilter, setModuleFilter] = usePageMemory('cases:module', '')
    const [testPointFilter, setTestPointFilter] = usePageMemory('cases:tp', '')
    const [priorityFilter, setPriorityFilter] = usePageMemory('cases:priority', '')
    const [statusFilter, setStatusFilter] = usePageMemory('cases:status', '')
    const [reviewFilter, setReviewFilter] = usePageMemory('cases:review', '')
    const [automationFilter, setAutomationFilter] = usePageMemory('cases:automation', '')
    const [pendingOnly, setPendingOnly] = usePageMemory('cases:pending', false)
    const appiumStatusQuery = useLoad<{ status?: { installed?: boolean; serverRunning?: boolean } }>(
      () => call('/tp/api/app/appium/status').catch(() => ({ status: { installed: false, serverRunning: false } })),
      [],
    )
    const appExecCapable = Boolean(appiumStatusQuery.data?.status?.installed || appiumStatusQuery.data?.status?.serverRunning)
    const [contextChip, setContextChip] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    useEffect(() => {
      if (notice) showToast.success(notice)
    }, [notice])
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    // 新建抽屉（结构化字段）
    const [formOpen, setFormOpen] = useState(false)
    const [title, setTitle] = useState('')
    const [caseKind, setCaseKind] = useState<'manual' | 'api' | 'web' | 'app'>('manual')
    const [moduleId, setModuleId] = useState('')
    const [priority, setPriority] = useState('P2')
    const [testPointId, setTestPointId] = useState('')
    const [preconditions, setPreconditions] = useState('')
    const [testData, setTestData] = useState('')
    const [tags, setTags] = useState<string[]>([])
    const [newSteps, setNewSteps] = useState<StructuredStepItem[]>([{ seq: 1, action: '', expected: '' }])
    const [newSharedStepIds, setNewSharedStepIds] = useState<string[]>([])

    // 表格批量导入（CSV / Markdown）
    const [importDrawerOpen, setImportDrawerOpen] = useState(false)
    const [importText, setImportText] = useState('')
    const [importFormat, setImportFormat] = useState<'auto' | 'csv' | 'markdown'>('auto')
    const [importModuleId, setImportModuleId] = useState('')
    const [importSkipDup, setImportSkipDup] = useState(true)
    const [importBusy, setImportBusy] = useState(false)
    const [importError, setImportError] = useState<string | null>(null)
    const [importPreview, setImportPreview] = useState<{
      format: string
      totalParsed: number
      importableCount: number
      duplicateCount: number
      warnings: string[]
      preview: Array<{ rowIndex: number; title: string; priority: string; kind: string; steps: string[] }>
    } | null>(null)

    // 详情与编辑抽屉
    const [detailId, setDetailId] = useState<string | null>(null)
    const [editId, setEditId] = useState<string | null>(null)
    const [editVersion, setEditVersion] = useState<number | undefined>(undefined)
    const [editWasPassed, setEditWasPassed] = useState(false)
    const [editTitle, setEditTitle] = useState('')
    const [editKind, setEditKind] = useState<'manual' | 'api' | 'web' | 'app'>('manual')
    const [editPriority, setEditPriority] = useState('P2')
    const [editModuleId, setEditModuleId] = useState('')
    const [editTestPointId, setEditTestPointId] = useState('')
    const [editPreconditions, setEditPreconditions] = useState('')
    const [editTestData, setEditTestData] = useState('')
    const [editTags, setEditTags] = useState<string[]>([])
    const [editSteps, setEditSteps] = useState<StructuredStepItem[]>([{ seq: 1, action: '', expected: '' }])
    const [editSharedStepIds, setEditSharedStepIds] = useState<string[]>([])
    const [editError, setEditError] = useState<string | null>(null)
    const [editBusy, setEditBusy] = useState(false)

    // 打回原因弹窗
    const [rejectTarget, setRejectTarget] = useState<CaseItem | null>(null)
    const [rejectReason, setRejectReason] = useState('')

    // 批量选择与自动化批次
    const [picked, setPicked] = useState<Record<string, boolean>>({})
    const [batchModuleId, setBatchModuleId] = useState('')
    const [batchModalOpen, setBatchModalOpen] = useState(false)
    const [batchMode, setBatchMode] = useState<'picked' | 'doc'>('picked')
    const [batchDocId, setBatchDocId] = useState('')
    const [batchExcluded, setBatchExcluded] = useState<Record<string, boolean>>({})
    const [batchDrawerOpen, setBatchDrawerOpen] = useState(false)
    const [sharedDrawerOpen, setSharedDrawerOpen] = useState(false)
    const sharedStepsQuery = useLoad<{ items: Array<{ id: string; name: string; description: string; steps: string[]; updatedAt: string }> }>(
      () => call('/tp/api/shared-steps').catch(() => ({ items: [] })),
      [],
    )
    const sharedStepsList = sharedStepsQuery.data?.items ?? []
    const [sharedName, setSharedName] = useState('')
    const [sharedDesc, setSharedDesc] = useState('')
    const [sharedLines, setSharedLines] = useState('')
    const [sharedEditingId, setSharedEditingId] = useState<string | null>(null)
    const [sharedBusy, setSharedBusy] = useState(false)
    const [sharedError, setSharedError] = useState<string | null>(null)
    const saveSharedStep = async (): Promise<void> => {
      const stepsArr = sharedLines.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      if (!sharedName.trim() || stepsArr.length === 0) {
        setSharedError('请填写共享步骤名称并至少输入一条步骤')
        return
      }
      setSharedBusy(true)
      setSharedError(null)
      try {
        if (sharedEditingId) {
          await call(`/tp/api/shared-steps/${encodeURIComponent(sharedEditingId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: sharedName.trim(), description: sharedDesc.trim(), steps: stepsArr }),
          })
        } else {
          await call('/tp/api/shared-steps', {
            method: 'POST',
            body: JSON.stringify({ name: sharedName.trim(), description: sharedDesc.trim(), steps: stepsArr }),
          })
        }
        setSharedName('')
        setSharedDesc('')
        setSharedLines('')
        setSharedEditingId(null)
        sharedStepsQuery.reload()
      } catch (err) {
        setSharedError(toErrorMessage(err))
      } finally {
        setSharedBusy(false)
      }
    }
    const deleteSharedStep = async (id: string): Promise<void> => {
      setSharedBusy(true)
      setSharedError(null)
      try {
        await call(`/tp/api/shared-steps/${encodeURIComponent(id)}`, { method: 'DELETE' })
        sharedStepsQuery.reload()
      } catch (err) {
        setSharedError(toErrorMessage(err))
      } finally {
        setSharedBusy(false)
      }
    }
    const [batchRetryPicked, setBatchRetryPicked] = useState<Record<string, boolean>>({})
    const [batchBusy, setBatchBusy] = useState(false)
    const [openRunId, setOpenRunId] = useState<string | null>(null)

    const testpointsQuery = useLoad<{ items: Array<{ id: string; title: string; moduleId?: string | null; docId?: string | null }> }>(() => call('/tp/api/testpoints?limit=1000'), [])
    const docsQuery = useLoad<{ items: Array<{ id: string; title: string }> }>(() => call('/tp/api/docs'), [])
    const batchesQuery = useLoad<{
      items: Array<{
        id: string
        name: string
        docId?: string | null
        status: 'active' | 'finished'
        createdAt: string
        counts: { total: number; generated: number; pending: number; unlinked: number }
        entries: Array<{ caseId: string; title: string; webScriptId: string | null; state: 'generated' | 'pending' | 'unlinked' }>
      }>
    }>(() => call('/tp/api/automation-batches'), [])
    const webScriptsQuery = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/webscripts?limit=200'), [])
    const appScriptsQuery = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/appscripts'), [])
    const detailRuns = useLoad<{ items: Array<{ id: string; kind: string; status: string; startedAt: string }> }>(
      () => (detailId ? call(`/tp/api/runs?caseId=${encodeURIComponent(detailId)}&limit=50`) : Promise.resolve({ items: [] })),
      [detailId],
    )

    usePageAction<FunctionalFilterPayload>(FUNCTIONAL_ACTIONS.filterCases, (payload) => {
      if (!payload) return
      setQuery('')
      setModuleFilter(payload.moduleId ?? '')
      setTestPointFilter(payload.testPointId ?? '')
      setStatusFilter(payload.status ?? '')
      setPendingOnly(Boolean(payload.pendingOnly))
      setContextChip(payload.label ?? (payload.testPointId ? `测试点 ${payload.testPointId}` : payload.moduleId ? `模块 ${payload.moduleId}` : null))
      if (payload.openId) setDetailId(payload.openId)
    })
    usePageAction('functional:create-case', () => {
      setDetailId(null)
      setEditId(null)
      setFormOpen(true)
    })

    const tpList = testpointsQuery.data?.items ?? []
    const modules = modulesQuery.data?.items ?? []
    const items = list.data?.items ?? []
    const moduleMap = new Map(modules.map((m) => [m.id, m.name]))
    const tpMap = new Map(tpList.map((tp) => [tp.id, tp]))

    useEffect(() => {
      const valid = new Set(items.map((item) => item.id))
      setPicked((prev) => {
        const next: Record<string, boolean> = {}
        for (const [k, v] of Object.entries(prev)) if (v && valid.has(k)) next[k] = true
        return next
      })
    }, [items.length])

    const moduleName = (id: string | null): string => {
      if (!id) return '未归类'
      return moduleMap.get(id) ?? id
    }
    const testPointLabel = (id: string | null | undefined): string => {
      if (!id) return '未关联'
      const found = tpMap.get(id)
      return found ? `${found.title}（${found.id}）` : id
    }

    const keyword = query.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (moduleFilter === '__none__' && item.moduleId) return false
      if (moduleFilter && moduleFilter !== '__none__' && item.moduleId !== moduleFilter) return false
      if (testPointFilter && item.testPointId !== testPointFilter) return false
      if (priorityFilter && item.priority !== priorityFilter) return false
      if (statusFilter && item.status !== statusFilter) return false
      if (reviewFilter && item.review !== reviewFilter) return false
      if (automationFilter === 'web' && !(item.webScriptId || (item.linkedWebScripts?.length ?? 0) > 0 || item.kind === 'web')) return false
      if (automationFilter === 'app' && !(item.appScriptId || (item.linkedAppScripts?.length ?? 0) > 0 || item.kind === 'app')) return false
      if (automationFilter === 'unlinked' && Boolean(item.webScriptId || item.appScriptId || (item.linkedWebScripts?.length ?? 0) > 0 || (item.linkedAppScripts?.length ?? 0) > 0)) return false
      if (pendingOnly && !item.pendingUpdate) return false
      if (keyword) {
        const modName = item.moduleId ? moduleMap.get(item.moduleId) ?? '' : ''
        const tpTitle = item.testPointId ? tpMap.get(item.testPointId)?.title ?? '' : ''
        const stepText = (item.structuredSteps ?? []).map((s) => `${s.action} ${s.expected}`).join(' ')
        const hay = [
          item.id,
          item.title,
          item.preconditions ?? '',
          item.testData ?? '',
          (item.tags ?? []).join(' '),
          item.steps.join(' '),
          stepText,
          item.moduleId ?? '',
          modName,
          item.testPointId ?? '',
          tpTitle,
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(keyword)) return false
      }
      return true
    })
    const pagedCases = usePaged(filtered)
    const activeFilterCount = [query.trim(), moduleFilter, testPointFilter, priorityFilter, statusFilter, reviewFilter, automationFilter, pendingOnly ? 'p' : ''].filter(Boolean).length

    const selectedIds = Object.keys(picked).filter((id) => picked[id])
    const pageIds = pagedCases.items.map((c) => c.id)
    const allPageSelected = pageIds.length > 0 && pageIds.every((id) => picked[id] === true)
    const toggleAllOnPage = (checked: boolean): void => {
      setPicked((prev) => {
        const next = { ...prev }
        for (const id of pageIds) {
          if (checked) next[id] = true
          else delete next[id]
        }
        return next
      })
    }

    const ownerCount = new Set(items.map((item) => item.moduleId).filter((id): id is string => Boolean(id))).size
    const readyCount = items.filter((item) => item.status === 'confirmed').length
    const passedCount = items.filter((item) => item.review === 'passed').length
    const pendingCount = items.filter((item) => item.status === 'draft').length

    const patch = async (id: string, body: Record<string, unknown>, okMsg?: string): Promise<void> => {
      setBusy(true)
      setError(null)
      const current = items.find((item) => item.id === id)
      try {
        await call(`/tp/api/cases/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...body,
            ...(typeof current?.version === 'number' ? { expectedVersion: current.version } : {}),
          }),
        })
        if (okMsg) setNotice(okMsg)
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }

    const submitPreReview = async (item: CaseItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const res = await call(`/tp/api/cases/${encodeURIComponent(item.id)}/submit-review`, { method: 'POST', body: '{}' })
        setNotice(`${item.id} AI 预评审完成：${res?.aiPreReview?.summary ?? '已更新'}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const withdrawReview = async (item: CaseItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/cases/${encodeURIComponent(item.id)}/withdraw`, { method: 'POST', body: '{}' })
        setNotice(`已撤回 ${item.id} 至草稿待编辑状态`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const startCaseRevisionAi = async (item: CaseItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        // 先退回草稿/待评审，确保 AI 能通过版本校验原地修订，且修订后必须重新走评审。
        const res = (await call(`/tp/api/cases/${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ review: 'pending', reviewStage: 'draft', status: 'draft', expectedVersion: item.version }),
        })) as { item?: CaseItem }
        if (!res?.item) throw new Error('退回待修订状态失败：未返回用例')
        list.reload()
        await startTestModeAiTask(buildCaseRevisionAiTask(res.item))
        setNotice(`${item.id} 已退回草稿并预填 AI 修订任务`)
      } catch (err) {
        setError(toErrorMessage(err))
        list.reload()
      } finally {
        setBusy(false)
      }
    }

    const confirmNoUpdateCase = async (item: CaseItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const cred = (await call('/tp/api/credentials/issue', {
          method: 'POST',
          body: JSON.stringify({ kind: 'l2_onetime', action: 'case_confirm_no_update', targetId: item.id }),
        })) as { credential?: { id: string } }
        await call(`/tp/api/cases/${encodeURIComponent(item.id)}/confirm-no-update`, {
          method: 'POST',
          body: JSON.stringify({ credentialId: cred.credential?.id }),
        })
        setNotice(`已确认 ${item.id} 无需修订`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const submitReject = async (): Promise<void> => {
      if (!rejectTarget) return
      const reason = rejectReason.trim()
      if (!reason) {
        setError('请填写打回修订原因')
        return
      }
      await patch(
        rejectTarget.id,
        { review: 'rejected', reviewStage: 'rejected', rejectReason: reason },
        `已打回 ${rejectTarget.id} 修订`,
      )
      setRejectTarget(null)
      setRejectReason('')
    }

    const runBulkStatusOrModule = async (payload: { status?: 'confirmed' | 'deprecated'; moduleId?: string | null }, okMsg: string): Promise<void> => {
      if (selectedIds.length === 0) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/cases/bulk', { method: 'PATCH', body: JSON.stringify({ ids: selectedIds, ...payload }) })
        setPicked({})
        setBatchModuleId('')
        setNotice(okMsg)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const runBulkApprove = async (): Promise<void> => {
      if (selectedIds.length === 0) return
      const ok = await confirmDialog(`确认对选中的 ${selectedIds.length} 条功能用例执行 L2 批量评审通过？通过后将自动确认生效并记录审批快照。`, {
        title: 'L2 批量评审通过',
        confirmLabel: '确认批量通过',
      })
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        const res = await call('/tp/api/cases/bulk-approve', { method: 'POST', body: JSON.stringify({ ids: selectedIds }) })
        setPicked({})
        setNotice(`已完成 L2 批量通过：${res?.approvedCount ?? selectedIds.length} 条用例已生效`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const runBulkDelete = async (): Promise<void> => {
      if (selectedIds.length === 0) return
      const ok = await confirmDialog(`确认删除选中的 ${selectedIds.length} 条测试用例？删除后不可恢复。`, {
        title: '批量删除测试用例',
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        for (const id of selectedIds) {
          await call(`/tp/api/cases/${encodeURIComponent(id)}`, { method: 'DELETE' })
        }
        if (detailId && selectedIds.includes(detailId)) setDetailId(null)
        setPicked({})
        setNotice(`已批量删除 ${selectedIds.length} 条测试用例`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const openAiGenerateCases = async (): Promise<void> => {
      const targetMod = moduleFilter && moduleFilter !== '__none__' ? modules.find((m) => m.id === moduleFilter) : null
      try {
        await startTestModeAiTask({
          title: targetMod ? `为功能模块「${targetMod.name}」生成结构化功能测试用例草稿` : '依据已确认业务规则与测试点生成结构化功能测试用例草稿',
          skill: 'requirement-design',
          context: [
            targetMod ? `目标模块：${targetMod.id} · ${targetMod.name}` : `当前工作区功能模块：${modules.length} 个`,
            `当前已有用例：${items.length} 条（已确认 ${readyCount} / 评审通过 ${passedCount}）`,
          ].join('\n'),
          instruction: [
            '1. 先执行 `tp query case-specs --status confirmed`、`tp query testpoints` 与 `tp query cases` 对齐当前生效规范并查重。',
            '2. 为尚未覆盖测试点生成结构化功能测试用例草稿（填写 preconditions、testData、tags 与双列 structuredSteps，全部保持 draft）。',
            '3. 汇报新增用例编号与覆盖缺口。',
          ].join('\n'),
        })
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
        const packed = packSteps(newSteps)
        await call('/tp/api/cases', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            kind: caseKind,
            moduleId: moduleId || null,
            priority,
            testPointId: testPointId || null,
            preconditions: preconditions.trim() || undefined,
            testData: testData.trim() || undefined,
            tags: tags.length > 0 ? tags : undefined,
            steps: packed.steps,
            structuredSteps: packed.structuredSteps.length > 0 ? packed.structuredSteps : undefined,
            sharedStepIds: newSharedStepIds.length > 0 ? newSharedStepIds : undefined,
          }),
        })
        setFormOpen(false)
        setTitle('')
        setCaseKind('manual')
        setPreconditions('')
        setTestData('')
        setTags([])
        setNewSteps([{ seq: 1, action: '', expected: '' }])
        setNewSharedStepIds([])
        setTestPointId('')
        setNotice('已新建结构化测试用例草稿')
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const detail = detailId ? items.find((item) => item.id === detailId) ?? null : null
    const scriptById = new Map((webScriptsQuery.data?.items ?? []).map((s) => [s.id, s]))
    const appScriptById = new Map((appScriptsQuery.data?.items ?? []).map((s) => [s.id, s]))
    const detailWebScript = detail?.webScriptId ? scriptById.get(detail.webScriptId) : undefined
    const detailAppScript = detail?.appScriptId ? appScriptById.get(detail.appScriptId) : undefined
    const tpDocMap = new Map(tpList.map((tp) => [tp.id, tp.docId ?? null]))
    const docMatchedCases = batchDocId
      ? items.filter((c) => c.status === 'confirmed' && c.testPointId && tpDocMap.get(c.testPointId) === batchDocId)
      : []
    const batchTargetCases =
      batchMode === 'picked'
        ? items.filter((c) => picked[c.id] === true && c.status === 'confirmed')
        : docMatchedCases.filter((c) => !batchExcluded[c.id])
    const activeBatchCount = (batchesQuery.data?.items ?? []).filter((b) => b.status === 'active').length

    const generateWebForCase = async (item: CaseItem): Promise<void> => {
      if (item.status !== 'confirmed') return
      const rebind = Boolean(item.webScriptId)
      if (rebind) {
        const ok = await confirmDialog(
          `用例 ${item.id} 已关联脚本 ${item.webScriptId}。重新生成将创建新脚本并改绑，旧脚本与历史运行记录保留。继续吗？`,
          { title: '重新生成 Web 自动化脚本', confirmLabel: '继续生成' },
        )
        if (!ok) return
      }
      await startTestModeAiTask(buildWebScriptFromCaseAiTask({ ...item, rebind }))
    }

    const generateAppForCase = async (item: CaseItem): Promise<void> => {
      if (item.status !== 'confirmed') return
      const rebind = Boolean(item.appScriptId)
      if (rebind) {
        const ok = await confirmDialog(
          `用例 ${item.id} 已关联 APP 脚本 ${item.appScriptId}。重新生成将创建新脚本并改绑，旧脚本与历史运行记录保留。继续吗？`,
          { title: '重新生成 APP 自动化脚本', confirmLabel: '继续生成' },
        )
        if (!ok) return
      }
      await startTestModeAiTask(buildAppScriptFromCaseAiTask({ ...item, rebind }))
    }

    const startBatchGenerate = async (targetCases: CaseItem[], batchName: string, docId: string | null): Promise<void> => {
      if (targetCases.length === 0 || batchBusy) return
      setBatchBusy(true)
      setError(null)
      try {
        const res = await call('/tp/api/automation-batches', {
          method: 'POST',
          body: JSON.stringify({ name: batchName, docId, caseIds: targetCases.map((c) => c.id) }),
        })
        setBatchModalOpen(false)
        setPicked({})
        batchesQuery.reload()
        await startTestModeAiTask(buildBatchWebScriptsAiTask(res.item, targetCases))
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBatchBusy(false)
      }
    }

    const finishBatch = async (id: string): Promise<void> => {
      await call(`/tp/api/automation-batches/${encodeURIComponent(id)}/finish`, { method: 'POST' })
      batchesQuery.reload()
    }

    const cloneCase = (item: CaseItem): void => {
      setDetailId(null)
      setEditId(null)
      setTitle(`${item.title}（副本）`.slice(0, 200))
      setCaseKind((item.kind as 'manual' | 'api' | 'web' | 'app') ?? 'manual')
      setModuleId(item.moduleId ?? '')
      setPriority(item.priority || 'P2')
      setTestPointId(item.testPointId ?? '')
      setPreconditions(item.preconditions ?? '')
      setTestData(item.testData ?? '')
      setTags(Array.isArray(item.tags) ? [...item.tags] : [])
      setNewSteps(toEditableSteps(item))
      setError(null)
      setFormOpen(true)
    }

    const passAndNext = async (item: CaseItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/cases/${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ review: 'passed', status: 'confirmed' }),
        })
        const curIdx = filtered.findIndex((c) => c.id === item.id)
        const after = curIdx >= 0 ? filtered.slice(curIdx + 1) : filtered
        const nextPending =
          after.find((c) => c.id !== item.id && c.review !== 'passed') ??
          filtered.find((c) => c.id !== item.id && c.review !== 'passed') ??
          (curIdx >= 0 && curIdx + 1 < filtered.length ? filtered[curIdx + 1] : null)
        if (nextPending) {
          setDetailId(nextPending.id)
          setNotice(`${item.id} 已评审通过，已切换至 ${nextPending.id}`)
        } else {
          setNotice(`${item.id} 已评审通过，当前筛选列表已全部评审完毕`)
        }
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const openEdit = (item: CaseItem): void => {
      setDetailId(null)
      setEditId(item.id)
      setEditVersion(typeof item.version === 'number' ? item.version : undefined)
      setEditWasPassed(item.review === 'passed')
      setEditTitle(item.title)
      setEditKind((item.kind as 'manual' | 'api' | 'web' | 'app') ?? 'manual')
      setEditPriority(item.priority)
      setEditModuleId(item.moduleId ?? '')
      setEditTestPointId(item.testPointId ?? '')
      setEditPreconditions(item.preconditions ?? '')
      setEditTestData(item.testData ?? '')
      setEditTags(Array.isArray(item.tags) ? [...item.tags] : [])
      setEditSteps(toEditableSteps(item))
      setEditSharedStepIds(Array.isArray(item.sharedStepIds) ? [...item.sharedStepIds] : [])
      setEditError(null)
    }

    const previewTableImport = async (): Promise<void> => {
      if (!importText.trim()) {
        setImportError('请先粘贴或选择 CSV / Markdown 表格内容')
        return
      }
      setImportBusy(true)
      setImportError(null)
      try {
        const res = await call('/tp/api/cases/import-table', {
          method: 'POST',
          body: JSON.stringify({
            text: importText,
            format: importFormat,
            moduleId: importModuleId || null,
            dryRun: true,
            skipDuplicateTitle: importSkipDup,
          }),
        })
        setImportPreview(res)
      } catch (err) {
        setImportError(toErrorMessage(err))
      } finally {
        setImportBusy(false)
      }
    }

    const executeTableImport = async (): Promise<void> => {
      if (!importText.trim()) {
        setImportError('请先粘贴或选择 CSV / Markdown 表格内容')
        return
      }
      setImportBusy(true)
      setImportError(null)
      try {
        const res = await call('/tp/api/cases/import-table', {
          method: 'POST',
          body: JSON.stringify({
            text: importText,
            format: importFormat,
            moduleId: importModuleId || null,
            dryRun: false,
            skipDuplicateTitle: importSkipDup,
          }),
        })
        setImportDrawerOpen(false)
        setImportText('')
        setImportPreview(null)
        setNotice(`已从表格导入 ${res.importedCount ?? 0} 条用例草稿${res.duplicateCount ? `（跳过重复 ${res.duplicateCount} 条）` : ''}`)
        list.reload()
      } catch (err) {
        setImportError(toErrorMessage(err))
      } finally {
        setImportBusy(false)
      }
    }

    const toggleSharedStepPick = (listIds: string[], setIds: (next: string[]) => void, id: string): void => {
      setIds(listIds.includes(id) ? listIds.filter((x) => x !== id) : [...listIds, id])
    }

    const renderSharedStepPicker = (selected: string[], onChange: (next: string[]) => void): React.ReactNode => {
      if (sharedStepsList.length === 0) return null
      return h(
        Field,
        { label: `前置共享步骤（已选 ${selected.length} 项，详情与导出时自动展开）` },
        h(
          'div',
          { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
          sharedStepsList.map((ss) =>
            h(
              'label',
              { key: ss.id, className: 'tp-row', style: { gap: 4, alignItems: 'center', fontSize: 'var(--tp-fs-sm)', cursor: 'pointer' } },
              h('input', {
                type: 'checkbox',
                checked: selected.includes(ss.id),
                onChange: () => toggleSharedStepPick(selected, onChange, ss.id),
              }),
              h('span', null, `${ss.name}（${ss.steps.length} 步）`),
            ),
          ),
        ),
      )
    }

    const saveEdit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!editTitle.trim()) {
        setEditError('请填写标题')
        return
      }
      const id = editId
      if (!id) return
      setEditBusy(true)
      setEditError(null)
      try {
        const packed = packSteps(editSteps)
        await call(`/tp/api/cases/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: editTitle.trim(),
            kind: editKind,
            priority: editPriority,
            preconditions: editPreconditions.trim(),
            testData: editTestData.trim(),
            tags: editTags,
            steps: packed.steps,
            structuredSteps: packed.structuredSteps,
            sharedStepIds: editSharedStepIds,
            moduleId: editModuleId === '' ? null : editModuleId,
            testPointId: editTestPointId === '' ? null : editTestPointId,
            ...(editVersion !== undefined ? { expectedVersion: editVersion } : {}),
          }),
        })
        setEditId(null)
        setEditVersion(undefined)
        setNotice(editWasPassed ? `已保存 ${id} 修改（原已通过用例已重置为草稿待复审）` : `已保存 ${id} 修改`)
        list.reload()
        testpointsQuery.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setEditError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setEditBusy(false)
      }
    }

    const removeCase = async (item: CaseItem): Promise<void> => {
      const confirmed = await confirmDialog(`确认删除用例「${item.title}」吗？删除后不可恢复。`, {
        title: '删除测试用例',
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!confirmed) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/cases/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        if (detailId === item.id) setDetailId(null)
        if (editId === item.id) setEditId(null)
        setNotice(`已删除用例 ${item.id}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const filterTestpointsForModule = (selectedModId: string, currentTpId: string) => {
      if (!selectedModId) return tpList
      return tpList.filter((tp) => tp.moduleId === selectedModId || tp.id === currentTpId)
    }

    const renderStructuredStepsEditor = (
      rows: StructuredStepItem[],
      setRows: React.Dispatch<React.SetStateAction<StructuredStepItem[]>>,
    ): JSX.Element => {
      const moveRow = (idx: number, delta: -1 | 1): void => {
        const target = idx + delta
        if (target < 0 || target >= rows.length) return
        setRows((prev) => {
          const copy = [...prev]
          const tmp = copy[idx]
          copy[idx] = copy[target]
          copy[target] = tmp
          return copy.map((r, i) => ({ ...r, seq: i + 1 }))
        })
      }
      const insertRowAfter = (idx: number): void => {
        setRows((prev) => {
          const copy = [...prev]
          copy.splice(idx + 1, 0, { seq: idx + 2, action: '', expected: '' })
          return copy.map((r, i) => ({ ...r, seq: i + 1 }))
        })
      }
      return h(
        'div',
        { className: 'tp-steps-editor' },
        rows.map((row, idx) =>
          h(
            'div',
            { key: idx, className: 'tp-step-edit-row' },
            h('span', { className: 'tp-step-edit-seq tp-mono' }, `#${idx + 1}`),
            h('textarea', {
              className: 'tp-input',
              rows: 2,
              value: row.action,
              placeholder: '操作步骤（输入 / 点击 / 调用）',
              'aria-label': `步骤 ${idx + 1} 操作`,
              onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
                setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, action: e.target.value } : r))),
            }),
            h('textarea', {
              className: 'tp-input',
              rows: 2,
              value: row.expected,
              placeholder: '预期结果（断言 / 页面反馈）',
              'aria-label': `步骤 ${idx + 1} 预期结果`,
              onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
                setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, expected: e.target.value } : r))),
            }),
            h(
              'div',
              { className: 'tp-step-edit-ops' },
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: idx === 0, title: '上移', onClick: () => moveRow(idx, -1) }, '↑'),
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: idx === rows.length - 1, title: '下移', onClick: () => moveRow(idx, 1) }, '↓'),
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', title: '在下方插入步骤', 'aria-label': `在步骤 ${idx + 1} 后插入`, onClick: () => insertRowAfter(idx) }, '+'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  title: '删除步骤',
                  onClick: () =>
                    setRows((prev) => {
                      const next = prev.filter((_, i) => i !== idx)
                      return next.length > 0 ? next.map((r, i) => ({ ...r, seq: i + 1 })) : [{ seq: 1, action: '', expected: '' }]
                    }),
                },
                '×',
              ),
            ),
          ),
        ),
        h(
          'div',
          null,
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              onClick: () => setRows((prev) => [...prev, { seq: prev.length + 1, action: '', expected: '' }]),
            },
            '+ 添加步骤',
          ),
        ),
      )
    }

    const createTpOptions = filterTestpointsForModule(moduleId, testPointId)
    const editTpOptions = filterTestpointsForModule(editModuleId, editTestPointId)

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? modulesQuery.error ?? error }),
      notice
        ? h(
            'div',
            { className: 'tp-callout tp-callout-success', role: 'status' },
            h('span', null, notice),
            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setNotice(null) }, '知道了'),
          )
        : null,
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '用例总数', value: items.length }),
        h(StatCard, { label: '所属模块数', value: ownerCount }),
        h(StatCard, { label: '已确认 / 评审通过', value: `${readyCount} / ${passedCount}` }),
        h(StatCard, { label: '待完善草稿', value: pendingCount }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'h3',
            null,
            `用例（${filtered.length}${filtered.length !== items.length ? ` / ${items.length}` : ''}）`,
            h(InfoTip, { text: '流转：草稿 → 提交 AI 预评审 → 已确认/评审通过（或打回修订）；仅已确认用例可生成或关联自动化脚本。' }),
          ),
          h(
            'div',
            { className: 'tp-toolbar' },
            h('button', { type: 'button', className: 'tp-btn', onClick: () => { setImportError(null); setImportPreview(null); setImportDrawerOpen(true) } }, '表格导入'),
            h('button', { type: 'button', className: 'tp-btn', onClick: () => setSharedDrawerOpen(true) }, sharedStepsList.length > 0 ? `共享步骤库（${sharedStepsList.length}）` : '共享步骤库'),
            h('button', { type: 'button', className: 'tp-btn', onClick: () => { void openAiGenerateCases() } }, 'AI 生成用例'),
            h('button', { type: 'button', className: 'tp-btn', onClick: () => setBatchDrawerOpen(true) }, activeBatchCount > 0 ? `生成 Web 自动化批次（${activeBatchCount}）` : '生成 Web 自动化批次'),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary',
                onClick: () => {
                  setModuleId(moduleFilter && moduleFilter !== '__none__' ? moduleFilter : '')
                  setTestPointId(testPointFilter || '')
                  setError(null)
                  setFormOpen(true)
                },
              },
              '新建用例',
            ),
          ),
        ),
        h(
          FilterBar,
          {
            activeCount: activeFilterCount,
            onReset: () => {
              setQuery('')
              setModuleFilter('')
              setTestPointFilter('')
              setPriorityFilter('')
              setStatusFilter('')
              setReviewFilter('')
              setAutomationFilter('')
              setPendingOnly(false)
              setContextChip(null)
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索编号、标题、标签、步骤或模块',
            'aria-label': '搜索测试用例',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: moduleFilter,
              'aria-label': '按功能模块筛选',
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                setContextChip(null)
                setModuleFilter(event.target.value)
              },
            },
            h('option', { value: '' }, '全部功能模块'),
            h('option', { value: '__none__' }, '未归类'),
            ...modules.map((module) => h('option', { key: module.id, value: module.id }, `${module.name}（${module.id}）`)),
          ),
          h(
            Select,
            { className: 'tp-select', value: priorityFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setPriorityFilter(event.target.value), 'aria-label': '按优先级筛选' },
            h('option', { value: '' }, '全部优先级'),
            ...PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value)),
          ),
          h(
            Select,
            { className: 'tp-select', value: statusFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value), 'aria-label': '按状态筛选' },
            h('option', { value: '' }, '全部状态'),
            ...['draft', 'confirmed', 'deprecated'].map((value) => h('option', { key: value, value }, STATUS_LABEL[value] ?? value)),
          ),
          h(
            Select,
            { className: 'tp-select', value: reviewFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setReviewFilter(event.target.value), 'aria-label': '按评审结论筛选' },
            h('option', { value: '' }, '全部评审结论'),
            ...['pending', 'passed', 'rejected'].map((value) => h('option', { key: value, value }, REVIEW_LABEL[value] ?? value)),
          ),
          h(
            Select,
            {
              className: 'tp-select',
              id: 'tp-case-automation-filter',
              value: automationFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setAutomationFilter(event.target.value),
              'aria-label': '按自动化关联筛选',
            },
            h('option', { value: '' }, '全部'),
            h('option', { value: 'web' }, '测试用例(web)'),
            h('option', { value: 'app' }, '测试用例(app)'),
            h('option', { value: 'unlinked' }, '未关联'),
          ),
          h(
            'label',
            { className: 'tp-check-inline' },
            h('input', { type: 'checkbox', checked: pendingOnly, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setPendingOnly(e.target.checked) }),
            h('span', null, '只看待更新'),
          ),
          contextChip
            ? h(
                'span',
                { className: 'tp-filter-chip' },
                contextChip,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-filter-chip-close',
                    'aria-label': '清除上下文筛选',
                    onClick: () => {
                      setContextChip(null)
                      setModuleFilter('')
                      setTestPointFilter('')
                      setPendingOnly(false)
                    },
                  },
                  '×',
                ),
              )
            : null,
        ),
        h(
          BatchBar,
          { selectedCount: selectedIds.length, onClear: () => setPicked({}) },
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void runBulkApprove() }, 'L2 批量通过'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void runBulkStatusOrModule({ status: 'confirmed' }, `已批量确认 ${selectedIds.length} 条用例`) }, '批量确认'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => { setBatchMode('picked'); setBatchModalOpen(true) } }, '批量生成 Web'),
          h(
            Select,
            {
              className: 'tp-select',
              value: batchModuleId,
              'aria-label': '批量归属模块',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                const next = e.target.value
                setBatchModuleId(next)
                if (next) void runBulkStatusOrModule({ moduleId: next === '__none__' ? null : next }, `已批量调整 ${selectedIds.length} 条用例的所属模块`)
              },
            },
            h('option', { value: '' }, '批量归属模块…'),
            h('option', { value: '__none__' }, '清除模块归属'),
            ...modules.map((m) => h('option', { key: m.id, value: m.id }, m.name)),
          ),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void runBulkStatusOrModule({ status: 'deprecated' }, `已批量废弃 ${selectedIds.length} 条用例`) }, '批量废弃'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: busy, onClick: () => void runBulkDelete() }, '批量删除'),
        ),
        items.length === 0
          ? h(Empty, { text: '暂无测试用例', hint: '新建结构化用例，或点击「AI 生成用例」基于测试点生成草稿。', action: h(Button, { onClick: () => setFormOpen(true) }, '新建用例') })
          : filtered.length === 0
            ? h(Empty, { text: '暂无匹配的测试用例', hint: '请调整搜索词或筛选条件。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table tp-table-fixed tp-table-cols-fixed tp-functional-cases',
                  tableId: 'functional-cases',
                  columns: [
                    {
                      label: '选',
                      header: h('input', {
                        type: 'checkbox',
                        checked: allPageSelected,
                        'aria-label': '全选当前页用例',
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleAllOnPage(e.target.checked),
                      }),
                      width: '4%',
                      compact: true,
                      align: 'center',
                    },
                    { label: '用例编号', width: '8%', compact: true },
                    { label: '用例标题', width: '27%' },
                    { label: '功能模块', width: '9%' },
                    { label: '优先级', width: '6%', compact: true, align: 'center' },
                    { label: '状态', width: '8%', compact: true, align: 'center' },
                    { label: '评审结论', width: '9%', optional: true, compact: true, align: 'center' },
                    { label: '自动化', width: '8%', optional: true, compact: true, align: 'center' },
                    { label: '步骤', width: '6%', optional: true, compact: true, align: 'right' },
                    { label: '操作', width: '15%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedCases.items.map((item: CaseItem) => {
                    const stepCount = item.structuredSteps?.length || item.steps.length
                    const tpInfo = item.testPointId ? tpMap.get(item.testPointId) : null
                    return h(
                      'tr',
                      { key: item.id },
                      h(
                        'td',
                        { style: { textAlign: 'center' } },
                        h('input', {
                          type: 'checkbox',
                          'aria-label': `选择用例 ${item.id}`,
                          checked: picked[item.id] === true,
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setPicked((prev) => ({ ...prev, [item.id]: e.target.checked })),
                        }),
                      ),
                      h('td', { className: 'tp-mono' }, item.id),
                      h(
                        'td',
                        { className: 'tp-col-title' },
                        h(
                          'div',
                          { className: 'tp-row-title-wrap' },
                          h(
                            'button',
                            { type: 'button', className: 'tp-row-title-btn', title: item.title, onClick: () => setDetailId(item.id) },
                            h('span', { className: 'tp-row-title-text' }, item.title),
                          ),
                          item.testPointId || (item.tags && item.tags.length > 0) || item.webScriptId || item.appScriptId
                            ? h(
                                'div',
                                { className: 'tp-row-sub-line' },
                                item.testPointId
                                  ? h('span', { className: 'tp-row-sub-clamp', title: testPointLabel(item.testPointId) }, `测试点：${tpInfo ? tpInfo.title : item.testPointId}`)
                                  : null,
                                ...(item.tags ?? []).slice(0, 2).map((tag, i) => h('span', { key: i, className: 'tp-pill tp-pill-gray' }, tag)),
                                item.webScriptId ? h('span', { className: 'tp-mono' }, `Web:${item.webScriptId}`) : null,
                                item.appScriptId ? h('span', { className: 'tp-mono' }, `APP:${item.appScriptId}`) : null,
                              )
                            : null,
                        ),
                      ),
                      h(
                        'td',
                        null,
                        h(EntityRef, {
                          id: item.moduleId,
                          name: item.moduleId ? moduleMap.get(item.moduleId) : null,
                          fallback: '未归类',
                          onClick: item.moduleId
                            ? () => {
                                setModuleFilter(item.moduleId ?? '')
                                setContextChip(`模块：${moduleMap.get(item.moduleId ?? '') ?? item.moduleId}`)
                              }
                            : undefined,
                        }),
                      ),
                      h('td', { className: 'tp-mono tp-nowrap', style: { textAlign: 'center' } }, item.priority),
                      h(
                        'td',
                        { className: 'tp-nowrap' },
                        h(
                          'div',
                          { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', justifyContent: 'center' } },
                          h(Badge, { status: item.status }),
                          item.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber', title: '上游变更待更新，暂禁转自动化' }, '待更新') : null,
                        ),
                      ),
                      h(
                        'td',
                        { style: { textAlign: 'center' } },
                        h(
                          'div',
                          { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', justifyContent: 'center' } },
                          h(ReviewBadge, { review: item.review }),
                          item.aiPreReview && item.review === 'pending' ? h('span', { className: 'tp-pill tp-pill-gray', title: item.aiPreReview.summary }, '已预审') : null,
                        ),
                      ),
                      h(
                        'td',
                        { style: { textAlign: 'center' } },
                        item.aggregatedStatus && item.aggregatedStatus !== 'unlinked'
                          ? h(
                              'span',
                              {
                                className:
                                  item.aggregatedStatus === 'passed'
                                    ? 'tp-pill tp-pill-green'
                                    : item.aggregatedStatus === 'failed'
                                      ? 'tp-pill tp-pill-red'
                                      : 'tp-pill tp-pill-amber',
                              },
                              item.aggregatedStatus === 'passed' ? '通过' : item.aggregatedStatus === 'failed' ? '失败' : '部分验证',
                            )
                          : h('span', { className: 'tp-entity-ref-empty' }, '—'),
                      ),
                      h('td', { className: 'tp-mono tp-nowrap', style: { textAlign: 'right' } }, String(stepCount)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [{ label: '查看', onClick: () => setDetailId(item.id) }],
                          overflow: [
                            { label: '编辑', onClick: () => openEdit(item) },
                            { label: '克隆用例', onClick: () => cloneCase(item) },
                            item.status === 'draft' ? { label: '确认生效', disabled: busy, onClick: () => { void patch(item.id, { status: 'confirmed' }, `已确认用例 ${item.id}`) } } : null,
                            { label: '提交 AI 预评审', disabled: busy, onClick: () => { void submitPreReview(item) } },
                            { label: '评审通过', disabled: busy || item.review === 'passed', onClick: () => { void patch(item.id, { review: 'passed', status: 'confirmed' }, `${item.id} 已评审通过`) } },
                            { label: '打回修订', disabled: busy, onClick: () => { setRejectTarget(item); setRejectReason(item.rejectReason ?? '') } },
                            item.review === 'rejected'
                              ? { label: '交 AI 修订', disabled: busy, onClick: () => { void startCaseRevisionAi(item) } }
                              : null,
                            item.review === 'passed' || item.reviewStage === 'pending_review'
                              ? { label: '撤回评审', disabled: busy, onClick: () => { void withdrawReview(item) } }
                              : null,
                            item.pendingUpdate ? { label: '确认无需修订', disabled: busy, onClick: () => { void confirmNoUpdateCase(item) } } : null,
                            {
                              label: item.webScriptId ? '重新生成 Web' : '生成 Web',
                              disabled: item.status !== 'confirmed',
                              title: item.status !== 'confirmed' ? '请先确认用例后再生成自动化脚本' : '生成 Web 自动化脚本',
                              onClick: () => { void generateWebForCase(item) },
                            },
                            appExecCapable || Boolean(item.appScriptId)
                              ? {
                                  label: item.appScriptId ? '重新生成 APP' : '生成 APP',
                                  disabled: item.status !== 'confirmed',
                                  title: item.status !== 'confirmed' ? '请先确认用例后再生成自动化脚本' : '生成 APP 自动化脚本',
                                  onClick: () => { void generateAppForCase(item) },
                                }
                              : null,
                            item.status !== 'deprecated'
                              ? { label: '标记废弃', disabled: busy, onClick: () => { void patch(item.id, { status: 'deprecated' }, `已废弃用例 ${item.id}`) } }
                              : { label: '恢复草稿', disabled: busy, onClick: () => { void patch(item.id, { status: 'draft' }, `已恢复用例 ${item.id} 为草稿`) } },
                            { label: '删除', danger: true, disabled: busy, onClick: () => { void removeCase(item) } },
                          ],
                        }),
                      ),
                    )
                  }),
                ),
              ),
        h(Pager, { page: pagedCases.page, total: filtered.length, onPage: pagedCases.setPage }),
      ),
      formOpen
        ? h(
            Drawer,
            {
              title: '新建结构化测试用例',
              subtitle: '保存为草稿后可提交 AI 预评审或批量审批',
              wide: true,
              dirty: Boolean(title.trim() || preconditions.trim() || testData.trim() || tags.length > 0 || newSteps.some((s) => s.action.trim() || s.expected.trim())),
              onClose: () => setFormOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setFormOpen(false) }, '取消'),
                h('button', { type: 'submit', form: 'tp-case-create-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存草稿'),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'form',
              { id: 'tp-case-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(Field, { label: '用例标题' }, h('input', { className: 'tp-input', value: title, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value), placeholder: '例如：错误密码登录返回 401 且不泄露账号存在性', required: true })),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '功能模块' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: moduleId,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                        const nextMod = e.target.value
                        setModuleId(nextMod)
                        if (nextMod && testPointId && tpMap.get(testPointId)?.moduleId !== nextMod) {
                          setTestPointId('')
                        }
                      },
                    },
                    h('option', { value: '' }, '未指定模块'),
                    ...modules.map((module) => h('option', { key: module.id, value: module.id }, `${module.name}（${module.id}）`)),
                  ),
                ),
                h(
                  Field,
                  { label: '用例类型' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: caseKind,
                      'aria-label': '新建用例类型',
                      id: 'tp-case-create-kind',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setCaseKind(e.target.value as 'manual' | 'api' | 'web' | 'app'),
                    },
                    h('option', { value: 'manual' }, '功能 / 手工'),
                    h('option', { value: 'web' }, 'Web 端'),
                    h('option', { value: 'app' }, 'APP / 移动端'),
                    h('option', { value: 'api' }, '接口'),
                  ),
                ),
                h(
                  Field,
                  { label: '优先级' },
                  h(Select, { className: 'tp-select', value: priority, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setPriority(e.target.value) }, ...PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value))),
                ),
              ),
              h(
                Field,
                { label: moduleId ? `关联测试点（已按所选模块过滤，共 ${createTpOptions.length} 个）` : '关联测试点（可选）' },
                h(
                  Select,
                  { className: 'tp-select', value: testPointId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setTestPointId(e.target.value) },
                  h('option', { value: '' }, '未关联'),
                  ...createTpOptions.map((tp) => h('option', { key: tp.id, value: tp.id }, `${tp.title}（${tp.id}）`)),
                ),
              ),
              renderSharedStepPicker(newSharedStepIds, setNewSharedStepIds),
              h(Field, { label: '操作步骤与预期结果' }, renderStructuredStepsEditor(newSteps, setNewSteps)),
              h('details', { className: 'tp-stack tp-more-fields' }, h('summary', { className: 'tp-hint', style: { cursor: 'pointer' } }, '更多信息（前置条件 / 测试数据 / 标签，可选）'),
                h(Field, { label: '前置条件（可选）' }, h('textarea', { className: 'tp-input', rows: 2, value: preconditions, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setPreconditions(e.target.value), placeholder: '例如：已存在已激活测试账号，未处于锁定态' })),
                h(Field, { label: '测试数据（可选）' }, h('textarea', { className: 'tp-input', rows: 2, value: testData, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setTestData(e.target.value), placeholder: '例如：username=demo_user，password=Wrong#123' })),
                h(Field, { label: '标签（可选）' }, h(TagInput, { value: tags, onChange: setTags, placeholder: '输入标签后按回车（如 冒烟 / 鉴权 / 边界）', allowComma: true })),
              ),
            ),
          )
        : null,
      detail
        ? h(
            Drawer,
            {
              title: `${detail.id} · ${detail.title}`,
              subtitle: `${detail.priority} · ${moduleName(detail.moduleId)}`,
              wide: true,
              backdropDismiss: true,
              onClose: () => setDetailId(null),
              headerExtra: h(
                'div',
                { className: 'tp-row', style: { gap: 6, alignItems: 'center' } },
                (() => {
                  const idx = filtered.findIndex((c) => c.id === detail.id)
                  return idx >= 0
                    ? h(DrawerNav, {
                        index: idx,
                        total: filtered.length,
                        label: '切换用例',
                        onPrev: () => setDetailId(filtered[idx - 1].id),
                        onNext: () => setDetailId(filtered[idx + 1].id),
                      })
                    : null
                })(),
                h(ActionMenu, {
                label: '评审操作',
                size: 'sm',
                disabled: busy,
                items: [
                  detail.review === 'passed' || detail.reviewStage === 'pending_review'
                    ? { key: 'withdraw', label: '撤回评审', disabled: busy, onClick: () => { void withdrawReview(detail) } }
                    : null,
                  detail.pendingUpdate
                    ? { key: 'no-update', label: '确认无需修订', disabled: busy, onClick: () => { void confirmNoUpdateCase(detail) } }
                    : null,
                  detail.review === 'rejected'
                    ? { key: 'ai-revision', label: '交 AI 修订', disabled: busy, onClick: () => { void startCaseRevisionAi(detail) } }
                    : null,
                  { key: 'pre-review', label: 'AI 预评审', disabled: busy, onClick: () => { void submitPreReview(detail) } },
                  { key: 'reject', label: '打回修订', disabled: busy, onClick: () => { setRejectTarget(detail); setRejectReason(detail.rejectReason ?? '') } },
                  detail.review !== 'passed'
                    ? { key: 'pass', label: '评审通过', disabled: busy, onClick: () => { void patch(detail.id, { review: 'passed', status: 'confirmed' }, `${detail.id} 已评审通过`) } }
                    : null,
                  detail.status !== 'deprecated'
                    ? { key: 'deprecate', label: '标记废弃', disabled: busy, onClick: () => { void patch(detail.id, { status: 'deprecated' }, `已废弃 ${detail.id}`) } }
                    : { key: 'restore', label: '恢复草稿', disabled: busy, onClick: () => { void patch(detail.id, { status: 'draft' }, `已恢复 ${detail.id} 为草稿`) } },
                ],
              }),
              ),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-group' },
                h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: busy, onClick: () => { void removeCase(detail) } }, '删除'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-primary', onClick: () => openEdit(detail) }, '编辑'),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'div',
              { className: 'tp-drawer-meta-bar' },
              h(Badge, { status: detail.status }),
              h(ReviewBadge, { review: detail.review }),
              h('span', { className: 'tp-pill tp-pill-gray tp-mono' }, detail.priority),
              detail.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber' }, '待更新') : null,
              h(EntityRef, { id: detail.moduleId, name: detail.moduleId ? moduleMap.get(detail.moduleId) : null, fallback: '未归类' }),
              h(
                'div',
                { className: 'tp-row', style: { marginLeft: 'auto', gap: 6, flexWrap: 'wrap' } },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    'data-testid': 'case-clone-btn',
                    disabled: busy,
                    onClick: () => cloneCase(detail),
                  },
                  '克隆用例',
                ),
                detail.review !== 'passed'
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm',
                        'data-testid': 'case-pass-and-next',
                        disabled: busy,
                        onClick: () => { void passAndNext(detail) },
                      },
                      busy ? '提交中…' : '通过并下一条',
                    )
                  : null,
              ),
            ),
            detail.review === 'rejected' && detail.rejectReason
              ? h('div', { className: 'tp-callout tp-callout-danger' }, h('span', null, `打回原因：${detail.rejectReason}`))
              : null,
            detail.aiPreReview
              ? h(
                  DrawerSection,
                  { title: 'AI 预评审结果' },
                  h(
                    'div',
                    { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap' } },
                    h('span', { className: detail.aiPreReview.coverageOk ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-red' }, detail.aiPreReview.coverageOk ? '✓ 覆盖度达标' : '✗ 未关联模块/测试点'),
                    h('span', { className: detail.aiPreReview.noDuplicate ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-red' }, detail.aiPreReview.noDuplicate ? '✓ 无重复标题' : '✗ 存在重复标题'),
                    h('span', { className: detail.aiPreReview.specCompliant ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-red' }, detail.aiPreReview.specCompliant ? '✓ 步骤完整' : '✗ 步骤缺失'),
                  ),
                  renderMarkdown(h, String(detail.aiPreReview.summary ?? '')),
                )
              : null,
            h(
              DrawerSection,
              { title: '基础信息' },
              h(
                'dl',
                { className: 'tp-defect-fields' },
                h('dt', null, '功能模块'),
                h('dd', null, h(EntityRef, { id: detail.moduleId, name: detail.moduleId ? moduleMap.get(detail.moduleId) : null, fallback: '未归类' })),
                h('dt', null, '关联测试点'),
                h('dd', null, h(EntityRef, { id: detail.testPointId, name: detail.testPointId ? tpMap.get(detail.testPointId)?.title : null, fallback: '未关联' })),
                h('dt', null, '规范来源'),
                h('dd', null, detail.caseSpecId ? `${detail.caseSpecId}（v${Number(detail.caseSpecVersion) || 0}）` : '内置规范'),
                h('dt', null, '团队覆盖'),
                h('dd', null, caseSpecCoverageLabel(detail)),
                detail.tags && detail.tags.length > 0
                  ? h(
                      React.Fragment,
                      null,
                      h('dt', null, '标签'),
                      h('dd', null, h('div', { className: 'tp-tag-input-list' }, detail.tags.map((t, i) => h('span', { key: i, className: 'tp-pill tp-pill-gray' }, t)))),
                    )
                  : null,
              ),
            ),
            detail.preconditions?.trim()
              ? h(DrawerSection, { title: '前置条件' }, renderMarkdown(h, String(detail.preconditions ?? '')))
              : null,
            detail.testData?.trim()
              ? h(DrawerSection, { title: '测试数据' }, renderMarkdown(h, String(detail.testData ?? '')))
              : null,
            Array.isArray(detail.sharedStepIds) && detail.sharedStepIds.length > 0
              ? h(
                  DrawerSection,
                  { title: `前置共享步骤（${detail.sharedStepIds.length}）` },
                  h(
                    'div',
                    { className: 'tp-stack', style: { gap: 8 } },
                    detail.sharedStepIds.map((sid) => {
                      const found = sharedStepsList.find((s) => s.id === sid)
                      return h(
                        'div',
                        { key: sid, className: 'tp-card', style: { padding: '8px 10px' } },
                        h('div', { className: 'tp-row', style: { gap: 6, marginBottom: 4 } }, h('span', { className: 'tp-mono tp-pill tp-pill-blue' }, sid), h('strong', null, found ? found.name : '（未找到或已移除）')),
                        found && found.steps.length > 0
                          ? h('ol', { className: 'tp-defect-steps', style: { margin: '4px 0 0 18px' } }, found.steps.map((st, idx) => h('li', { key: idx }, st)))
                          : null,
                      )
                    }),
                  ),
                )
              : null,
            h(
              DrawerSection,
              { title: '测试步骤与预期结果' },
              detail.structuredSteps && detail.structuredSteps.length > 0
                ? h(
                    'table',
                    { className: 'tp-table' },
                    h('thead', null, h('tr', null, h('th', { style: { width: 48 } }, '#'), h('th', null, '操作步骤'), h('th', null, '预期结果'))),
                    h(
                      'tbody',
                      null,
                      detail.structuredSteps.map((st, idx) =>
                        h('tr', { key: idx }, h('td', { className: 'tp-mono' }, String(st.seq ?? idx + 1)), h('td', null, st.action), h('td', null, st.expected || '—')),
                      ),
                    ),
                  )
                : detail.steps.length > 0
                  ? h('ol', { className: 'tp-defect-steps' }, detail.steps.map((step, index) => h('li', { key: index }, step)))
                  : h('div', { className: 'tp-hint' }, '暂无步骤，点击「编辑」补充操作步骤与预期结果。'),
            ),
            h(
              DrawerSection,
              { title: '关联自动化脚本（一对多）' },
              detail.linkedScriptSummaries && detail.linkedScriptSummaries.length > 0
                ? h(
                    'div',
                    { className: 'tp-stack', style: { marginBottom: 8 } },
                    ...detail.linkedScriptSummaries.map((s) =>
                      h(
                        'div',
                        { key: `${s.kind}-${s.id}`, className: 'tp-row', style: { gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                        h('span', { className: 'tp-mono' }, `${s.id}（${s.kind === 'web' ? 'Web' : s.kind === 'app' ? 'APP' : '节点流'}）`),
                        h(
                          'span',
                          { className: s.syncStatus === 'synced' ? 'tp-pill tp-pill-green' : s.syncStatus === 'upstream_deprecated' ? 'tp-pill tp-pill-gray' : 'tp-pill tp-pill-amber' },
                          s.syncStatus === 'synced'
                            ? '已同步'
                            : s.syncStatus === 'upstream_warning'
                              ? '上游变更预警'
                              : s.syncStatus === 'pending_sync'
                                ? '待同步'
                                : '上游已废弃',
                        ),
                        s.latestRunStatus ? h('span', { className: 'tp-hint' }, `最近运行：${runStatusLabel(s.latestRunStatus)}`) : h('span', { className: 'tp-hint' }, '尚未正式运行'),
                      ),
                    ),
                  )
                : null,
              detail.webScriptId
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h('dl', { className: 'tp-kv' }, h(Kv, { label: 'Web 脚本' }, `${detail.webScriptId}${detailWebScript ? ` · ${detailWebScript.name}` : ''}`)),
                    h(
                      'div',
                      { className: 'tp-row' },
                      h(Button, { size: 'sm', onClick: () => navigateWorkbench('web', 'cases') }, '查看 Web 脚本'),
                      h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateWebForCase(detail) } }, '重新生成 Web'),
                    ),
                  )
                : h(
                    'div',
                    { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                    h('span', { className: 'tp-hint' }, '尚未关联 Web 自动化脚本。'),
                    h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateWebForCase(detail) } }, '生成 Web'),
                  ),
              detail.appScriptId
                ? h(
                    'div',
                    { className: 'tp-stack', style: { marginTop: 8 } },
                    h('dl', { className: 'tp-kv' }, h(Kv, { label: 'APP 脚本' }, `${detail.appScriptId}${detailAppScript ? ` · ${detailAppScript.name}` : ''}`)),
                    h(
                      'div',
                      { className: 'tp-row' },
                      h(Button, { size: 'sm', onClick: () => navigateWorkbench('app', 'cases') }, '查看 APP 脚本'),
                      appExecCapable
                        ? h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateAppForCase(detail) } }, '重新生成 APP')
                        : null,
                    ),
                  )
                : appExecCapable
                  ? h(
                      'div',
                      { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', marginTop: 6 } },
                      h('span', { className: 'tp-hint' }, '尚未关联 APP 自动化脚本。'),
                      h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateAppForCase(detail) } }, '生成 APP'),
                    )
                  : null,
            ),
            h(
              DrawerSection,
              { title: '最近运行记录（最多 50 条）' },
              detailRuns.loading
                ? h('div', { className: 'tp-hint' }, '加载中…')
                : detailRuns.error
                  ? h(ErrorBanner, { error: detailRuns.error })
                  : (detailRuns.data?.items ?? []).length === 0
                    ? h('div', { className: 'tp-hint' }, '暂无关联运行记录')
                    : h(
                        'div',
                        { className: 'tp-stack' },
                        (detailRuns.data?.items ?? []).map((r) =>
                          h(
                            'div',
                            { key: r.id, className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                            h('span', { className: 'tp-mono' }, `${r.id} · ${runStatusLabel(r.status)} · ${nowText(r.startedAt)}`),
                            h(Button, { size: 'sm', onClick: () => setOpenRunId(r.id) }, '查看运行'),
                          ),
                        ),
                      ),
            ),
          )
        : null,
      openRunId ? h(RunDrawer, { runId: openRunId, onClose: () => setOpenRunId(null), onRunChange: () => detailRuns.reload() }) : null,
      rejectTarget
        ? h(
            Modal,
            {
              title: `打回用例修订 · ${rejectTarget.id}`,
              description: rejectTarget.title,
              onClose: () => setRejectTarget(null),
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', gap: 8 } },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setRejectTarget(null) }, '取消'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-danger', disabled: busy || !rejectReason.trim(), onClick: () => { void submitReject() } }, busy ? '提交中…' : '确认打回'),
              ),
            },
            h(
              Field,
              { label: '打回原因（将展示在用例详情中供修订参考）' },
              h('textarea', {
                className: 'tp-input',
                rows: 4,
                value: rejectReason,
                placeholder: '说明缺失的边界条件、步骤歧义或不符合用例规范之处…',
                onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setRejectReason(e.target.value),
              }),
            ),
          )
        : null,
      batchModalOpen
        ? h(
            Modal,
            {
              title: '批量生成 Web 自动化脚本',
              description: '将按顺序在单个测试模式会话中逐条生成，用例较多时预计耗时较长；仅包含「已确认」用例。',
              onClose: () => setBatchModalOpen(false),
              footer: h(
                React.Fragment,
                null,
                h(Button, { onClick: () => setBatchModalOpen(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: batchTargetCases.length === 0 || batchBusy,
                    onClick: () => {
                      const docObj = (docsQuery.data?.items ?? []).find((d) => d.id === batchDocId)
                      const bName = batchMode === 'doc' && docObj ? `需求 ${docObj.title.slice(0, 24)}` : `勾选 ${batchTargetCases.length} 条用例`
                      void startBatchGenerate(batchTargetCases, bName, batchMode === 'doc' ? batchDocId || null : null)
                    },
                  },
                  batchBusy ? '创建中…' : `发起批量生成（${batchTargetCases.length} 条）`,
                ),
              ),
            },
            h(Seg, {
              value: batchMode,
              onChange: (v: string) => setBatchMode(v === 'doc' ? 'doc' : 'picked'),
              items: [
                { value: 'picked', label: `按勾选用例（${items.filter((c) => picked[c.id] && c.status === 'confirmed').length}）` },
                { value: 'doc', label: '按需求名称' },
              ],
            }),
            batchMode === 'doc'
              ? h(
                  'div',
                  { className: 'tp-stack', style: { marginTop: 10 } },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: batchDocId,
                      'aria-label': '选择需求文档',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { setBatchDocId(e.target.value); setBatchExcluded({}) },
                    },
                    h('option', { value: '' }, '请选择需求文档…'),
                    ...(docsQuery.data?.items ?? []).map((d) => h('option', { key: d.id, value: d.id }, `${d.title}（${d.id}）`)),
                  ),
                  batchDocId
                    ? docMatchedCases.length === 0
                      ? h('div', { className: 'tp-hint' }, '该需求下暂无已确认用例。')
                      : h(
                          'div',
                          { className: 'tp-stack', style: { maxHeight: 180, overflowY: 'auto' } },
                          h('div', { className: 'tp-hint' }, `命中 ${docMatchedCases.length} 条已确认用例（已选 ${batchTargetCases.length} 条）：`),
                          docMatchedCases.map((c) =>
                            h(
                              'label',
                              { key: c.id, className: 'tp-row', style: { gap: 6, alignItems: 'center', cursor: 'pointer' } },
                              h('input', {
                                type: 'checkbox',
                                checked: !batchExcluded[c.id],
                                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setBatchExcluded((prev) => ({ ...prev, [c.id]: !e.target.checked })),
                              }),
                              h('span', { className: 'tp-mono' }, c.id),
                              h('span', { className: 'tp-hint' }, c.title),
                            ),
                          ),
                        )
                    : null,
                )
              : h('div', { className: 'tp-hint', style: { marginTop: 10 } }, batchTargetCases.length > 0 ? `已选 ${batchTargetCases.length} 条已确认用例。` : '请先在列表勾选「已确认」用例，或切换到「按需求名称」。'),
          )
        : null,
      importDrawerOpen
        ? h(
            Drawer,
            {
              title: '表格批量导入测试用例（CSV / Markdown）',
              subtitle: '支持从 Excel 导出的 CSV 或 Markdown 管道表格直接导入为用例草稿',
              wide: true,
              backdropDismiss: true,
              onClose: () => setImportDrawerOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-group' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setImportDrawerOpen(false) }, '取消'),
                h('button', { type: 'button', className: 'tp-btn', disabled: importBusy || !importText.trim(), onClick: () => { void previewTableImport() } }, importBusy ? '解析中…' : '预览解析'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: importBusy || !importText.trim(), onClick: () => { void executeTableImport() } }, importBusy ? '导入中…' : '确认导入'),
              ),
            },
            h(ErrorBanner, { error: importError }),
            h(
              'div',
              { className: 'tp-form-grid-2' },
              h(
                Field,
                { label: '格式识别' },
                h(
                  Select,
                  { className: 'tp-select', value: importFormat, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setImportFormat(e.target.value as 'auto' | 'csv' | 'markdown') },
                  h('option', { value: 'auto' }, '自动识别（CSV / Markdown）'),
                  h('option', { value: 'csv' }, 'CSV 逗号分隔'),
                  h('option', { value: 'markdown' }, 'Markdown 管道表格'),
                ),
              ),
              h(
                Field,
                { label: '默认归属模块（可选）' },
                h(
                  Select,
                  { className: 'tp-select', value: importModuleId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setImportModuleId(e.target.value) },
                  h('option', { value: '' }, '未归类'),
                  ...modules.map((m) => h('option', { key: m.id, value: m.id }, `${m.name}（${m.id}）`)),
                ),
              ),
            ),
            h(
              'div',
              { className: 'tp-row', style: { gap: 12, alignItems: 'center', margin: '8px 0', flexWrap: 'wrap' } },
              h(
                'label',
                { className: 'tp-row', style: { gap: 6, alignItems: 'center', cursor: 'pointer' } },
                h('input', { type: 'checkbox', checked: importSkipDup, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setImportSkipDup(e.target.checked) }),
                h('span', null, '自动跳过已存在的重名用例标题'),
              ),
              h('input', {
                type: 'file',
                accept: '.csv,.md,.txt,text/csv,text/markdown',
                'aria-label': '选择 CSV 或 Markdown 文件',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  void file.text().then((txt) => {
                    setImportText(txt)
                    setImportPreview(null)
                    setImportError(null)
                  })
                },
              }),
            ),
            h(
              Field,
              { label: '表格内容（支持表头：标题 / 优先级 / 前置条件 / 步骤 / 预期结果 / 标签）' },
              h('textarea', {
                className: 'tp-input tp-mono',
                rows: 8,
                value: importText,
                'aria-label': '表格导入内容',
                placeholder: '标题,优先级,步骤,预期结果,标签\n正常登录校验,P1,"1.输入账号;2.点击登录","进入首页",冒烟/鉴权',
                onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
                  setImportText(e.target.value)
                  setImportPreview(null)
                },
              }),
            ),
            importPreview
              ? h(
                  DrawerSection,
                  { title: `解析预览（${importPreview.format.toUpperCase()} · 可导入 ${importPreview.importableCount} / 共 ${importPreview.totalParsed} 条，重复 ${importPreview.duplicateCount} 条）` },
                  importPreview.warnings.length > 0
                    ? h('div', { className: 'tp-hint tp-text-warn', style: { marginBottom: 6 } }, importPreview.warnings.join('；'))
                    : null,
                  importPreview.preview.length > 0
                    ? h(
                        'table',
                        { className: 'tp-table' },
                        h('thead', null, h('tr', null, h('th', null, '行号'), h('th', null, '标题'), h('th', null, '优先级'), h('th', null, '步骤数'))),
                        h(
                          'tbody',
                          null,
                          importPreview.preview.map((r) =>
                            h('tr', { key: r.rowIndex }, h('td', { className: 'tp-mono' }, String(r.rowIndex)), h('td', null, r.title), h('td', { className: 'tp-mono' }, r.priority), h('td', { className: 'tp-mono' }, String(r.steps.length))),
                          ),
                        ),
                      )
                    : h('div', { className: 'tp-hint' }, '没有可导入的新用例行。'),
                )
              : null,
          )
        : null,
      sharedDrawerOpen
        ? h(
            Drawer,
            {
              title: '功能用例共享步骤库',
              subtitle: '沉淀登录、造数等高频前置步骤，更新一处即可在所有引用用例中同步生效。',
              wide: true,
              onClose: () => { setSharedDrawerOpen(false); setSharedError(null) },
            },
            h(ErrorBanner, { error: sharedError }),
            h(
              DrawerSection,
              { title: sharedEditingId ? `编辑共享步骤 ${sharedEditingId}` : '新建共享步骤' },
              h(
                'div',
                { className: 'tp-stack', style: { gap: 8 } },
                h('input', {
                  className: 'tp-input',
                  value: sharedName,
                  placeholder: '名称（例如：管理员登录前置）',
                  'aria-label': '共享步骤名称',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSharedName(event.target.value),
                }),
                h('input', {
                  className: 'tp-input',
                  value: sharedDesc,
                  placeholder: '可选说明',
                  'aria-label': '共享步骤说明',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSharedDesc(event.target.value),
                }),
                h('textarea', {
                  className: 'tp-textarea',
                  rows: 4,
                  value: sharedLines,
                  placeholder: '每行一条步骤，例如：\n1. 打开登录页\n2. 输入管理员账号密码并提交',
                  'aria-label': '共享步骤内容',
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setSharedLines(event.target.value),
                }),
                h(
                  'div',
                  { className: 'tp-row', style: { gap: 8 } },
                  h('button', { type: 'button', className: 'tp-btn tp-btn-primary tp-btn-sm', disabled: sharedBusy, onClick: () => { void saveSharedStep() } }, sharedBusy ? '保存中…' : sharedEditingId ? '保存修改' : '新增共享步骤'),
                  sharedEditingId ? h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => { setSharedEditingId(null); setSharedName(''); setSharedDesc(''); setSharedLines('') } }, '取消编辑') : null,
                ),
              ),
            ),
            h(
              DrawerSection,
              { title: `已有共享步骤（${sharedStepsList.length}）` },
              sharedStepsList.length === 0
                ? h(Empty, { text: '暂无共享步骤', hint: '在上方新建后，可在用例中通过 sharedStepIds 引用。' })
                : h(
                    'div',
                    { className: 'tp-stack', style: { gap: 8 } },
                    sharedStepsList.map((ss) =>
                      h(
                        'div',
                        { key: ss.id, className: 'tp-surface-box' },
                        h(
                          'div',
                          { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
                          h('div', null, h('strong', null, ss.name), h('span', { className: 'tp-mono tp-hint', style: { marginLeft: 8 } }, ss.id)),
                          h(
                            'div',
                            { className: 'tp-row', style: { gap: 6 } },
                            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => { setSharedEditingId(ss.id); setSharedName(ss.name); setSharedDesc(ss.description); setSharedLines(ss.steps.join('\n')) } }, '编辑'),
                            h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: sharedBusy, onClick: () => { void deleteSharedStep(ss.id) } }, '删除'),
                          ),
                        ),
                        ss.description ? h('div', { className: 'tp-hint', style: { marginTop: 4 } }, ss.description) : null,
                        h('ol', { style: { margin: '6px 0 0 18px', fontSize: 13 } }, ss.steps.map((line, i) => h('li', { key: i }, line))),
                      ),
                    ),
                  ),
            ),
          )
        : null,
      batchDrawerOpen
        ? h(
            Drawer,
            {
              title: 'Web 自动化批量生成批次',
              subtitle: '进度按「是否出现新关联脚本」实时判定；可结束批次并对未生成项发起重试。',
              wide: true,
              backdropDismiss: true,
              onClose: () => setBatchDrawerOpen(false),
            },
            (batchesQuery.data?.items ?? []).length === 0
              ? h(Empty, { text: '暂无批量生成批次', hint: '勾选已确认用例后在批量操作条点「批量生成 Web」即可创建批次。' })
              : h(
                  'div',
                  { className: 'tp-stack' },
                  (batchesQuery.data?.items ?? []).map((b) => {
                    const retryIds = b.entries.filter((e) => e.state !== 'generated' && batchRetryPicked[e.caseId]).map((e) => e.caseId)
                    return h(
                      DrawerSection,
                      { key: b.id, title: `${b.id} · ${b.name}（${b.status === 'finished' ? '已结束' : '进行中'}）` },
                      h('div', { className: 'tp-hint' }, `已生成 ${b.counts.generated} / 待生成 ${b.counts.pending} / 未生成 ${b.counts.unlinked}（共 ${b.counts.total} 条）`),
                      h(
                        'div',
                        { className: 'tp-row', style: { gap: 6, marginTop: 6 } },
                        b.status === 'active'
                          ? h(Button, { size: 'sm', onClick: () => { void finishBatch(b.id) } }, '结束批次')
                          : null,
                        retryIds.length > 0
                          ? h(
                              Button,
                              {
                                size: 'sm',
                                variant: 'primary',
                                onClick: () => {
                                  const targets = items.filter((c) => retryIds.includes(c.id))
                                  setBatchRetryPicked({})
                                  void startBatchGenerate(targets, `重试 ${b.id}`, b.docId ?? null)
                                },
                              },
                              `重试选中（${retryIds.length}）`,
                            )
                          : null,
                      ),
                      h(
                        'div',
                        { className: 'tp-stack', style: { marginTop: 8, maxHeight: 200, overflowY: 'auto' } },
                        b.entries.map((entry) =>
                          h(
                            'div',
                            { key: entry.caseId, className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                            h(
                              'label',
                              { className: 'tp-row', style: { gap: 6, alignItems: 'center', cursor: entry.state !== 'generated' ? 'pointer' : 'default' } },
                              entry.state !== 'generated'
                                ? h('input', {
                                    type: 'checkbox',
                                    checked: batchRetryPicked[entry.caseId] === true,
                                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setBatchRetryPicked((prev) => ({ ...prev, [entry.caseId]: e.target.checked })),
                                  })
                                : null,
                              h('span', { className: 'tp-mono' }, entry.caseId),
                              h('span', { className: 'tp-hint' }, entry.title),
                            ),
                            h(
                              'span',
                              { className: 'tp-mono' },
                              entry.state === 'generated' ? `已生成 ${entry.webScriptId}` : entry.state === 'pending' ? '待生成' : '未生成',
                            ),
                          ),
                        ),
                      ),
                    )
                  }),
                ),
          )
        : null,
      editId
        ? h(
            Drawer,
            {
              title: `编辑用例 · ${editId}`,
              subtitle: '支持结构化前置条件、测试数据、标签与步骤预期编辑',
              wide: true,
              dirty: (() => {
                const cur = items.find((item) => item.id === editId)
                return Boolean(cur && (editTitle !== cur.title || editPriority !== cur.priority || editModuleId !== (cur.moduleId ?? '') || editPreconditions !== (cur.preconditions ?? '') || editTestData !== (cur.testData ?? '')))
              })(),
              onClose: () => setEditId(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm tp-btn-danger',
                    disabled: editBusy,
                    onClick: () => {
                      const current = items.find((item) => item.id === editId)
                      if (current) void removeCase(current)
                    },
                  },
                  '删除用例',
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setEditId(null) }, '取消'),
                  h('button', { type: 'submit', form: 'tp-case-edit-form', className: 'tp-btn tp-btn-primary', disabled: editBusy }, editBusy ? '保存中…' : '保存修改'),
                ),
              ),
            },
            editError ? h(ErrorBanner, { error: editError }) : null,
            editWasPassed
              ? h(
                  'div',
                  { className: 'tp-callout tp-callout-warn' },
                  h('span', null, '提示：该用例当前为「评审通过」状态；保存内容修订后将自动重置为草稿待复审，并向关联的自动化脚本发出上游变更预警。'),
                )
              : null,
            h(
              'form',
              { id: 'tp-case-edit-form', className: 'tp-stack', onSubmit: saveEdit },
              h(Field, { label: '标题' }, h('input', { className: 'tp-input', value: editTitle, maxLength: 200, required: true, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditTitle(e.target.value) })),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '用例类型' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: editKind,
                      'aria-label': '编辑用例类型',
                      id: 'tp-case-edit-kind',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditKind(e.target.value as 'manual' | 'api' | 'web' | 'app'),
                    },
                    h('option', { value: 'manual' }, '功能 / 手工'),
                    h('option', { value: 'web' }, 'Web 端'),
                    h('option', { value: 'app' }, 'APP / 移动端'),
                    h('option', { value: 'api' }, '接口'),
                  ),
                ),
                h(
                  Field,
                  { label: '优先级' },
                  h(Select, { className: 'tp-select', value: editPriority, 'aria-label': '编辑用例优先级', onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditPriority(e.target.value) }, ...PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value))),
                ),
                h(
                  Field,
                  { label: '功能模块' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: editModuleId,
                      'aria-label': '编辑所属模块',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                        const nextMod = e.target.value
                        setEditModuleId(nextMod)
                        if (nextMod && editTestPointId && tpMap.get(editTestPointId)?.moduleId !== nextMod) {
                          setEditTestPointId('')
                        }
                      },
                    },
                    h('option', { value: '' }, '未指定模块'),
                    ...modules.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`)),
                  ),
                ),
              ),
              h(
                Field,
                { label: editModuleId ? `关联测试点（已按所选模块过滤，共 ${editTpOptions.length} 个）` : '关联测试点' },
                h(
                  Select,
                  { className: 'tp-select', value: editTestPointId, 'aria-label': '编辑关联测试点', onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditTestPointId(e.target.value) },
                  h('option', { value: '' }, '未关联'),
                  ...editTpOptions.map((tp) => h('option', { key: tp.id, value: tp.id }, `${tp.title}（${tp.id}）`)),
                ),
              ),
              h(Field, { label: '前置条件' }, h('textarea', { className: 'tp-input', rows: 2, value: editPreconditions, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditPreconditions(e.target.value) })),
              h(Field, { label: '测试数据' }, h('textarea', { className: 'tp-input', rows: 2, value: editTestData, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditTestData(e.target.value) })),
              h(Field, { label: '标签' }, h(TagInput, { value: editTags, onChange: setEditTags, allowComma: true })),
              renderSharedStepPicker(editSharedStepIds, setEditSharedStepIds),
              h(Field, { label: '操作步骤与预期结果' }, renderStructuredStepsEditor(editSteps, setEditSteps)),
            ),
          )
        : null,
    )
  }

  return { FunctionalCasesPage }
}
