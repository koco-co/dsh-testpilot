/**
 * 待澄清、覆盖审计、需求覆盖与追溯矩阵视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { SortState } from '../../table.js'
import { renderMarkdown } from '../../ui/markdown.js'
import {
  FUNCTIONAL_ACTIONS,
  type FunctionModuleItem,
  type ClarificationItem,
  type ClarificationOption,
  type FunctionalFilterPayload,
} from './types.js'
import { createGenerationBanner, GENERATION_META, type GenerationFilterState } from '../../summary.js'
import { formatClarificationAnswerSummary, parseClarificationContent } from '../../../shared/clarification.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { createQualityTraceabilitySection } from './quality-traceability.js'

export function createQualitySection(kit: ClientKit) {
  const {
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    usePageMemory,
    startTestModeAiTask,
    showToast,
    confirmDialog,
    formatDate,
    Badge,
    Select,
    FilterBar,
    BatchBar,
    RowActions,
    EntityRef,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    Field,
    StatCard,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  const { GenerationBanner } = createGenerationBanner(kit)
  const { CoverageAuditPage, RequirementCoveragePage, TraceabilityPage } = createQualityTraceabilitySection(kit)

  function ClarificationsPage(): JSX.Element {
    const list = useLoad<{ items: ClarificationItem[]; counts: { total: number; open: number } }>(
      () => call('/tp/api/clarifications'),
      [],
    )
    const modules = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = usePageMemory('clarifications:query', '')
    const [status, setStatus] = usePageMemory('clarifications:status', '')
    const [moduleFilter, setModuleFilter] = usePageMemory('clarifications:module', '')
    const [sort, setSort] = useState<SortState | null>(null)
    const [genFilter, setGenFilter] = useState<GenerationFilterState | null>(null)
    const [contextChip, setContextChip] = useState<string | null>(null)
    const [selectedIds, setSelectedIds] = useState<string[]>([])
    const [batchModuleId, setBatchModuleId] = useState('')
    const [notice, setNotice] = useState<string | null>(null)
    useEffect(() => {
      if (notice) showToast.success(notice)
    }, [notice])
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    // 详情/确认抽屉状态
    const [activeId, setActiveId] = useState<string | null>(null)
    const [pickedOption, setPickedOption] = useState<string>('')
    const [answerDraft, setAnswerDraft] = useState<string>('')
    const [editMode, setEditMode] = useState(false)
    const [editTitle, setEditTitle] = useState('')
    const [editModuleId, setEditModuleId] = useState('')
    const [editBackground, setEditBackground] = useState('')
    const [editImpact, setEditImpact] = useState('')
    const [editDetail, setEditDetail] = useState('')
    const [editOptions, setEditOptions] = useState<ClarificationOption[]>([])

    // 新建抽屉状态
    const [createOpen, setCreateOpen] = useState(false)
    const [newTitle, setNewTitle] = useState('')
    const [newModuleId, setNewModuleId] = useState('')
    const [newBackground, setNewBackground] = useState('')
    const [newImpact, setNewImpact] = useState('')
    const [newOptions, setNewOptions] = useState<ClarificationOption[]>([])

    usePageAction<GenerationFilterState>(GENERATION_META.clarification.action, (payload) => {
      if (payload && Array.isArray(payload.ids)) {
        setQuery('')
        setStatus('')
        setModuleFilter('')
        setContextChip(null)
        setGenFilter(payload)
      }
    })
    usePageAction<FunctionalFilterPayload>(FUNCTIONAL_ACTIONS.filterClarifications, (payload) => {
      if (!payload) return
      setGenFilter(null)
      setQuery('')
      setModuleFilter(payload.moduleId ?? '')
      setStatus(payload.status ?? '')
      setContextChip(payload.label ?? (payload.moduleId ? `仅看模块 ${payload.moduleId}` : null))
      if (payload.openId) setActiveId(payload.openId)
    })

    const items = list.data?.items ?? []
    const moduleItems = modules.data?.items ?? []
    const moduleNameMap = new Map(moduleItems.map((m) => [m.id, m.name]))
    const counts = list.data?.counts ?? { total: 0, open: 0 }
    const keyword = query.trim().toLowerCase()
    const genIdSet = genFilter ? new Set(genFilter.ids) : null

    const filtered = items.filter((item) => {
      if (genIdSet && !genIdSet.has(item.id)) return false
      if (genFilter?.mode === 'pending' && item.status !== 'open') return false
      if (genFilter?.mode === 'confirmed' && item.status === 'open') return false
      if (!genFilter && status && item.status !== status) return false
      if (moduleFilter === '__none__' && item.moduleId) return false
      if (moduleFilter && moduleFilter !== '__none__' && item.moduleId !== moduleFilter) return false
      if (keyword) {
        const modName = item.moduleId ? (moduleNameMap.get(item.moduleId) ?? '') : ''
        const parsed = parseClarificationContent(item)
        const optText = parsed.options.map((o) => `${o.label} ${o.description ?? ''}`).join(' ')
        const haystack = [
          item.id,
          item.title,
          item.moduleId ?? '',
          modName,
          item.detail ?? '',
          parsed.background,
          parsed.impact,
          optText,
          item.selectedOption ?? '',
          item.answer ?? '',
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(keyword)) return false
      }
      return true
    })
    const sortedClarifications = sort
      ? [...filtered].sort((a, b) => {
          const mul = sort.dir === 'asc' ? 1 : -1
          if (sort.key === 'status') return a.status.localeCompare(b.status) * mul
          return a.id.localeCompare(b.id) * mul
        })
      : filtered
    const pagedClarifications = usePaged(sortedClarifications)

    // 列表变化时清理无效勾选
    useEffect(() => {
      const validIds = new Set(items.map((item) => item.id))
      setSelectedIds((prev) => prev.filter((id) => validIds.has(id)))
    }, [items.length])

    const activeItem = activeId ? (items.find((item) => item.id === activeId) ?? null) : null
    const activeIndex = activeItem ? filtered.findIndex((item) => item.id === activeItem.id) : -1

    const hydrateDrawerState = (item: ClarificationItem): void => {
      const parsed = parseClarificationContent(item)
      const defaultOpt =
        item.selectedOption ?? (item.status === 'open' ? (parsed.options.find((o) => o.recommended)?.label ?? '') : '')
      setPickedOption(defaultOpt)
      setAnswerDraft(item.answer ?? '')
      setEditMode(false)
      setEditTitle(item.title)
      setEditModuleId(item.moduleId ?? '')
      setEditBackground(parsed.background)
      setEditImpact(parsed.impact)
      setEditDetail(parsed.freeDetail)
      setEditOptions(parsed.options.length > 0 ? parsed.options.map((o) => ({ ...o })) : [])
      setError(null)
    }

    const openDrawer = (item: ClarificationItem, startEdit = false): void => {
      setActiveId(item.id)
      hydrateDrawerState(item)
      if (startEdit) setEditMode(true)
    }

    const openNeighbor = (targetIndex: number): void => {
      const next = filtered[targetIndex]
      if (!next) return
      openDrawer(next)
    }

    const findNextOpenItem = (excludeId: string): ClarificationItem | null => {
      const currentPos = filtered.findIndex((item) => item.id === excludeId)
      const after = currentPos >= 0 ? filtered.slice(currentPos + 1).find((item) => item.status === 'open') : null
      if (after) return after
      return filtered.find((item) => item.id !== excludeId && item.status === 'open') ?? null
    }

    const submitCreate = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!newTitle.trim()) return
      setBusy(true)
      setError(null)
      try {
        const cleanedOptions = newOptions
          .map((opt) => ({
            label: opt.label.trim(),
            ...(opt.description?.trim() ? { description: opt.description.trim() } : {}),
            ...(opt.recommended ? { recommended: true } : {}),
          }))
          .filter((opt) => opt.label.length > 0)
        await call('/tp/api/clarifications', {
          method: 'POST',
          body: JSON.stringify({
            title: newTitle.trim(),
            moduleId: newModuleId || null,
            background: newBackground.trim() || undefined,
            impact: newImpact.trim() || undefined,
            options: cleanedOptions.length > 0 ? cleanedOptions : undefined,
          }),
        })
        setCreateOpen(false)
        setNewTitle('')
        setNewModuleId('')
        setNewBackground('')
        setNewImpact('')
        setNewOptions([])
        setNotice('已新建待澄清事项')
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const confirmClarification = async (item: ClarificationItem, advanceNext: boolean): Promise<void> => {
      const selected = pickedOption.trim()
      const answer = answerDraft.trim()
      const parsed = parseClarificationContent(item)
      if (parsed.options.length > 0 && !selected && !answer) {
        setError('请先点选一个候选方案，或在下方填写自定义确认结论。')
        return
      }
      setBusy(true)
      setError(null)
      try {
        const nextOpen = advanceNext ? findNextOpenItem(item.id) : null
        const res = await call(`/tp/api/clarifications/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'resolved',
            selectedOption: selected || null,
            answer: answer || selected || '',
            ...(typeof item.version === 'number' ? { expectedVersion: item.version } : {}),
          }),
        })
        await list.reload()
        setNotice(`已确认 ${item.id} 的澄清结论`)
        if (advanceNext && nextOpen) {
          openDrawer(nextOpen)
        } else if (res?.item) {
          hydrateDrawerState(res.item as ClarificationItem)
        }
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
    }

    const toggleStatus = async (item: ClarificationItem, nextStatus: 'open' | 'resolved'): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const res = await call(`/tp/api/clarifications/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: nextStatus,
            ...(typeof item.version === 'number' ? { expectedVersion: item.version } : {}),
          }),
        })
        await list.reload()
        setNotice(nextStatus === 'resolved' ? `已标记 ${item.id} 为已澄清` : `已重新打开 ${item.id}`)
        if (activeId === item.id && res?.item) hydrateDrawerState(res.item as ClarificationItem)
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
    }

    const saveEdit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!activeItem || !editTitle.trim()) return
      setBusy(true)
      setError(null)
      try {
        const cleanedOptions = editOptions
          .map((opt) => ({
            label: opt.label.trim(),
            ...(opt.description?.trim() ? { description: opt.description.trim() } : {}),
            ...(opt.recommended ? { recommended: true } : {}),
          }))
          .filter((opt) => opt.label.length > 0)
        const res = await call(`/tp/api/clarifications/${activeItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: editTitle.trim(),
            moduleId: editModuleId || null,
            background: editBackground.trim(),
            impact: editImpact.trim(),
            detail: editDetail.trim(),
            options: cleanedOptions,
            ...(typeof activeItem.version === 'number' ? { expectedVersion: activeItem.version } : {}),
          }),
        })
        await list.reload()
        if (res?.item) hydrateDrawerState(res.item as ClarificationItem)
        setEditMode(false)
        setNotice(`已更新 ${activeItem.id}`)
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
    }

    const deleteItem = async (item: ClarificationItem): Promise<void> => {
      const ok = await confirmDialog(`确认删除待澄清事项「${item.id} · ${item.title}」吗？删除后不可恢复。`, {
        title: '删除待澄清事项',
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/clarifications/${item.id}`, { method: 'DELETE' })
        if (activeId === item.id) setActiveId(null)
        setSelectedIds((prev) => prev.filter((id) => id !== item.id))
        setNotice(`已删除 ${item.id}`)
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const convertToRule = async (item: ClarificationItem): Promise<void> => {
      const summary =
        formatClarificationAnswerSummary(item) ||
        formatClarificationAnswerSummary({ selectedOption: pickedOption, answer: answerDraft })
      if (!summary) {
        setError('请先填写或确认澄清结论，再转为业务规则草稿。')
        return
      }
      setBusy(true)
      setError(null)
      try {
        const parsed = parseClarificationContent(item)
        const contentLines = [
          `澄清结论：${summary}`,
          parsed.background ? `问题背景：${parsed.background}` : '',
          parsed.impact ? `影响范围：${parsed.impact}` : '',
          `来源待澄清：${item.id}`,
        ].filter(Boolean)
        const res = await call('/tp/api/business-rules', {
          method: 'POST',
          body: JSON.stringify({
            title: item.title,
            moduleId: item.moduleId ?? null,
            content: contentLines.join('\n'),
          }),
        })
        const ruleId = res?.item?.id ?? ''
        setNotice(`已转为业务规则草稿 ${ruleId}，可在「业务规则」中查看与确认`)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const syncResolvedToAi = async (targets: ClarificationItem[]): Promise<void> => {
      const resolvedTargets = targets.filter((item) => item.status === 'resolved')
      if (resolvedTargets.length === 0) {
        setError('请先确认至少一条待澄清事项的结论，再同步给 AI。')
        return
      }
      const lines = resolvedTargets.map((item, idx) => {
        const modName = item.moduleId
          ? `${moduleNameMap.get(item.moduleId) ?? item.moduleId}（${item.moduleId}）`
          : '未关联模块'
        const conclusion = formatClarificationAnswerSummary(item) || '已标记已澄清'
        const parsed = parseClarificationContent(item)
        return [
          `${idx + 1}. **${item.id} · ${item.title}**`,
          `   - 所属模块：${modName}`,
          parsed.impact ? `   - 影响范围：${parsed.impact}` : '',
          `   - 人工确认结论：${conclusion}`,
        ]
          .filter(Boolean)
          .join('\n')
      })
      setBusy(true)
      setError(null)
      try {
        await startTestModeAiTask({
          title: `请根据以下 ${resolvedTargets.length} 条已确认的澄清结论，执行二阶段深挖补充生成（补齐业务规则、测试点与功能用例草稿）：`,
          skill: 'requirement-design',
          context: lines.join('\n'),
          instruction: [
            '请依据 `requirement-design` 技能执行以下二阶段闭环补充生成：',
            '1. 先通过 `tp query rules`、`tp query testpoints`、`tp query cases` 查阅受影响模块现有资产与结构化覆盖缺口，避免重复创建。',
            '2. 将每条已确认的澄清结论落为对应的业务规则草稿（或给出既有规则修订建议），并补充/更新受影响的测试点草稿（保持 `draft` 状态）。',
            '3. **逐模块执行二阶段深挖补充生成**：针对澄清解开的业务边界与第一轮未覆盖的结构化缺口，通过 `tp draft cases` 补充生成结构化功能用例草稿（`kind: "manual"`，关联对应 `moduleId`、`testPointId`，`tags` 含 `"二阶段补全"`，保留来源引用指向 `CLR-###`）。',
            '4. 按模块汇总本次二阶段新增的业务规则编号、测试点编号、功能用例编号及覆盖缺口收敛情况。',
          ].join('\n'),
        })
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const runBulkPatch = async (
      patch: { status?: 'open' | 'resolved'; moduleId?: string | null },
      successText: string,
    ): Promise<void> => {
      if (selectedIds.length === 0) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/clarifications/bulk', {
          method: 'PATCH',
          body: JSON.stringify({ ids: selectedIds, ...patch }),
        })
        setSelectedIds([])
        setBatchModuleId('')
        setNotice(successText)
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const pageIds = pagedClarifications.items.map((item) => item.id)
    const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id))
    const toggleAllOnPage = (checked: boolean): void => {
      setSelectedIds((prev) => {
        if (checked) return Array.from(new Set([...prev, ...pageIds]))
        const pageSet = new Set(pageIds)
        return prev.filter((id) => !pageSet.has(id))
      })
    }
    const toggleOne = (id: string, checked: boolean): void => {
      setSelectedIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((x) => x !== id)))
    }

    const activeFilterCount = [query.trim(), status, moduleFilter, genFilter ? 'gen' : ''].filter(Boolean).length
    const resolvedInFiltered = filtered.filter((item) => item.status === 'resolved')
    const selectedItems = items.filter((item) => selectedIds.includes(item.id))
    const selectedResolvedCount = selectedItems.filter((item) => item.status === 'resolved').length

    const renderOptionEditor = (
      opts: ClarificationOption[],
      setOpts: React.Dispatch<React.SetStateAction<ClarificationOption[]>>,
    ): JSX.Element =>
      h(
        'div',
        { className: 'tp-option-editor' },
        opts.map((opt, idx) =>
          h(
            'div',
            { key: idx, className: 'tp-option-editor-row' },
            h(
              'div',
              { className: 'tp-option-editor-top' },
              h('input', {
                className: 'tp-input',
                value: opt.label,
                placeholder: `候选方案 ${idx + 1}（简短标题）`,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                  setOpts((prev) => prev.map((row, i) => (i === idx ? { ...row, label: e.target.value } : row))),
              }),
              h(
                'label',
                { className: 'tp-check' },
                h('input', {
                  type: 'checkbox',
                  checked: Boolean(opt.recommended),
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                    setOpts((prev) =>
                      prev.map((row, i) => ({
                        ...row,
                        recommended: i === idx ? e.target.checked : e.target.checked ? false : row.recommended,
                      })),
                    ),
                }),
                '推荐',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  onClick: () => setOpts((prev) => prev.filter((_, i) => i !== idx)),
                },
                '移除',
              ),
            ),
            h('input', {
              className: 'tp-input',
              value: opt.description ?? '',
              placeholder: '方案说明（可选，例如影响或取舍）',
              onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                setOpts((prev) => prev.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row))),
            }),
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
              onClick: () => setOpts((prev) => [...prev, { label: '', description: '' }]),
            },
            '添加候选方案',
          ),
        ),
      )

    const activeParsed = activeItem ? parseClarificationContent(activeItem) : null
    const activeNextOpen = activeItem ? findNextOpenItem(activeItem.id) : null
    const activeResolvedSummary = activeItem ? formatClarificationAnswerSummary(activeItem) : ''

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      notice
        ? h(
            'div',
            { className: 'tp-callout tp-callout-success', role: 'status' },
            h('span', null, notice),
            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setNotice(null) }, '知道了'),
          )
        : null,
      h(GenerationBanner, {
        kind: 'clarification',
        activeFilter: genFilter,
        onFilter: (next) => {
          setGenFilter(next)
          if (next) {
            setQuery('')
            setStatus('')
            setModuleFilter('')
            setContextChip(null)
          }
        },
        onShowDrafts: () => setStatus('open'),
        onConfirmed: () => list.reload(),
      }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '待澄清事项', value: counts.total }),
        h(StatCard, { label: '待澄清', value: counts.open }),
        h(StatCard, { label: '已澄清', value: counts.total - counts.open }),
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
            `待澄清事项（${filtered.length}${filtered.length !== items.length ? ` / ${items.length}` : ''}）`,
          ),
          h(
            'div',
            { className: 'tp-toolbar' },
            resolvedInFiltered.length > 0
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    'data-testid': 'clarification-stage2-generate',
                    disabled: busy,
                    onClick: () => void syncResolvedToAi(resolvedInFiltered),
                  },
                  `二阶段补充生成（${resolvedInFiltered.length}）`,
                )
              : null,
            h(
              'button',
              { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => setCreateOpen(true) },
              '新建待澄清',
            ),
          ),
        ),
        h(
          FilterBar,
          {
            activeCount: activeFilterCount,
            onReset: () => {
              setQuery('')
              setStatus('')
              setModuleFilter('')
              setGenFilter(null)
              setContextChip(null)
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索编号、问题、模块或结论',
            'aria-label': '搜索待澄清事项',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: moduleFilter,
              'aria-label': '按功能模块筛选',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                setContextChip(null)
                setModuleFilter(e.target.value)
              },
            },
            h('option', { value: '' }, '全部模块'),
            h('option', { value: '__none__' }, '未关联模块'),
            ...moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`)),
          ),
          h(
            Select,
            {
              className: 'tp-select',
              value: status,
              'aria-label': '按状态筛选',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                setGenFilter(null)
                setStatus(e.target.value)
              },
            },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'open' }, '待澄清'),
            h('option', { value: 'resolved' }, '已澄清'),
          ),
          genFilter
            ? h(
                'span',
                { className: 'tp-filter-chip' },
                `仅看本轮${genFilter.mode === 'pending' ? '待确认' : genFilter.mode === 'confirmed' ? '已确认' : ''}（${filtered.length} 条）`,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-filter-chip-close',
                    'aria-label': '清除本轮筛选',
                    onClick: () => setGenFilter(null),
                  },
                  '×',
                ),
              )
            : null,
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
                      setStatus('')
                    },
                  },
                  '×',
                ),
              )
            : null,
        ),
        h(
          BatchBar,
          { selectedCount: selectedIds.length, onClear: () => setSelectedIds([]) },
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              disabled: busy,
              onClick: () => void runBulkPatch({ status: 'resolved' }, `已批量标记 ${selectedIds.length} 条为已澄清`),
            },
            '批量标记已澄清',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              disabled: busy,
              onClick: () => void runBulkPatch({ status: 'open' }, `已批量重新打开 ${selectedIds.length} 条`),
            },
            '批量重新打开',
          ),
          selectedResolvedCount > 0
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  disabled: busy,
                  onClick: () => void syncResolvedToAi(selectedItems),
                },
                `同步已选结论给 AI（${selectedResolvedCount}）`,
              )
            : null,
          h(
            Select,
            {
              className: 'tp-select',
              value: batchModuleId,
              'aria-label': '批量调整模块',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                const nextMod = e.target.value
                setBatchModuleId(nextMod)
                if (nextMod) {
                  void runBulkPatch(
                    { moduleId: nextMod === '__none__' ? null : nextMod },
                    `已调整 ${selectedIds.length} 条的所属模块`,
                  )
                }
              },
            },
            h('option', { value: '' }, '批量归属模块…'),
            h('option', { value: '__none__' }, '清除模块关联'),
            ...moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, mod.name)),
          ),
        ),
        filtered.length === 0
          ? h(Empty, {
              text: items.length === 0 ? '还没有待澄清事项。' : '没有匹配的待澄清事项。',
              hint: items.length === 0 ? '需求中有歧义或缺失信息时在这里登记，处理完成前相关用例保持草稿。' : undefined,
              action:
                items.length === 0
                  ? h(
                      'button',
                      { type: 'button', className: 'tp-btn', onClick: () => setCreateOpen(true) },
                      '新建待澄清',
                    )
                  : undefined,
            })
          : h(
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'functional-clarifications',
                sort,
                onSortChange: (next: SortState | null) => {
                  setSort(next)
                  pagedClarifications.setPage(1)
                },
                columns: [
                  {
                    label: '',
                    width: '4%',
                    align: 'center',
                    compact: true,
                    header: h('input', {
                      type: 'checkbox',
                      checked: allPageSelected,
                      'aria-label': '全选当前页',
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleAllOnPage(e.target.checked),
                    }),
                  },
                  {
                    label: '编号',
                    width: '11%',
                    align: 'left',
                    compact: true,
                    narrow: 'secondary',
                    sortable: true,
                    sortKey: 'id',
                  },
                  { label: '待澄清问题', width: '41%', align: 'left', narrow: 'primary' },
                  { label: '功能模块', width: '18%', align: 'left', narrow: 'secondary' },
                  {
                    label: '状态',
                    width: '10%',
                    align: 'center',
                    compact: true,
                    narrow: 'badge',
                    sortable: true,
                    sortKey: 'status',
                  },
                  { label: '操作', width: '16%', align: 'center' },
                ],
              },
              h(
                'tbody',
                null,
                pagedClarifications.items.map((item) => {
                  const parsed = parseClarificationContent(item)
                  const answerSummary = formatClarificationAnswerSummary(item)
                  const checked = selectedIds.includes(item.id)
                  return h(
                    'tr',
                    { key: item.id },
                    h(
                      'td',
                      null,
                      h('input', {
                        type: 'checkbox',
                        checked,
                        'aria-label': `选择 ${item.id}`,
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleOne(item.id, e.target.checked),
                      }),
                    ),
                    h('td', { className: 'tp-mono' }, item.id),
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
                            title: item.title,
                            onClick: () => openDrawer(item),
                          },
                          h('span', { className: 'tp-row-title-text' }, item.title),
                        ),
                        item.status === 'resolved' && answerSummary
                          ? h(
                              'div',
                              { className: 'tp-row-sub-line' },
                              h(
                                'span',
                                { className: 'tp-clar-summary-chip', title: answerSummary },
                                `结论：${answerSummary}`,
                              ),
                            )
                          : parsed.options.length > 0
                            ? h(
                                'div',
                                { className: 'tp-row-sub-line' },
                                h(
                                  'span',
                                  { className: 'tp-clar-opt-badge' },
                                  `${parsed.options.length} 个候选方案 · 点击确认`,
                                ),
                              )
                            : null,
                      ),
                    ),
                    h(
                      'td',
                      null,
                      h(EntityRef, {
                        id: item.moduleId,
                        name: item.moduleId ? moduleNameMap.get(item.moduleId) : null,
                        fallback: '未关联',
                        onClick: item.moduleId
                          ? () => {
                              setModuleFilter(item.moduleId ?? '')
                              setContextChip(`模块：${moduleNameMap.get(item.moduleId ?? '') ?? item.moduleId}`)
                            }
                          : undefined,
                      }),
                    ),
                    h('td', null, h(Badge, { status: item.status })),
                    h(
                      'td',
                      null,
                      h(RowActions, {
                        direct: [
                          {
                            label: item.status === 'open' ? '去确认' : '查看',
                            onClick: () => openDrawer(item),
                          },
                        ],
                        overflow: [
                          { label: '编辑问题', onClick: () => openDrawer(item, true) },
                          item.status === 'resolved'
                            ? { label: '转为业务规则草稿', onClick: () => void convertToRule(item), disabled: busy }
                            : null,
                          item.status === 'resolved'
                            ? { label: '同步结论给 AI', onClick: () => void syncResolvedToAi([item]), disabled: busy }
                            : null,
                          {
                            label: item.status === 'open' ? '直接标记已澄清' : '重新打开',
                            onClick: () => void toggleStatus(item, item.status === 'open' ? 'resolved' : 'open'),
                            disabled: busy,
                          },
                          { label: '删除', danger: true, onClick: () => void deleteItem(item), disabled: busy },
                        ],
                      }),
                    ),
                  )
                }),
              ),
            ),
        filtered.length > 0
          ? h(Pager, { page: pagedClarifications.page, total: filtered.length, onPage: pagedClarifications.setPage })
          : null,
      ),
      activeItem && activeParsed
        ? h(
            Drawer,
            {
              title: editMode ? `编辑待澄清 · ${activeItem.id}` : `${activeItem.id} · ${activeItem.title}`,
              subtitle: editMode
                ? '编辑问题描述与候选方案'
                : activeItem.moduleId
                  ? `所属模块：${moduleNameMap.get(activeItem.moduleId) ?? activeItem.moduleId}（${activeItem.moduleId}）`
                  : '未关联功能模块',
              wide: true,
              backdropDismiss: !editMode,
              dirty:
                editMode &&
                (editTitle !== activeItem.title ||
                  editBackground !== (activeItem.background ?? '') ||
                  editImpact !== (activeItem.impact ?? '') ||
                  editDetail !== (activeItem.detail ?? '')),
              headerExtra:
                !editMode && filtered.length > 1 && activeIndex >= 0
                  ? h(
                      'div',
                      { className: 'tp-drawer-nav' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          disabled: activeIndex <= 0,
                          onClick: () => openNeighbor(activeIndex - 1),
                        },
                        '上一条',
                      ),
                      h('span', { className: 'tp-drawer-nav-pos' }, `${activeIndex + 1} / ${filtered.length}`),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          disabled: activeIndex >= filtered.length - 1,
                          onClick: () => openNeighbor(activeIndex + 1),
                        },
                        '下一条',
                      ),
                    )
                  : null,
              onClose: () => {
                setActiveId(null)
                setEditMode(false)
              },
              footer: editMode
                ? h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h('button', { type: 'button', className: 'tp-btn', onClick: () => setEditMode(false) }, '取消编辑'),
                    h(
                      'button',
                      { type: 'submit', form: 'tp-clar-edit-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                      busy ? '保存中…' : '保存修改',
                    ),
                  )
                : h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      h(
                        'button',
                        { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setEditMode(true) },
                        '编辑问题',
                      ),
                      activeItem.status === 'resolved' || pickedOption.trim() || answerDraft.trim()
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              disabled: busy,
                              onClick: () => void convertToRule(activeItem),
                            },
                            '转为业务规则',
                          )
                        : null,
                      activeItem.status === 'resolved'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              disabled: busy,
                              onClick: () => void syncResolvedToAi([activeItem]),
                            },
                            '同步给 AI',
                          )
                        : null,
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm tp-btn-danger',
                          disabled: busy,
                          onClick: () => void deleteItem(activeItem),
                        },
                        '删除',
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      activeItem.status === 'open'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn',
                              disabled: busy,
                              onClick: () => void confirmClarification(activeItem, false),
                            },
                            busy ? '保存中…' : '确认已澄清',
                          )
                        : h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn',
                              disabled: busy,
                              onClick: () => void toggleStatus(activeItem, 'open'),
                            },
                            '重新打开',
                          ),
                      activeItem.status === 'open' && activeNextOpen
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-primary',
                              disabled: busy,
                              onClick: () => void confirmClarification(activeItem, true),
                            },
                            busy ? '保存中…' : '确认并下一条',
                          )
                        : activeItem.status === 'resolved'
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'tp-btn tp-btn-primary',
                                disabled: busy,
                                onClick: () => void confirmClarification(activeItem, false),
                              },
                              busy ? '保存中…' : '更新结论',
                            )
                          : null,
                    ),
                  ),
            },
            h(ErrorBanner, { error }),
            editMode
              ? h(
                  'form',
                  { id: 'tp-clar-edit-form', className: 'tp-stack', onSubmit: saveEdit },
                  h(
                    Field,
                    { label: '问题标题' },
                    h('input', {
                      className: 'tp-input',
                      value: editTitle,
                      required: true,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditTitle(e.target.value),
                    }),
                  ),
                  h(
                    Field,
                    { label: '所属功能模块' },
                    h(
                      Select,
                      {
                        className: 'tp-select',
                        value: editModuleId,
                        onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditModuleId(e.target.value),
                      },
                      h('option', { value: '' }, '未指定模块'),
                      ...moduleItems.map((mod) =>
                        h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`),
                      ),
                    ),
                  ),
                  h(
                    Field,
                    { label: '问题背景（为什么问）' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 3,
                      value: editBackground,
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditBackground(e.target.value),
                    }),
                  ),
                  h(
                    Field,
                    { label: '影响范围' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 2,
                      value: editImpact,
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditImpact(e.target.value),
                    }),
                  ),
                  h(Field, { label: '候选方案（供人工直接点选）' }, renderOptionEditor(editOptions, setEditOptions)),
                  h(
                    Field,
                    { label: '补充说明（可选）' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 2,
                      value: editDetail,
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditDetail(e.target.value),
                    }),
                  ),
                )
              : h(
                  'div',
                  { className: 'tp-stack' },
                  h(
                    'div',
                    { className: 'tp-drawer-meta-bar' },
                    h(Badge, { status: activeItem.status }),
                    h(EntityRef, {
                      id: activeItem.moduleId,
                      name: activeItem.moduleId ? moduleNameMap.get(activeItem.moduleId) : null,
                      fallback: '未关联模块',
                    }),
                    activeItem.updatedAt
                      ? h('span', null, `更新于 ${formatDate(activeItem.updatedAt, { withTime: true })}`)
                      : null,
                  ),
                  activeItem.status === 'resolved' && activeResolvedSummary
                    ? h(
                        'div',
                        { className: 'tp-clar-resolved-box' },
                        h('span', { className: 'tp-clar-resolved-title' }, '已确认结论'),
                        h('div', { className: 'tp-clar-resolved-val' }, activeResolvedSummary),
                      )
                    : null,
                  activeParsed.background
                    ? h(
                        DrawerSection,
                        { title: '问题背景（为什么问）' },
                        renderMarkdown(h, String(activeParsed.background ?? '')),
                      )
                    : null,
                  activeParsed.impact
                    ? h(DrawerSection, { title: '影响范围' }, renderMarkdown(h, String(activeParsed.impact ?? '')))
                    : null,
                  activeParsed.freeDetail
                    ? h(DrawerSection, { title: '补充说明' }, renderMarkdown(h, String(activeParsed.freeDetail ?? '')))
                    : null,
                  activeParsed.options.length > 0
                    ? h(
                        DrawerSection,
                        { title: '候选方案（点击选择）' },
                        h(
                          'div',
                          { className: 'tp-clar-option-list', role: 'radiogroup', 'aria-label': '候选方案' },
                          activeParsed.options.map((opt, idx) => {
                            const selected = pickedOption === opt.label
                            return h(
                              'button',
                              {
                                key: `${opt.label}-${idx}`,
                                type: 'button',
                                role: 'radio',
                                'aria-checked': selected,
                                className: `tp-clar-option${selected ? ' tp-clar-option-selected' : ''}`,
                                onClick: () => setPickedOption(selected ? '' : opt.label),
                              },
                              h(
                                'span',
                                { className: 'tp-clar-option-radio', 'aria-hidden': 'true' },
                                selected ? h('span', { className: 'tp-clar-option-radio-dot' }) : null,
                              ),
                              h(
                                'span',
                                { className: 'tp-clar-option-body' },
                                h(
                                  'span',
                                  { className: 'tp-clar-option-head' },
                                  h('span', { className: 'tp-clar-option-label' }, opt.label),
                                  opt.recommended ? h('span', { className: 'tp-clar-option-rec' }, '推荐') : null,
                                ),
                                opt.description
                                  ? h('span', { className: 'tp-clar-option-desc' }, opt.description)
                                  : null,
                              ),
                            )
                          }),
                        ),
                      )
                    : null,
                  h(
                    DrawerSection,
                    { title: activeParsed.options.length > 0 ? '补充说明 / 自定义结论（可选）' : '确认结论' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 3,
                      value: answerDraft,
                      placeholder:
                        activeParsed.options.length > 0
                          ? '若候选方案均不完全适用，可在此输入最终拍板结论或补充边界条件'
                          : '输入已确认的业务结论或处理规则',
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setAnswerDraft(e.target.value),
                    }),
                  ),
                ),
          )
        : null,
      createOpen
        ? h(
            Drawer,
            {
              title: '新建待澄清事项',
              wide: true,
              dirty: Boolean(newTitle.trim() || newBackground.trim() || newImpact.trim() || newOptions.length > 0),
              onClose: () => setCreateOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setCreateOpen(false) }, '取消'),
                h(
                  'button',
                  { type: 'submit', form: 'tp-clar-create-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                  busy ? '保存中…' : '保存',
                ),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'form',
              { id: 'tp-clar-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(
                Field,
                { label: '问题标题' },
                h('input', {
                  className: 'tp-input',
                  value: newTitle,
                  placeholder: '一句话说清待确认的歧义问题',
                  required: true,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setNewTitle(e.target.value),
                }),
              ),
              h(
                Field,
                { label: '所属功能模块' },
                h(
                  Select,
                  {
                    className: 'tp-select',
                    value: newModuleId,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setNewModuleId(e.target.value),
                  },
                  h('option', { value: '' }, '未指定模块'),
                  ...moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`)),
                ),
              ),
              h(
                Field,
                { label: '问题背景（为什么问）' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 3,
                  value: newBackground,
                  placeholder: '简述需求文档中未明确或存在冲突的点',
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setNewBackground(e.target.value),
                }),
              ),
              h(
                Field,
                { label: '影响范围' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 2,
                  value: newImpact,
                  placeholder: '说明该问题会影响哪些业务规则、接口或测试场景',
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setNewImpact(e.target.value),
                }),
              ),
              h(
                Field,
                { label: '候选方案（可选，便于评审时直接点选）' },
                renderOptionEditor(newOptions, setNewOptions),
              ),
            ),
          )
        : null,
    )
  }

  /** 覆盖审计：按功能模块聚合业务规则/测试点/用例，列出缺口（只读派生）。 */

  return { ClarificationsPage, CoverageAuditPage, RequirementCoveragePage, TraceabilityPage }
}
