/**
 * 待澄清、覆盖审计、需求覆盖与追溯矩阵视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { renderMarkdown } from '../../ui/markdown.js'
import {
  FUNCTIONAL_ACTIONS,
  type CaseItem,
  type FunctionModuleItem,
  type BusinessRuleItem,
  type ClarificationItem,
  type ClarificationOption,
  type FunctionalFilterPayload,
  type TpItem,
} from './types.js'
import { createGenerationBanner, GENERATION_META, type GenerationFilterState } from '../../summary.js'
import { formatClarificationAnswerSummary, parseClarificationContent } from '../../../shared/clarification.js'
import { formatPercent, toErrorMessage } from '../../../shared/utils.js'

export function createQualitySection(kit: ClientKit) {
  const {
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    usePageMemory,
    requestPageAction,
    startTestModeAiTask,
    showToast,
    confirmDialog,
    formatDate,
    Badge,
    Select,
    Seg,
    FilterBar,
    BatchBar,
    RowActions,
    EntityRef,
    NavButton,
    QuickLinks,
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

  function ClarificationsPage(): JSX.Element {
    const list = useLoad<{ items: ClarificationItem[]; counts: { total: number; open: number } }>(() => call('/tp/api/clarifications'), [])
    const modules = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = usePageMemory('clarifications:query', '')
    const [status, setStatus] = usePageMemory('clarifications:status', '')
    const [moduleFilter, setModuleFilter] = usePageMemory('clarifications:module', '')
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
        const modName = item.moduleId ? moduleNameMap.get(item.moduleId) ?? '' : ''
        const parsed = parseClarificationContent(item)
        const optText = parsed.options.map((o) => `${o.label} ${o.description ?? ''}`).join(' ')
        const haystack = [item.id, item.title, item.moduleId ?? '', modName, item.detail ?? '', parsed.background, parsed.impact, optText, item.selectedOption ?? '', item.answer ?? '']
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(keyword)) return false
      }
      return true
    })
    const pagedClarifications = usePaged(filtered)

    // 列表变化时清理无效勾选
    useEffect(() => {
      const validIds = new Set(items.map((item) => item.id))
      setSelectedIds((prev) => prev.filter((id) => validIds.has(id)))
    }, [items.length])

    const activeItem = activeId ? items.find((item) => item.id === activeId) ?? null : null
    const activeIndex = activeItem ? filtered.findIndex((item) => item.id === activeItem.id) : -1

    const hydrateDrawerState = (item: ClarificationItem): void => {
      const parsed = parseClarificationContent(item)
      const defaultOpt = item.selectedOption ?? (item.status === 'open' ? parsed.options.find((o) => o.recommended)?.label ?? '' : '')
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
      const summary = formatClarificationAnswerSummary(item) || formatClarificationAnswerSummary({ selectedOption: pickedOption, answer: answerDraft })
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
        const modName = item.moduleId ? `${moduleNameMap.get(item.moduleId) ?? item.moduleId}（${item.moduleId}）` : '未关联模块'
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
          title: `请根据以下 ${resolvedTargets.length} 条已确认的澄清结论，增量更新业务规则与测试点草稿：`,
          skill: 'requirement-design',
          context: lines.join('\n'),
          instruction: [
            '请依据 `requirement-design` 技能执行以下闭环更新：',
            '1. 先查阅受影响模块现有的业务规则与测试点，避免重复创建。',
            '2. 将每条已确认的澄清结论落为对应的业务规则草稿（或给出既有规则修订建议），并补充/更新受影响的测试点草稿（保持 `draft` 状态）。',
            '3. 汇报本次新增或建议调整的规则编号、测试点编号及受影响用例范围。',
          ].join('\n'),
        })
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const runBulkPatch = async (patch: { status?: 'open' | 'resolved'; moduleId?: string | null }, successText: string): Promise<void> => {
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
            '+ 添加候选方案',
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
          h('h3', null, `待澄清事项（${filtered.length}${filtered.length !== items.length ? ` / ${items.length}` : ''}）`),
          h(
            'div',
            { className: 'tp-toolbar' },
            resolvedInFiltered.length > 0
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: busy,
                    onClick: () => void syncResolvedToAi(resolvedInFiltered),
                  },
                  `同步结论给 AI（${resolvedInFiltered.length}）`,
                )
              : null,
            h('button', { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => setCreateOpen(true) }, '新建待澄清'),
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
                h('button', { type: 'button', className: 'tp-filter-chip-close', 'aria-label': '清除本轮筛选', onClick: () => setGenFilter(null) }, '×'),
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
                  void runBulkPatch({ moduleId: nextMod === '__none__' ? null : nextMod }, `已调整 ${selectedIds.length} 条的所属模块`)
                }
              },
            },
            h('option', { value: '' }, '批量归属模块…'),
            h('option', { value: '__none__' }, '清除模块关联'),
            ...moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, mod.name)),
          ),
        ),
        filtered.length === 0
          ? h(Empty, { text: items.length === 0 ? '还没有待澄清事项。' : '没有匹配的待澄清事项。', hint: items.length === 0 ? '需求中有歧义或缺失信息时在这里登记，处理完成前相关用例保持草稿。' : undefined, action: items.length === 0 ? h('button', { type: 'button', className: 'tp-btn', onClick: () => setCreateOpen(true) }, '新建待澄清') : undefined })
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
                      checked: allPageSelected,
                      'aria-label': '全选当前页',
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleAllOnPage(e.target.checked),
                    }),
                  ),
                  h('th', { style: { width: 100 }, 'data-tp-narrow': 'secondary' }, '编号'),
                  h('th', { 'data-tp-narrow': 'primary' }, '待澄清问题'),
                  h('th', { style: { width: 180 }, 'data-tp-narrow': 'secondary' }, '功能模块'),
                  h('th', { style: { width: 92 }, 'data-tp-narrow': 'badge' }, '状态'),
                  h('th', { style: { width: 160 } }, '操作'),
                ),
              ),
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
                          ? h('div', { className: 'tp-row-sub-line' }, h('span', { className: 'tp-clar-summary-chip', title: answerSummary }, `结论：${answerSummary}`))
                          : parsed.options.length > 0
                            ? h('div', { className: 'tp-row-sub-line' }, h('span', { className: 'tp-clar-opt-badge' }, `${parsed.options.length} 个候选方案 · 点击确认`))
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
        filtered.length > 0 ? h(Pager, { page: pagedClarifications.page, total: filtered.length, onPage: pagedClarifications.setPage }) : null,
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
              dirty: editMode && (editTitle !== activeItem.title || editBackground !== (activeItem.background ?? '') || editImpact !== (activeItem.impact ?? '') || editDetail !== (activeItem.detail ?? '')),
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
                    h('button', { type: 'submit', form: 'tp-clar-edit-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存修改'),
                  )
                : h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setEditMode(true) }, '编辑问题'),
                      activeItem.status === 'resolved' || pickedOption.trim() || answerDraft.trim()
                        ? h(
                            'button',
                            { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void convertToRule(activeItem) },
                            '转为业务规则',
                          )
                        : null,
                      activeItem.status === 'resolved'
                        ? h(
                            'button',
                            { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void syncResolvedToAi([activeItem]) },
                            '同步给 AI',
                          )
                        : null,
                      h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: busy, onClick: () => void deleteItem(activeItem) }, '删除'),
                    ),
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      activeItem.status === 'open'
                        ? h(
                            'button',
                            { type: 'button', className: 'tp-btn', disabled: busy, onClick: () => void confirmClarification(activeItem, false) },
                            busy ? '保存中…' : '确认已澄清',
                          )
                        : h(
                            'button',
                            { type: 'button', className: 'tp-btn', disabled: busy, onClick: () => void toggleStatus(activeItem, 'open') },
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
                      ...moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`)),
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
                    activeItem.updatedAt ? h('span', null, `更新于 ${formatDate(activeItem.updatedAt, { withTime: true })}`) : null,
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
                    ? h(DrawerSection, { title: '问题背景（为什么问）' }, renderMarkdown(h, String(activeParsed.background ?? '')))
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
                                opt.description ? h('span', { className: 'tp-clar-option-desc' }, opt.description) : null,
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
                      placeholder: activeParsed.options.length > 0 ? '若候选方案均不完全适用，可在此输入最终拍板结论或补充边界条件' : '输入已确认的业务结论或处理规则',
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
                h('button', { type: 'submit', form: 'tp-clar-create-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存'),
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
              h(Field, { label: '候选方案（可选，便于评审时直接点选）' }, renderOptionEditor(newOptions, setNewOptions)),
            ),
          )
        : null,
    )
  }

  /** 覆盖审计：按功能模块聚合业务规则/测试点/用例，列出缺口（只读派生）。 */
  function CoverageAuditPage(): JSX.Element {
    const modules = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const rules = useLoad<{ items: BusinessRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const testpoints = useLoad<{ items: TpItem[] }>(() => call('/tp/api/testpoints'), [])
    const cases = useLoad<{ items: CaseItem[] }>(() => call('/tp/api/cases'), [])
    const moduleItems = modules.data?.items ?? []
    const ruleItems = rules.data?.items ?? []
    const tpItems = testpoints.data?.items ?? []
    const caseItems = cases.data?.items ?? []
    const ruleByModule = new Map<string, number>()
    for (const rule of ruleItems) if (rule.moduleId) ruleByModule.set(rule.moduleId, (ruleByModule.get(rule.moduleId) ?? 0) + 1)
    const caseByModule = new Map<string, CaseItem[]>()
    for (const item of caseItems) {
      if (!item.moduleId) continue
      caseByModule.set(item.moduleId, [...(caseByModule.get(item.moduleId) ?? []), item])
    }
    const rulesWithoutCase = ruleItems.filter((rule) => {
      const moduleCases = rule.moduleId ? caseByModule.get(rule.moduleId) ?? [] : []
      return moduleCases.length === 0
    })
    const pendingCases = caseItems.filter((item) => item.status === 'draft')
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: modules.error ?? rules.error ?? testpoints.error ?? cases.error }),
      h(QuickLinks, {
        hint: '审计只读：缺口按模块汇总，补规则/测试点/用例请到对应页面。',
        links: [
          { label: '去功能模块', moduleId: 'testsuite', pageId: 'function-modules' },
          { label: '去业务规则', moduleId: 'testsuite', pageId: 'business-rules' },
          { label: '去测试点', moduleId: 'testsuite', pageId: 'testpoints' },
          { label: '去测试用例', moduleId: 'testsuite', pageId: 'cases' },
        ],
      }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '业务规则', value: ruleItems.length }),
        h(StatCard, { label: '测试点', value: tpItems.length }),
        h(StatCard, { label: '测试用例', value: caseItems.length }),
        h(StatCard, { label: '草稿用例', value: pendingCases.length }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '模块覆盖')),
        moduleItems.length === 0
          ? h(Empty, { text: '暂无功能模块' })
          : h(
              'table',
              // 覆盖审计只有四列，且每列都参与缺口判断，窄屏下不折叠。
              { className: 'tp-table', 'data-tp-no-fold': true },
              h('thead', null, h('tr', null, h('th', null, '功能模块'), h('th', null, '业务规则'), h('th', null, '测试用例'), h('th', null, '覆盖状态'))),
              h(
                'tbody',
                null,
                moduleItems.map((mod) => {
                  const ruleCount = ruleByModule.get(mod.id) ?? 0
                  const moduleCases = caseByModule.get(mod.id) ?? []
                  const state = ruleCount === 0 ? '待补规则' : moduleCases.length === 0 ? '待补用例' : '已覆盖'
                  return h(
                    'tr',
                    { key: mod.id },
                    h('td', null, h('span', { className: 'tp-mono' }, mod.id), h('span', { className: 'tp-hint', style: { marginLeft: 6 } }, mod.name)),
                    h('td', { className: 'tp-mono' }, ruleCount),
                    h('td', { className: 'tp-mono' }, moduleCases.length),
                    h('td', null, h('span', { className: state === '已覆盖' ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-amber' }, state)),
                  )
                }),
              ),
            ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, `缺口清单（${rulesWithoutCase.length}）`)),
        ruleItems.length === 0
          ? h(Empty, { text: '暂无业务规则', hint: '先新建或整理业务规则，系统将自动计算覆盖缺口。', action: h(NavButton, { moduleId: 'testsuite', pageId: 'business-rules', size: 'sm' }, '去业务规则') })
          : rulesWithoutCase.length === 0
          ? h('div', { className: 'tp-positive-state' }, h('span', { className: 'tp-pill tp-pill-green' }, '无缺口'), h('span', { className: 'tp-hint' }, '当前所有业务规则都有用例覆盖；新增规则或调整用例后这里会自动更新。'))
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '规则'), h('th', null, '功能模块'), h('th', null, '状态'))),
              h(
                'tbody',
                null,
                rulesWithoutCase.slice(0, 20).map((rule) =>
                  h(
                    'tr',
                    { key: rule.id },
                    h('td', null, h('span', { className: 'tp-mono' }, rule.id), h('span', { className: 'tp-hint', style: { marginLeft: 6 } }, rule.title)),
                    h('td', { className: 'tp-mono' }, rule.moduleId ?? '—'),
                    h('td', null, h(Badge, { status: rule.status })),
                  ),
                ),
              ),
            ),
      ),
    )
  }

  /** 数据与知识库：展示已导入的项目文档（只读索引）。 */
  function RequirementCoveragePage(): JSX.Element {
    const data = useLoad<{
      summary: { docs: number; docsWithTestPoints: number; rules: number; coveredRules: number; rulesWithCases?: number; testPoints: number; coveredTestPoints: number; cases: number }
      modules: Array<{ moduleId: string; name: string; rules: number; testPoints: number; coveredTestPoints: number; cases: number; confirmedCases: number }>
    }>(() => call('/tp/api/coverage/requirements'), [])
    const summary = data.data?.summary
    const percent = (current: number, total: number): string => formatPercent(total > 0 ? current / total : null)
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: data.error }),
      summary
        ? h(
            'div',
            { className: 'tp-grid' },
            h(StatCard, { label: '文档覆盖', value: `${summary.docsWithTestPoints}/${summary.docs}` }),
            h(StatCard, { label: '规则已拆测试点', value: `${summary.coveredRules}/${summary.rules}` }),
            h(StatCard, { label: '规则已覆盖用例', value: `${summary.rulesWithCases ?? 0}/${summary.rules}` }),
            h(StatCard, { label: '测试点覆盖', value: `${summary.coveredTestPoints}/${summary.testPoints}` }),
            h(StatCard, { label: '用例总数', value: summary.cases }),
          )
        : null,
      h(QuickLinks, {
        hint: '覆盖率为只读派生：通过给业务规则/测试点补测试用例提升。',
        links: [
          { label: '去功能模块', moduleId: 'testsuite', pageId: 'function-modules' },
          { label: '去测试点', moduleId: 'testsuite', pageId: 'testpoints' },
          { label: '去测试用例', moduleId: 'testsuite', pageId: 'cases' },
        ],
      }),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '模块覆盖明细'),
          h(
            'div',
            { className: 'tp-toolbar-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary tp-btn-sm',
                onClick: () => {
                  const gaps = (data.data?.modules ?? [])
                    .filter((m) => m.rules === 0 || m.testPoints === 0 || m.coveredTestPoints < m.testPoints)
                    .map((m) => `${m.moduleId} ${m.name}（规则 ${m.rules}，测试点 ${m.coveredTestPoints}/${m.testPoints}，用例 ${m.cases}）`)
                  void startTestModeAiTask({
                    title: '请补全当前项目的需求覆盖缺口（生成测试点与用例草稿）：',
                    skill: 'requirement-design',
                    instruction:
                      '请依据 `requirement-design` 技能补全下方模块的覆盖缺口：\n1. 先执行 `tp query case-specs --status confirmed`、`tp query rules` 与 `tp query testpoints` 对齐生效规范并去重。\n2. 通过 `tp draft testpoints --stdin` / `tp draft cases --stdin` 为未覆盖的业务规则与测试点生成草稿（全部保持 draft）。\n3. 汇报新增编号与待澄清边界。',
                    context: gaps.length > 0 ? `- 待补全模块（${gaps.length} 个）：\n${gaps.map((g) => `  - ${g}`).join('\n')}` : '- 请扫描当前工作区全部功能模块与业务规则，补全缺失的测试点与用例草稿。',
                  })
                },
              },
              'AI 补全缺口',
            ),
          ),
        ),
        (data.data?.modules ?? []).length === 0
          ? h(Empty, {
              text: '暂无功能模块覆盖明细',
              hint: '先在「功能模块」中维护功能模块，或点击右上角「AI 补全缺口」生成业务规则、测试点与用例草稿。',
            })
          : h(
              TableFrame,
              {
                tableId: 'trace-req-coverage',
                className: 'tp-table',
                columns: [
                  { label: '功能模块', width: '28%' },
                  { label: '业务规则', width: '12%', compact: true, align: 'center' },
                  { label: '测试点', width: '12%', compact: true, align: 'center' },
                  { label: '已覆盖', width: '12%', compact: true, align: 'center' },
                  { label: '覆盖率', width: '14%', compact: true, align: 'center' },
                  { label: '用例数', width: '22%', align: 'right' },
                ],
              },
              h(
                'tbody',
                null,
                (data.data?.modules ?? []).map((mod) =>
                  h(
                    'tr',
                    { key: mod.moduleId },
                    h('td', null, h(EntityRef, { id: mod.moduleId, name: mod.name })),
                    h('td', { style: { textAlign: 'center' } }, mod.rules),
                    h('td', { style: { textAlign: 'center' } }, mod.testPoints),
                    h('td', { style: { textAlign: 'center' } }, mod.coveredTestPoints),
                    h('td', { style: { textAlign: 'center' } }, percent(mod.coveredTestPoints, mod.testPoints)),
                    h('td', { style: { textAlign: 'right' } }, `${mod.cases}（已就绪 ${mod.confirmedCases}）`),
                  ),
                ),
              ),
            ),
      ),
    )
  }

  // ---------------------------------------------------------------------
  // 追溯矩阵（v1.16）：需求文档 → 功能模块 → 规则 / 测试点 → 用例 的只读追溯视图
  // ---------------------------------------------------------------------

  interface TraceDocItem {
    id: string
    title: string
    status: string
  }

  interface TraceModuleItem {
    id: string
    name: string
    status: string
  }

  interface TraceRuleItem {
    id: string
    moduleId: string | null
    title: string
    status: string
  }

  interface TracePointItem {
    id: string
    title: string
    moduleId: string | null
    docId?: string | null
    category: string
    priority: string
    status: string
  }

  interface TraceCaseItem {
    id: string
    title: string
    moduleId: string | null
    testPointId?: string | null
    interfaceId?: string | null
    scenarioId?: string | null
    status: string
    priority: string
    pendingUpdate?: boolean
    aggregatedStatus?: 'passed' | 'failed' | 'incomplete' | 'unlinked'
    linkedScriptSummaries?: Array<{
      kind: 'scenario' | 'web' | 'app'
      id: string
      status: string
      syncStatus: string
      latestRunStatus: string | null
      triageConclusion: string | null
    }>
  }

  interface TraceMatrixRow {
    key: string
    id: string
    name: string
    docs: string[]
    rules: number
    points: number
    cases: number
    linkedPoints: number
    stateKey: 'complete' | 'partial' | 'missing' | 'no-design'
    stateLabel: string
  }

  /** 追溯矩阵：4 标签页整合模块矩阵、用例追溯、模块覆盖审计与需求覆盖率（含 AI 补全缺口）。 */
  function TraceabilityPage(): JSX.Element {
    const [tab, setTab] = usePageMemory<'matrix' | 'cases' | 'audit' | 'coverage'>('traceability:tab', 'matrix')
    const [moduleFilter, setModuleFilter] = usePageMemory('traceability:module', '')
    const [stateFilter, setStateFilter] = usePageMemory('traceability:state', '')
    const [query, setQuery] = usePageMemory('traceability:query', '')
    const modules = useLoad<{ items: TraceModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const rules = useLoad<{ items: TraceRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const points = useLoad<{ items: TracePointItem[] }>(() => call('/tp/api/testpoints?limit=1000'), [])
    const cases = useLoad<{ items: TraceCaseItem[] }>(() => call('/tp/api/cases?limit=1000'), [])
    const docs = useLoad<{ items: TraceDocItem[] }>(() => call('/tp/api/docs'), [])
    const error = modules.error ?? rules.error ?? points.error ?? cases.error ?? docs.error

    const moduleList = modules.data?.items ?? []
    const ruleList = rules.data?.items ?? []
    const pointList = points.data?.items ?? []
    const caseList = cases.data?.items ?? []
    const docMap = new Map((docs.data?.items ?? []).map((doc) => [doc.id, doc]))
    const pointMap = new Map(pointList.map((point) => [point.id, point]))
    const moduleMap = new Map(moduleList.map((mod) => [mod.id, mod.name]))
    const casesByPoint = new Map<string, TraceCaseItem[]>()
    for (const item of caseList) {
      if (!item.testPointId) continue
      const bucket = casesByPoint.get(item.testPointId) ?? []
      bucket.push(item)
      casesByPoint.set(item.testPointId, bucket)
    }
    const moduleIdOfCase = (item: TraceCaseItem): string => item.moduleId ?? (item.testPointId ? pointMap.get(item.testPointId)?.moduleId ?? '' : '')
    const groupBy = <T,>(list: T[], key: (item: T) => string): Map<string, T[]> => {
      const map = new Map<string, T[]>()
      for (const item of list) {
        const groupKey = key(item)
        const bucket = map.get(groupKey) ?? []
        bucket.push(item)
        map.set(groupKey, bucket)
      }
      return map
    }
    const pointsByModule = groupBy(pointList, (point) => point.moduleId ?? '')
    const rulesByModule = groupBy(ruleList, (rule) => rule.moduleId ?? '')
    const casesByModule = groupBy(caseList, moduleIdOfCase)
    const stateOf = (pointCount: number, linkedPoints: number, ruleCount: number): { key: TraceMatrixRow['stateKey']; label: string } => {
      if (pointCount === 0) return ruleCount > 0 ? { key: 'missing', label: '缺测试点' } : { key: 'no-design', label: '无测试设计' }
      if (linkedPoints === 0) return { key: 'missing', label: '缺用例' }
      if (linkedPoints >= pointCount) return { key: 'complete', label: '完整' }
      return { key: 'partial', label: '部分' }
    }
    const buildRow = (key: string, id: string, name: string): TraceMatrixRow => {
      const modulePoints = pointsByModule.get(key) ?? []
      const moduleRules = rulesByModule.get(key) ?? []
      const moduleCases = casesByModule.get(key) ?? []
      const docIds = Array.from(new Set(modulePoints.map((point) => point.docId).filter((docId): docId is string => Boolean(docId))))
      const linkedPoints = modulePoints.filter((point) => (casesByPoint.get(point.id)?.length ?? 0) > 0).length
      const state = stateOf(modulePoints.length, linkedPoints, moduleRules.length)
      return {
        key,
        id,
        name,
        docs: docIds.map((docId) => docMap.get(docId)?.title ?? docId),
        rules: moduleRules.length,
        points: modulePoints.length,
        cases: moduleCases.length,
        linkedPoints,
        stateKey: state.key,
        stateLabel: state.label,
      }
    }
    const rows: TraceMatrixRow[] = moduleList.map((mod) => buildRow(mod.id, mod.id, mod.name))
    const unassigned = buildRow('', '—', '未指定模块')
    if (unassigned.rules + unassigned.points + unassigned.cases > 0) rows.push(unassigned)
    const filteredRows = rows.filter((row) => {
      if (moduleFilter && row.key !== moduleFilter) return false
      if (stateFilter && row.stateKey !== stateFilter) return false
      if (!query.trim()) return true
      const text = `${row.id} ${row.name} ${row.docs.join(' ')}`.toLowerCase()
      return text.includes(query.trim().toLowerCase())
    })
    const totalPoints = rows.reduce((sum, row) => sum + row.points, 0)
    const linkedTotal = rows.reduce((sum, row) => sum + row.linkedPoints, 0)
    const modulesWithoutDesign = rows.filter((row) => row.key && row.points === 0).length
    const casesWithPoint = caseList.filter((item) => Boolean(item.testPointId)).length
    const caseCoverage = formatPercent(caseList.length > 0 ? casesWithPoint / caseList.length : null)
    const filteredCases = caseList.filter((item) => {
      const moduleId = moduleIdOfCase(item)
      if (moduleFilter && moduleId !== moduleFilter) return false
      if (!query.trim()) return true
      const moduleName = moduleMap.get(moduleId) ?? ''
      const pointTitle = item.testPointId ? pointMap.get(item.testPointId)?.title ?? '' : ''
      const text = `${item.id} ${item.title} ${moduleId} ${moduleName} ${pointTitle}`.toLowerCase()
      return text.includes(query.trim().toLowerCase())
    })
    const pagedTraceCases = usePaged(filteredCases)
    const barWidth = (current: number, total: number): number => (total > 0 ? Math.min(100, (current / total) * 100) : 0)
    const stateClass: Record<TraceMatrixRow['stateKey'], string> = {
      complete: 'tp-badge tp-badge-confirmed',
      partial: 'tp-badge tp-badge-running',
      missing: 'tp-badge tp-badge-draft',
      'no-design': 'tp-badge tp-badge-deprecated',
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error }),
      h(
        'div',
        { className: 'tp-toolbar tp-toolbar-spread' },
        h(Seg, {
          value: tab,
          items: [
            { value: 'matrix', label: '模块矩阵' },
            { value: 'cases', label: '用例追溯' },
            { value: 'audit', label: '覆盖审计' },
            { value: 'coverage', label: '需求覆盖率' },
          ],
          onChange: (next: string) => setTab(next as 'matrix' | 'cases' | 'audit' | 'coverage'),
        }),
      ),
      tab === 'audit'
        ? h(CoverageAuditPage, null)
        : tab === 'coverage'
          ? h(RequirementCoveragePage, null)
          : h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-trace-summary' },
                h(StatCard, { label: '功能模块', value: moduleList.length }),
                h(StatCard, { label: '测试点关联用例', value: `${linkedTotal}/${totalPoints}` }),
                h(StatCard, { label: '缺测试设计模块', value: modulesWithoutDesign }),
                h(StatCard, { label: '用例关联测试点', value: caseCoverage, hint: `${casesWithPoint}/${caseList.length} 条用例带测试点` }),
              ),
              h(
                'div',
                { className: 'tp-panel' },
                h(
                  'div',
                  { className: 'tp-panel-head' },
                  h('h3', null, '追溯矩阵'),
                ),
                h(
                  FilterBar,
                  {
                    activeCount: [moduleFilter, stateFilter, query.trim()].filter(Boolean).length,
                    onReset: () => {
                      setModuleFilter('')
                      setStateFilter('')
                      setQuery('')
                    },
                  },
                  h('input', {
                    className: 'tp-input tp-filter-search',
                    value: query,
                    placeholder: tab === 'matrix' ? '搜索模块或文档…' : '搜索用例或测试点…',
                    'aria-label': '搜索追溯对象',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
                  }),
                  h(
                    Select,
                    { className: 'tp-select', value: moduleFilter, 'aria-label': '按功能模块筛选', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value) },
                    h('option', { value: '' }, '全部模块'),
                    ...moduleList.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`)),
                  ),
                  tab === 'matrix'
                    ? h(
                        Select,
                        { className: 'tp-select', value: stateFilter, 'aria-label': '按追溯状态筛选', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStateFilter(event.target.value) },
                        h('option', { value: '' }, '全部追溯状态'),
                        h('option', { value: 'complete' }, '完整'),
                        h('option', { value: 'partial' }, '部分'),
                        h('option', { value: 'missing' }, '缺测试点/用例'),
                        h('option', { value: 'no-design' }, '无测试设计'),
                      )
                    : null,
                ),
                tab === 'matrix'
                  ? filteredRows.length === 0
                    ? h(Empty, { text: '暂无符合筛选条件的追溯数据', hint: '先新建功能模块与测试点，或在「功能模块」「测试点」页补齐。', action: h(NavButton, { moduleId: 'testsuite', pageId: 'function-modules', size: 'sm' }, '去功能模块') })
                    : h(
                        TableFrame,
                        {
                          tableId: 'traceability-matrix',
                          className: 'tp-table',
                          columns: [
                            { label: '功能模块' },
                            { label: '来源文档', optional: true },
                            { label: '业务规则' },
                            { label: '测试点' },
                            { label: '测试用例' },
                            { label: '测试点→用例' },
                            { label: '追溯状态', compact: true },
                            { label: '操作' },
                          ],
                        },
                        h(
                          'tbody',
                          null,
                          filteredRows.map((row) =>
                            h(
                              'tr',
                              { key: row.key || '__unassigned', className: row.key ? undefined : 'tp-trace-unattributed' },
                              h('td', null, h(EntityRef, { id: row.key || null, name: row.name })),
                              h('td', { className: 'tp-trace-docs', title: row.docs.join('、') }, row.docs.length > 0 ? `${row.docs.length} 份 · ${row.docs.slice(0, 2).join('、')}${row.docs.length > 2 ? '…' : ''}` : '—'),
                              h('td', { className: 'tp-mono' }, String(row.rules)),
                              h('td', { className: 'tp-mono' }, String(row.points)),
                              h('td', { className: 'tp-mono' }, String(row.cases)),
                              h('td', null, h('div', { className: 'tp-trace-bar' }, h('div', { className: 'tp-trace-bar-track' }, h('div', { className: 'tp-trace-bar-fill', style: { width: `${barWidth(row.linkedPoints, row.points)}%` } })), h('span', { className: 'tp-hint' }, `${row.linkedPoints}/${row.points}`))),
                              h('td', null, h('span', { className: stateClass[row.stateKey] }, row.stateLabel)),
                              h(
                                'td',
                                null,
                                h(RowActions, {
                                  direct: [
                                    {
                                      label: '测试点',
                                      onClick: () =>
                                        requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, {
                                          moduleId: row.key || '__none__',
                                          label: `模块：${row.name}`,
                                        }),
                                    },
                                    {
                                      label: '用例',
                                      onClick: () =>
                                        requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
                                          moduleId: row.key || '__none__',
                                          label: `模块：${row.name}`,
                                        }),
                                    },
                                  ],
                                }),
                              ),
                            ),
                          ),
                        ),
                      )
                  : filteredCases.length === 0
                    ? h(Empty, { text: '暂无可追溯的测试用例', hint: '在「测试用例」页新建用例并关联测试点后，将自动展示追溯关系。', action: h(NavButton, { moduleId: 'testsuite', pageId: 'cases', size: 'sm' }, '去测试用例') })
                    : h(
                        TableFrame,
                        {
                          tableId: 'traceability-cases',
                          className: 'tp-table',
                          columns: [
                            { label: '用例编号', compact: true },
                            { label: '用例标题' },
                            { label: '功能模块' },
                            { label: '关联测试点' },
                            { label: '关联接口', optional: true },
                            { label: '关联自动化', optional: true },
                            { label: '优先级', compact: true },
                            { label: '聚合与状态', compact: true },
                            { label: '操作' },
                          ],
                        },
                        h(
                          'tbody',
                          null,
                          pagedTraceCases.items.map((item) => {
                            const modId = moduleIdOfCase(item)
                            const tpInfo = item.testPointId ? pointMap.get(item.testPointId) : null
                            return h(
                              'tr',
                              { key: item.id },
                              h('td', { className: 'tp-mono tp-nowrap' }, item.id),
                              h(
                                'td',
                                null,
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-row-title-btn',
                                    title: item.title,
                                    onClick: () => requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, { openId: item.id }),
                                  },
                                  h('span', { className: 'tp-row-title-text' }, item.title),
                                ),
                              ),
                              h('td', null, h(EntityRef, { id: modId || null, name: modId ? moduleMap.get(modId) : null, fallback: '未归属' })),
                              h(
                                'td',
                                null,
                                h(EntityRef, {
                                  id: item.testPointId,
                                  name: tpInfo?.title ?? null,
                                  onClick: item.testPointId
                                    ? () => requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, { openId: item.testPointId ?? undefined })
                                    : undefined,
                                }),
                              ),
                              h('td', { className: 'tp-mono tp-nowrap' }, item.interfaceId ?? '—'),
                              h(
                                'td',
                                null,
                                item.linkedScriptSummaries && item.linkedScriptSummaries.length > 0
                                  ? h(
                                      'div',
                                      { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
                                      ...item.linkedScriptSummaries.map((s) =>
                                        h(
                                          'span',
                                          {
                                            key: `${s.kind}-${s.id}`,
                                            className: s.syncStatus === 'synced' ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-amber',
                                            title: `同步状态：${s.syncStatus} / 最近运行：${s.latestRunStatus ?? '未运行'}`,
                                          },
                                          `${s.id}${s.syncStatus === 'upstream_warning' ? '(预警)' : s.syncStatus === 'pending_sync' ? '(待同步)' : s.syncStatus === 'upstream_deprecated' ? '(废弃)' : ''}`,
                                        ),
                                      ),
                                    )
                                  : h('span', { className: 'tp-mono tp-nowrap' }, item.scenarioId ?? '—'),
                              ),
                              h('td', { className: 'tp-mono' }, item.priority || '—'),
                              h(
                                'td',
                                null,
                                h(
                                  'div',
                                  { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
                                  h(Badge, { status: item.status }),
                                  item.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber' }, '待更新') : null,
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
                                        item.aggregatedStatus === 'passed' ? '已通过' : item.aggregatedStatus === 'failed' ? '已失败' : '未完全验证',
                                      )
                                    : null,
                                ),
                              ),
                              h(
                                'td',
                                null,
                                h(RowActions, {
                                  direct: [
                                    {
                                      label: '打开用例',
                                      onClick: () => requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, { openId: item.id }),
                                    },
                                  ],
                                  overflow: [
                                    item.testPointId
                                      ? {
                                          label: '查看测试点',
                                          onClick: () => requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, { openId: item.testPointId ?? undefined }),
                                        }
                                      : null,
                                    item.interfaceId
                                      ? {
                                          label: '查看接口',
                                          onClick: () => requestPageAction('api', 'interfaces', 'api:open-interface', { interfaceId: item.interfaceId }),
                                        }
                                      : null,
                                  ],
                                }),
                              ),
                            )
                          }),
                        ),
                      ),
                tab === 'cases' && filteredCases.length > 0
                  ? h(Pager, { page: pagedTraceCases.page, total: filteredCases.length, onPage: pagedTraceCases.setPage })
                  : null,
              ),
              h(QuickLinks, {
                hint: '追溯矩阵为只读派生：补齐测试点或用例关联即可提升完整度。',
                links: [
                  { label: '去功能模块', moduleId: 'testsuite', pageId: 'function-modules' },
                  { label: '去测试点', moduleId: 'testsuite', pageId: 'testpoints' },
                  { label: '去测试用例', moduleId: 'testsuite', pageId: 'cases' },
                ],
              }),
            ),
    )
  }


  return { ClarificationsPage, CoverageAuditPage, RequirementCoveragePage, TraceabilityPage }
}
