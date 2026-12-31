/**
 * 接口自动化编排资产视图：业务流程、测试夹具、测试套件与执行计划。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { ApiItem, SuiteItem, FixtureItem, PlanItem, PlanDetailData, PlanMemberDetail } from './types.js'
import {
  emptyStepDraft,
  stepDraftOf,
  stepDraftPayload,
  WAIT_MAX_MS,
  type StepDraft,
  type ScenarioRecord,
  type ScenarioStepRecord,
} from '../scenario.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { isRunActive } from '../../workbench-config.js'
import { copyText } from '../../ui/clipboard.js'

export interface SuiteBatchSnapshot {
  id: string
  status: string
  suiteId?: string | null
  currentTitle?: string | null
  executionMode?: 'serial' | 'parallel'
  concurrency?: number
  skippedTargets?: Array<{ id: string; title?: string; kind?: string; reason?: string }>
  error?: string | null
  counts?: { total: number; passed: number; failed: number; canceled: number; interrupted: number }
  childRunIds?: string[]
  createdAt?: string
  finishedAt?: string | null
}

export function createAutomationSection(kit: ClientKit) {
  const {
    h,
    useState,
    useEffect,
    call,
    confirmDialog,
    useLoad,
    usePageMemory,
    nowText,
    Select,
    Badge,
    Button,
    Modal,
    TableFrame,
    ErrorBanner,
    Drawer,
    Empty,
    Field,
    InfoTip,
    EntityRef,
    RowActions,
    Seg,
    StatCard,
    FilterBar,
    Pager,
    usePaged,
    showToast,
    startTestModeAiTask,
    buildFixtureAiTask,
    usePageAction,
    navigateWorkbench,
    requestPageAction,
  } = kit

  function FixturesPage(): JSX.Element {
    const list = useLoad<{ items: FixtureItem[] }>(() => call('/tp/api/fixtures'), [])
    const apis = useLoad<{ items: ApiItem[] }>(() => call('/tp/api/interfaces'), [])
    const envs = useLoad<{
      items: Array<{
        id: string
        name: string
        baseUrl?: string
        authConfig?: { type?: string; fixtureId?: string } | null
      }>
    }>(() => call('/tp/api/environments'), [])
    const scenarios = useLoad<{ items: ScenarioRecord[] }>(() => call('/tp/api/scenarios'), [])
    const [open, setOpen] = useState(false)
    const [editing, setEditing] = useState<FixtureItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [before, setBefore] = useState('')
    const [after, setAfter] = useState('')
    const [outputsText, setOutputsText] = useState('')
    const [steps, setSteps] = useState<StepDraft[]>([])
    const [afterSteps, setAfterSteps] = useState<StepDraft[]>([])
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [query, setQuery] = usePageMemory('api-fixtures:query', '')
    const [detailId, setDetailId] = useState('')
    const [detailTab, setDetailTab] = useState<'steps' | 'refs' | 'json'>('steps')
    const [confirming, setConfirming] = useState(false)
    const [aiOpen, setAiOpen] = useState(false)
    const [aiName, setAiName] = useState('')
    const [aiSelected, setAiSelected] = useState<string[]>([])
    const [aiEnvId, setAiEnvId] = useState('')
    const [aiOutputs, setAiOutputs] = useState('')
    const [aiConstraints, setAiConstraints] = useState('')
    const [aiClarification, setAiClarification] = useState('')
    const [aiBusy, setAiBusy] = useState(false)
    const items = list.data?.items ?? []
    const apiItems = apis.data?.items ?? []
    const envItems = envs.data?.items ?? []
    const scenarioItems = scenarios.data?.items ?? []
    const kw = query.trim().toLowerCase()
    const filtered = items.filter(
      (item) =>
        !kw ||
        `${item.id} ${item.name} ${item.description} ${(item.outputs ?? []).join(' ')}`.toLowerCase().includes(kw),
    )
    const paged = usePaged(filtered)
    const selected = items.find((item) => item.id === detailId) ?? filtered[0] ?? items[0] ?? null
    const fixtureName = (id?: string | null): string => {
      if (!id) return '未选择'
      const found = items.find((item) => item.id === id)
      return found ? found.name : '夹具不存在'
    }
    const selectedRefs = {
      fixtures: items.filter(
        (item) =>
          selected !== null &&
          item.id !== selected.id &&
          [...(item.steps ?? []), ...(item.afterSteps ?? [])].some(
            (step) => step.kind === 'fixture_ref' && step.fixtureId === selected.id,
          ),
      ),
      scenarios: scenarioItems.filter((item) => selected !== null && item.fixtureId === selected.id),
      environments: envItems.filter(
        (item) =>
          selected !== null && item.authConfig?.type === 'login_fixture' && item.authConfig.fixtureId === selected.id,
      ),
      parents:
        selected === null
          ? []
          : [
              ...new Set(
                [...(selected.steps ?? []), ...(selected.afterSteps ?? [])]
                  .filter((step) => step.kind === 'fixture_ref' && step.fixtureId)
                  .map((step) => step.fixtureId as string),
              ),
            ],
    }
    const fixtureCandidates = items.filter(
      (item) => item.id !== editing?.id && (item.status ?? 'confirmed') === 'confirmed',
    )
    const totalSteps = items.reduce((sum, item) => sum + (item.steps ?? []).length + (item.afterSteps ?? []).length, 0)
    const uniqueOutputsCount = new Set(items.flatMap((item) => item.outputs ?? [])).size
    const stepKindLabel = (kind: string): string =>
      kind === 'request' ? '调用接口' : kind === 'wait' ? '等待' : kind === 'fixture_ref' ? '引用夹具' : kind
    const stepSummaryText = (step: ScenarioStepRecord): string => {
      if (step.kind === 'request') return `调用接口 ${step.interfaceId ?? '未选择'}`
      if (step.kind === 'fixture_ref') {
        return `引用夹具 ${step.fixtureId ?? '未选择'}${step.fixtureId ? `（${fixtureName(step.fixtureId)}）` : ''}`
      }
      if (step.kind === 'wait') return `等待 ${step.waitMs ?? 0} ms`
      return stepKindLabel(step.kind)
    }
    const renderStepList = (
      listSteps: ScenarioStepRecord[] | undefined,
      prefix: string,
      emptyText: string,
    ): JSX.Element => {
      const rows = listSteps ?? []
      if (rows.length === 0) return h('div', { className: 'tp-hint' }, emptyText)
      return h(
        'div',
        { className: 'tp-stack' },
        rows.map((step, index) =>
          h(
            'div',
            { key: `${prefix}-${index}`, className: 'tp-fixture-step' },
            h(
              'div',
              { className: 'tp-fixture-step-head' },
              h('span', { className: 'tp-flow-node' }, `${prefix}${index + 1}`),
              h('strong', null, step.name || stepKindLabel(step.kind)),
              step.disabled ? h('span', { className: 'tp-badge tp-badge-deprecated' }, '已禁用') : null,
            ),
            h('div', { className: 'tp-hint' }, stepSummaryText(step)),
          ),
        ),
      )
    }
    const openCreate = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setBefore('')
      setAfter('')
      setOutputsText('')
      setSteps([])
      setAfterSteps([])
      setError(null)
      setOpen(true)
    }
    const openEdit = (item: FixtureItem): void => {
      setEditing(item)
      setName(item.name)
      setDescription(item.description)
      setBefore(item.before)
      setAfter(item.after)
      setOutputsText((item.outputs ?? []).join('\n'))
      setSteps((item.steps ?? []).map((step) => stepDraftOf(step)))
      setAfterSteps((item.afterSteps ?? []).map((step) => stepDraftOf(step)))
      setError(null)
      setOpen(true)
    }
    const openCopy = (item: FixtureItem): void => {
      setEditing(null)
      setName(`${item.name}（副本）`)
      setDescription(item.description)
      setBefore(item.before)
      setAfter(item.after)
      setOutputsText((item.outputs ?? []).join('\n'))
      setSteps((item.steps ?? []).map((step) => stepDraftOf(step)))
      setAfterSteps((item.afterSteps ?? []).map((step) => stepDraftOf(step)))
      setError(null)
      setOpen(true)
    }
    const updateStep = (index: number, patch: Partial<StepDraft>): void =>
      setSteps((prev) => prev.map((step, at) => (at === index ? { ...step, ...patch } : step)))
    const addStep = (): void => setSteps((prev) => (prev.length >= 15 ? prev : [...prev, emptyStepDraft()]))
    const removeStep = (index: number): void => setSteps((prev) => prev.filter((_, at) => at !== index))
    const moveStep = (index: number, offset: number): void =>
      setSteps((prev) => {
        const target = index + offset
        if (target < 0 || target >= prev.length) return prev
        const next = prev.slice()
        const tmp = next[index]
        next[index] = next[target]
        next[target] = tmp
        return next
      })
    const updateAfterStep = (index: number, patch: Partial<StepDraft>): void =>
      setAfterSteps((prev) => prev.map((step, at) => (at === index ? { ...step, ...patch } : step)))
    const addAfterStep = (): void => setAfterSteps((prev) => (prev.length >= 15 ? prev : [...prev, emptyStepDraft()]))
    const removeAfterStep = (index: number): void => setAfterSteps((prev) => prev.filter((_, at) => at !== index))
    const moveAfterStep = (index: number, offset: number): void =>
      setAfterSteps((prev) => {
        const target = index + offset
        if (target < 0 || target >= prev.length) return prev
        const next = prev.slice()
        const tmp = next[index]
        next[index] = next[target]
        next[target] = tmp
        return next
      })
    const removeFixture = async (item: FixtureItem): Promise<void> => {
      const confirmed = await confirmDialog(`确认删除测试夹具「${item.name}」吗？删除后不可恢复。`, {
        title: '删除测试夹具',
      })
      if (!confirmed) return
      try {
        await call(`/tp/api/fixtures/${item.id}`, { method: 'DELETE' })
        if (selected?.id === item.id) setDetailId('')
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }
    const confirmFixture = async (item: FixtureItem): Promise<void> => {
      setConfirming(true)
      setError(null)
      try {
        await call(`/tp/api/fixtures/${item.id}/confirm`, {
          method: 'POST',
          body: JSON.stringify(typeof item.version === 'number' ? { expectedVersion: item.version } : {}),
        })
        showToast.success(`已确认测试夹具 ${item.id}`)
        await list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setConfirming(false)
      }
    }
    const openAi = (): void => {
      const usedInterfaceIds =
        selected === null
          ? []
          : [
              ...new Set(
                [...(selected.steps ?? []), ...(selected.afterSteps ?? [])]
                  .map((step) => step.interfaceId)
                  .filter((id): id is string => Boolean(id)),
              ),
            ]
      setAiName(selected ? `${selected.name} · AI 草稿` : '')
      setAiSelected(usedInterfaceIds)
      setAiEnvId(selectedRefs.environments[0]?.id ?? envItems[0]?.id ?? '')
      setAiOutputs((selected?.outputs ?? []).join('\n'))
      setAiConstraints('')
      setAiClarification('')
      setAiOpen(true)
    }
    const submitAi = async (): Promise<void> => {
      if (!aiName.trim()) {
        showToast.error('请填写夹具名称')
        return
      }
      const environment = envItems.find((item) => item.id === aiEnvId) ?? null
      setAiBusy(true)
      try {
        const sessionId = await startTestModeAiTask(
          buildFixtureAiTask({
            name: aiName.trim(),
            interfaces: apiItems
              .filter((api) => aiSelected.includes(api.id))
              .map((api) => ({ id: api.id, method: api.method, path: api.path, name: api.name })),
            environment: environment
              ? { id: environment.id, name: environment.name, baseUrl: environment.baseUrl }
              : null,
            expectedOutputs: aiOutputs.split(/[\n,，]+/),
            constraints: aiConstraints,
            clarification: aiClarification,
          }),
        )
        showToast.success(`已创建 AI 会话 ${sessionId}，生成结果将保存为待确认夹具草稿`)
        setAiOpen(false)
      } catch (err) {
        showToast.error(toErrorMessage(err))
      } finally {
        setAiBusy(false)
      }
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      for (let index = 0; index < steps.length; index += 1) {
        if (steps[index].kind === 'request' && !steps[index].interfaceId) {
          setError(`夹具第 ${index + 1} 步是调用接口，请选择接口。`)
          return
        }
        if (steps[index].kind === 'fixture_ref' && !steps[index].fixtureId) {
          setError(`夹具第 ${index + 1} 步是夹具引用，请选择夹具。`)
          return
        }
      }
      for (let index = 0; index < afterSteps.length; index += 1) {
        if (afterSteps[index].kind === 'request' && !afterSteps[index].interfaceId) {
          setError(`夹具后置第 ${index + 1} 步是调用接口，请选择接口。`)
          return
        }
        if (afterSteps[index].kind === 'fixture_ref' && !afterSteps[index].fixtureId) {
          setError(`夹具后置第 ${index + 1} 步是夹具引用，请选择夹具。`)
          return
        }
      }
      const outputs = [
        ...new Set(
          outputsText
            .split(/[\n,，]+/)
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      ]
      setBusy(true)
      setError(null)
      try {
        let saved: FixtureItem | null = null
        if (editing) {
          const patchBody = JSON.stringify({
            name: name.trim(),
            description,
            before,
            after,
            outputs,
            steps: steps.map(stepDraftPayload),
            afterSteps: afterSteps.map(stepDraftPayload),
            ...(typeof editing.version === 'number' ? { expectedVersion: editing.version } : {}),
          })
          const res = await call<{ item?: FixtureItem }>(`/tp/api/fixtures/${editing.id}`, {
            method: 'PATCH',
            body: patchBody,
          })
          saved = res.item ?? null
        } else {
          const createBody = JSON.stringify({
            name: name.trim(),
            description,
            before,
            after,
            outputs,
            steps: steps.map(stepDraftPayload),
            afterSteps: afterSteps.map(stepDraftPayload),
          })
          const res = await call<{ item?: FixtureItem }>('/tp/api/fixtures', {
            method: 'POST',
            body: createBody,
          })
          saved = res.item ?? null
        }
        if (saved?.id) setDetailId(saved.id)
        setOpen(false)
        await list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'tp-toolbar' },
        h(
          'div',
          { className: 'tp-toolbar-info' },
          h(
            'strong',
            null,
            `测试夹具（${filtered.length}${filtered.length !== items.length ? `/${items.length}` : ''}）`,
          ),
          h(InfoTip, {
            text: '节点流绑定夹具后，会先执行夹具准备步骤，结束后在 finally 中执行清理步骤（成功或失败都会执行）。夹具可引用其他已确认夹具，并声明供后续步骤引用的产出变量。',
          }),
        ),
        h(
          'div',
          { className: 'tp-row' },
          h('button', { type: 'button', className: 'tp-btn', onClick: openAi }, '从接口生成'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-primary', onClick: openCreate }, '新建夹具'),
        ),
      ),
      h(
        'div',
        { className: 'tp-fixture-stats' },
        h(
          'div',
          { className: 'tp-fixture-stat' },
          h('span', { className: 'tp-hint' }, '测试夹具'),
          h('strong', null, String(items.length)),
        ),
        h(
          'div',
          { className: 'tp-fixture-stat' },
          h('span', { className: 'tp-hint' }, '可执行步骤'),
          h('strong', null, String(totalSteps)),
        ),
        h(
          'div',
          { className: 'tp-fixture-stat' },
          h('span', { className: 'tp-hint' }, '唯一产出变量'),
          h('strong', null, String(uniqueOutputsCount)),
        ),
      ),
      h(
        'div',
        { className: 'tp-fixture-layout' },
        h(
          'div',
          { className: 'tp-fixture-side' },
          h(
            FilterBar,
            { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
            h('input', {
              className: 'tp-input tp-filter-search',
              value: query,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
              placeholder: '搜索夹具编号、名称或产出变量…',
              'aria-label': '搜索测试夹具',
            }),
          ),
          items.length === 0
            ? h(Empty, { text: '暂无测试夹具', hint: '新建登录鉴权或前置数据准备夹具，供多条接口用例复用。' })
            : filtered.length === 0
              ? h(Empty, { text: '暂无匹配的测试夹具', hint: '请调整搜索词或筛选条件。' })
              : paged.items.map((item) =>
                  h(
                    'div',
                    {
                      key: item.id,
                      className: `tp-fixture-item${selected?.id === item.id ? ' tp-fixture-item-active' : ''}`,
                    },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-fixture-item-btn',
                        'aria-label': `查看测试夹具 ${item.name}`,
                        onClick: () => {
                          setDetailId(item.id)
                          setDetailTab('steps')
                        },
                      },
                      h(
                        'div',
                        { className: 'tp-fixture-item-top' },
                        h('strong', { className: 'tp-fixture-item-title' }, item.name),
                        h(Badge, { status: item.status ?? 'confirmed' }),
                      ),
                      h('div', { className: 'tp-mono tp-hint' }, item.id),
                      h(
                        'div',
                        { className: 'tp-hint' },
                        `${(item.steps ?? []).length} 前置 + ${(item.afterSteps ?? []).length} 清理 · ${(item.outputs ?? []).length} 个产出变量`,
                      ),
                      h('div', { className: 'tp-hint tp-pre-wrap' }, item.description || '—'),
                    ),
                    h(
                      'div',
                      { className: 'tp-fixture-item-actions' },
                      h('button', { type: 'button', className: 'tp-btn', onClick: () => openEdit(item) }, '编辑'),
                      h(
                        'button',
                        { type: 'button', className: 'tp-btn', onClick: () => void removeFixture(item) },
                        '删除',
                      ),
                    ),
                  ),
                ),
          h(Pager, { page: paged.page, total: filtered.length, onPage: paged.setPage }),
        ),
        selected
          ? h(
              'div',
              { className: 'tp-card tp-fixture-detail' },
              h(
                'div',
                { className: 'tp-fixture-detail-head' },
                h(
                  'div',
                  { className: 'tp-fixture-detail-title-wrap' },
                  h(
                    'div',
                    { className: 'tp-fixture-detail-title' },
                    h('strong', null, selected.name),
                    h(Badge, { status: selected.status ?? 'confirmed' }),
                  ),
                  h(
                    'div',
                    { className: 'tp-hint' },
                    `${selected.id} · ${(selected.steps ?? []).length} 前置 + ${(selected.afterSteps ?? []).length} 清理 · 更新于 ${selected.updatedAt || '—'}`,
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-fixture-detail-actions' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn',
                      onClick: () => {
                        void copyText(selected.id).then((ok) => {
                          if (ok) showToast.success(`已复制夹具引用 ${selected.id}`)
                          else showToast.error('复制失败，请检查剪贴板权限')
                        })
                      },
                    },
                    '复制引用',
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'tp-btn', onClick: () => openCopy(selected) },
                    '复制为新夹具',
                  ),
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => openEdit(selected) }, '编辑'),
                  (selected.status ?? 'confirmed') === 'draft'
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-primary',
                          disabled: confirming,
                          onClick: () => void confirmFixture(selected),
                        },
                        confirming ? '确认中…' : '确认夹具',
                      )
                    : null,
                  h(
                    'button',
                    { type: 'button', className: 'tp-btn tp-btn-danger', onClick: () => void removeFixture(selected) },
                    '删除',
                  ),
                ),
              ),
              h(
                'div',
                { className: 'tp-tabs', role: 'tablist', 'aria-label': '夹具详情视图' },
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    className: `tp-tab${detailTab === 'steps' ? ' tp-tab-active' : ''}`,
                    'aria-selected': detailTab === 'steps',
                    onClick: () => setDetailTab('steps'),
                  },
                  `步骤（${(selected.steps ?? []).length + (selected.afterSteps ?? []).length}）`,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    className: `tp-tab${detailTab === 'refs' ? ' tp-tab-active' : ''}`,
                    'aria-selected': detailTab === 'refs',
                    onClick: () => setDetailTab('refs'),
                  },
                  `引用关系（${selectedRefs.fixtures.length + selectedRefs.scenarios.length + selectedRefs.environments.length + selectedRefs.parents.length}）`,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    className: `tp-tab${detailTab === 'json' ? ' tp-tab-active' : ''}`,
                    'aria-selected': detailTab === 'json',
                    onClick: () => setDetailTab('json'),
                  },
                  '原始 JSON',
                ),
              ),
              detailTab === 'steps'
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h(
                      'div',
                      null,
                      h('div', { className: 'tp-fixture-section-title' }, '产出变量'),
                      (selected.outputs ?? []).length > 0
                        ? h(
                            'div',
                            { className: 'tp-fixture-chip-row' },
                            (selected.outputs ?? []).map((output) =>
                              h('span', { key: output, className: 'tp-fixture-chip' }, output),
                            ),
                          )
                        : h('div', { className: 'tp-hint' }, '未声明产出变量'),
                    ),
                    h(
                      'div',
                      null,
                      h(
                        'div',
                        { className: 'tp-fixture-section-title' },
                        `准备步骤（${(selected.steps ?? []).length}）`,
                      ),
                      renderStepList(selected.steps, 'N', '未配置准备步骤'),
                    ),
                    h(
                      'div',
                      null,
                      h(
                        'div',
                        { className: 'tp-fixture-section-title' },
                        `清理步骤（${(selected.afterSteps ?? []).length}）`,
                      ),
                      renderStepList(selected.afterSteps, 'C', '未配置清理步骤'),
                    ),
                    selected.before || selected.after
                      ? h(
                          'div',
                          { className: 'tp-stack' },
                          selected.before
                            ? h(
                                'div',
                                null,
                                h('div', { className: 'tp-fixture-section-title' }, '前置说明'),
                                h('div', { className: 'tp-hint tp-pre-wrap' }, selected.before),
                              )
                            : null,
                          selected.after
                            ? h(
                                'div',
                                null,
                                h('div', { className: 'tp-fixture-section-title' }, '后置说明'),
                                h('div', { className: 'tp-hint tp-pre-wrap' }, selected.after),
                              )
                            : null,
                        )
                      : null,
                  )
                : detailTab === 'refs'
                  ? h(
                      'div',
                      { className: 'tp-stack' },
                      (
                        [
                          {
                            label: '引用其他夹具',
                            lines: selectedRefs.parents.map((id) => `${id} · ${fixtureName(id)}`),
                          },
                          {
                            label: '被节点流引用',
                            lines: selectedRefs.scenarios.map((item) => `${item.id} · ${item.name}`),
                          },
                          {
                            label: '被其他夹具引用',
                            lines: selectedRefs.fixtures.map((item) => `${item.id} · ${item.name}`),
                          },
                          {
                            label: '被环境引用',
                            lines: selectedRefs.environments.map((item) => `${item.id} · ${item.name}`),
                          },
                        ] as Array<{ label: string; lines: string[] }>
                      ).map((group) =>
                        h(
                          'div',
                          { key: group.label },
                          h('div', { className: 'tp-fixture-section-title' }, group.label),
                          group.lines.length > 0
                            ? h(
                                'div',
                                { className: 'tp-stack' },
                                group.lines.map((line) =>
                                  h('div', { key: line, className: 'tp-fixture-ref-row' }, line),
                                ),
                              )
                            : h('div', { className: 'tp-hint' }, '暂无引用'),
                        ),
                      ),
                    )
                  : h(
                      'div',
                      { className: 'tp-stack' },
                      h(
                        'div',
                        { className: 'tp-fixture-detail-head' },
                        h('div', { className: 'tp-hint' }, '当前夹具的原始 JSON 数据（含服务端版本与更新时间）'),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn',
                            onClick: () => {
                              void copyText(JSON.stringify(selected, null, 2)).then((ok) => {
                                if (ok) showToast.success('已复制夹具 JSON')
                                else showToast.error('复制失败，请检查剪贴板权限')
                              })
                            },
                          },
                          '复制 JSON',
                        ),
                      ),
                      h('pre', { className: 'tp-fixture-json' }, JSON.stringify(selected, null, 2)),
                    ),
            )
          : h(Empty, {
              text: '请选择一个测试夹具',
              hint: '从左侧目录选择，或新建/从接口生成夹具草稿。',
            }),
      ),
      aiOpen
        ? h(
            Modal,
            {
              title: '从接口生成测试夹具草稿',
              description: 'AI 会创建新的 test-mode 会话并自动发送预填提示词。生成结果需要你在界面确认后才会生效。',
              onClose: () => {
                if (!aiBusy) setAiOpen(false)
              },
              footer: h(
                'div',
                { className: 'tp-drawer-foot-group' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: aiBusy,
                    onClick: () => setAiOpen(false),
                  },
                  '取消',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: aiBusy,
                    onClick: () => void submitAi(),
                  },
                  aiBusy ? '正在创建会话…' : '发送给 AI 生成草稿',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                Field,
                { label: '夹具名称' },
                h('input', {
                  className: 'tp-input',
                  value: aiName,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setAiName(event.target.value),
                  placeholder: '例如：下单前置夹具',
                  'aria-label': 'AI 生成夹具名称',
                }),
              ),
              h(
                Field,
                { label: '基于接口（可多选）' },
                apiItems.length > 0
                  ? h(
                      'div',
                      { className: 'tp-fixture-ai-apis' },
                      apiItems.map((api) =>
                        h(
                          'label',
                          { key: api.id, className: 'tp-fixture-ai-option' },
                          h('input', {
                            type: 'checkbox',
                            checked: aiSelected.includes(api.id),
                            'aria-label': `选择接口 ${api.id}`,
                            onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                              setAiSelected((prev) =>
                                event.target.checked
                                  ? prev.includes(api.id)
                                    ? prev
                                    : [...prev, api.id]
                                  : prev.filter((id) => id !== api.id),
                              ),
                          }),
                          h('span', null, `${api.id} · ${api.method} ${api.path}${api.name ? ` · ${api.name}` : ''}`),
                        ),
                      ),
                    )
                  : h('div', { className: 'tp-hint' }, '暂无接口，可先创建接口后再生成。'),
              ),
              h(
                Field,
                { label: '目标执行环境' },
                h(
                  Select,
                  {
                    value: aiEnvId,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setAiEnvId(event.target.value),
                    'aria-label': 'AI 生成执行环境',
                  },
                  h('option', { value: '' }, '未指定环境'),
                  envItems.map((environment) =>
                    h(
                      'option',
                      { key: environment.id, value: environment.id },
                      `${environment.id} · ${environment.name}`,
                    ),
                  ),
                ),
              ),
              h(
                Field,
                { label: '期望产出变量（每行一个）' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 3,
                  value: aiOutputs,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setAiOutputs(event.target.value),
                  placeholder: '例如：\norder_id\nauth_token',
                  'aria-label': 'AI 生成期望产出变量',
                }),
              ),
              h(
                Field,
                { label: '用途约束' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 3,
                  value: aiConstraints,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setAiConstraints(event.target.value),
                  placeholder: '例如：准备一条未支付订单，清理时取消订单；仅使用公共测试账号。',
                  'aria-label': 'AI 生成用途约束',
                }),
              ),
              h(
                Field,
                { label: '参数澄清（可空）' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 2,
                  value: aiClarification,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setAiClarification(event.target.value),
                  placeholder: '补充参数或回答 AI 的澄清问题；缺少关键信息时 AI 应先询问。',
                  'aria-label': 'AI 生成参数澄清',
                }),
              ),
              h(
                'div',
                { className: 'tp-hint' },
                'AI 只能通过 CLI 将夹具写入草稿，不能确认、删除或改动安全配置；如需澄清关键参数，AI 会先在会话内提问。',
              ),
            ),
          )
        : null,
      open
        ? h(
            Drawer,
            {
              title: editing ? `编辑测试夹具 ${editing.id}` : '新建测试夹具',
              onClose: () => setOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'span',
                  { className: 'tp-hint' },
                  `共 ${steps.length + afterSteps.length} 个可执行步骤（前置 ${steps.length} / 后置 ${afterSteps.length}）`,
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setOpen(false) }, '取消'),
                  h(
                    'button',
                    { type: 'submit', form: 'tp-fixture-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                    busy ? '保存中…' : '保存',
                  ),
                ),
              ),
            },
            h(
              'form',
              { id: 'tp-fixture-form', onSubmit: submit },
              h(
                Field,
                { label: '名称' },
                h('input', {
                  value: name,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value),
                  required: true,
                  className: 'tp-input',
                }),
              ),
              h(
                Field,
                { label: '说明' },
                h('textarea', {
                  value: description,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value),
                  rows: 2,
                  className: 'tp-input',
                }),
              ),
              h(
                'div',
                { className: 'tp-stack tp-mb-3' },
                h(
                  'div',
                  { className: 'tp-hint' },
                  `可执行夹具步骤（${steps.length}/15）：节点流选择该夹具后，会先按 N1、N2… 串行执行这些步骤。`,
                ),
                steps.length === 0
                  ? h('div', { className: 'tp-hint' }, '还没有可执行步骤（仍可作为说明型夹具）。')
                  : h(
                      'div',
                      { className: 'tp-stack' },
                      steps.map((step, index) =>
                        h(
                          'div',
                          { key: index, className: 'tp-step-editor' },
                          h(
                            'div',
                            { className: 'tp-step-editor-head' },
                            h('span', { className: 'tp-flow-node' }, `F${index + 1}`),
                            h(
                              Select,
                              {
                                value: step.kind,
                                onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                  updateStep(index, {
                                    kind:
                                      event.target.value === 'wait'
                                        ? 'wait'
                                        : event.target.value === 'fixture_ref'
                                          ? 'fixture_ref'
                                          : 'request',
                                    parallelWithNext: false,
                                  }),
                                'aria-label': `夹具第 ${index + 1} 步类型`,
                              },
                              h('option', { value: 'request' }, '调用接口'),
                              h('option', { value: 'wait' }, '等待'),
                              h('option', { value: 'fixture_ref' }, '引用夹具'),
                            ),
                            h(
                              'div',
                              { className: 'tp-flow-actions' },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn',
                                  disabled: index === 0,
                                  onClick: () => moveStep(index, -1),
                                },
                                '上移',
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn',
                                  disabled: index === steps.length - 1,
                                  onClick: () => moveStep(index, 1),
                                },
                                '下移',
                              ),
                              h(
                                'button',
                                { type: 'button', className: 'tp-btn', onClick: () => removeStep(index) },
                                '删除',
                              ),
                            ),
                          ),
                          step.kind === 'fixture_ref'
                            ? h(
                                Field,
                                { label: '引用夹具' },
                                h(
                                  Select,
                                  {
                                    value: step.fixtureId ?? '',
                                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                      updateStep(index, { fixtureId: event.target.value }),
                                    'aria-label': `夹具第 ${index + 1} 步引用夹具`,
                                    searchable: true,
                                  },
                                  h(
                                    'option',
                                    { value: '' },
                                    fixtureCandidates.length > 0 ? '选择已确认夹具…' : '还没有可引用的已确认夹具',
                                  ),
                                  fixtureCandidates.map((item) =>
                                    h('option', { key: item.id, value: item.id }, `${item.id} · ${item.name}`),
                                  ),
                                ),
                              )
                            : step.kind === 'request'
                              ? h(
                                  'div',
                                  { className: 'tp-step-grid' },
                                  h(
                                    Field,
                                    { label: '接口' },
                                    h(
                                      Select,
                                      {
                                        value: step.interfaceId,
                                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                          updateStep(index, { interfaceId: event.target.value }),
                                        'aria-label': `夹具第 ${index + 1} 步接口`,
                                        searchable: true,
                                      },
                                      h('option', { value: '' }, apiItems.length > 0 ? '选择接口…' : '还没有接口'),
                                      apiItems.map((api) =>
                                        h(
                                          'option',
                                          { key: api.id, value: api.id },
                                          `${api.id} · ${api.method} ${api.path}`,
                                        ),
                                      ),
                                    ),
                                  ),
                                  h(
                                    Field,
                                    { label: '步骤名（可空，留空自动）' },
                                    h('input', {
                                      value: step.name,
                                      maxLength: 120,
                                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                        updateStep(index, { name: event.target.value }),
                                      placeholder: '例如：前置 登录',
                                    }),
                                  ),
                                )
                              : h(
                                  Field,
                                  { label: '等待毫秒（0–10000）' },
                                  h('input', {
                                    type: 'number',
                                    min: 0,
                                    max: WAIT_MAX_MS,
                                    step: 100,
                                    value: step.waitMs,
                                    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                      updateStep(index, { waitMs: event.target.value }),
                                    'aria-label': `夹具第 ${index + 1} 步等待毫秒`,
                                  }),
                                ),
                        ),
                      ),
                    ),
                h(
                  'div',
                  { className: 'tp-row' },
                  h(
                    'button',
                    { type: 'button', className: 'tp-btn', disabled: steps.length >= 15, onClick: addStep },
                    '添加夹具步骤',
                  ),
                ),
              ),
              h(
                'div',
                { className: 'tp-stack tp-mb-3' },
                h(
                  'div',
                  { className: 'tp-hint' },
                  `后置清理步骤（${afterSteps.length}/15）：节点流主流程结束后在 finally 中按顺序执行（成功或失败均执行）。`,
                ),
                afterSteps.length === 0
                  ? h('div', { className: 'tp-hint' }, '还没有后置清理步骤。')
                  : h(
                      'div',
                      { className: 'tp-stack' },
                      afterSteps.map((step, index) =>
                        h(
                          'div',
                          { key: index, className: 'tp-step-editor' },
                          h(
                            'div',
                            { className: 'tp-step-editor-head' },
                            h('span', { className: 'tp-flow-node' }, `A${index + 1}`),
                            h(
                              Select,
                              {
                                value: step.kind,
                                onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                  updateAfterStep(index, {
                                    kind:
                                      event.target.value === 'wait'
                                        ? 'wait'
                                        : event.target.value === 'fixture_ref'
                                          ? 'fixture_ref'
                                          : 'request',
                                    parallelWithNext: false,
                                  }),
                                'aria-label': `夹具后置第 ${index + 1} 步类型`,
                              },
                              h('option', { value: 'request' }, '调用接口'),
                              h('option', { value: 'wait' }, '等待'),
                              h('option', { value: 'fixture_ref' }, '引用夹具'),
                            ),
                            h(
                              'div',
                              { className: 'tp-flow-actions' },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn',
                                  disabled: index === 0,
                                  onClick: () => moveAfterStep(index, -1),
                                },
                                '上移',
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn',
                                  disabled: index === afterSteps.length - 1,
                                  onClick: () => moveAfterStep(index, 1),
                                },
                                '下移',
                              ),
                              h(
                                'button',
                                { type: 'button', className: 'tp-btn', onClick: () => removeAfterStep(index) },
                                '删除',
                              ),
                            ),
                          ),
                          step.kind === 'fixture_ref'
                            ? h(
                                Field,
                                { label: '引用夹具' },
                                h(
                                  Select,
                                  {
                                    value: step.fixtureId ?? '',
                                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                      updateAfterStep(index, { fixtureId: event.target.value }),
                                    'aria-label': `夹具后置第 ${index + 1} 步引用夹具`,
                                    searchable: true,
                                  },
                                  h(
                                    'option',
                                    { value: '' },
                                    fixtureCandidates.length > 0 ? '选择已确认夹具…' : '还没有可引用的已确认夹具',
                                  ),
                                  fixtureCandidates.map((item) =>
                                    h('option', { key: item.id, value: item.id }, `${item.id} · ${item.name}`),
                                  ),
                                ),
                              )
                            : step.kind === 'request'
                              ? h(
                                  'div',
                                  { className: 'tp-step-grid' },
                                  h(
                                    Field,
                                    { label: '接口' },
                                    h(
                                      Select,
                                      {
                                        value: step.interfaceId,
                                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                          updateAfterStep(index, { interfaceId: event.target.value }),
                                        'aria-label': `夹具后置第 ${index + 1} 步接口`,
                                        searchable: true,
                                      },
                                      h('option', { value: '' }, apiItems.length > 0 ? '选择接口…' : '还没有接口'),
                                      apiItems.map((api) =>
                                        h(
                                          'option',
                                          { key: api.id, value: api.id },
                                          `${api.id} · ${api.method} ${api.path}`,
                                        ),
                                      ),
                                    ),
                                  ),
                                  h(
                                    Field,
                                    { label: '步骤名（可空，留空自动）' },
                                    h('input', {
                                      value: step.name,
                                      maxLength: 120,
                                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                        updateAfterStep(index, { name: event.target.value }),
                                      placeholder: '例如：清理 测试数据',
                                    }),
                                  ),
                                )
                              : h(
                                  Field,
                                  { label: '等待毫秒（0–10000）' },
                                  h('input', {
                                    type: 'number',
                                    min: 0,
                                    max: WAIT_MAX_MS,
                                    step: 100,
                                    value: step.waitMs,
                                    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                      updateAfterStep(index, { waitMs: event.target.value }),
                                    'aria-label': `夹具后置第 ${index + 1} 步等待毫秒`,
                                  }),
                                ),
                        ),
                      ),
                    ),
                h(
                  'div',
                  { className: 'tp-row' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn',
                      disabled: afterSteps.length >= 15,
                      onClick: addAfterStep,
                    },
                    '添加后置清理步骤',
                  ),
                ),
              ),
              h(
                Field,
                { label: '产出变量（每行一个，供后续步骤 {{变量}} 引用）' },
                h('textarea', {
                  value: outputsText,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setOutputsText(e.target.value),
                  rows: 3,
                  className: 'tp-input',
                  'aria-label': '夹具产出变量',
                  placeholder: '例如：\nauth_token\norder_id',
                }),
              ),
              h(
                Field,
                { label: '前置步骤（每行一条）' },
                h('textarea', {
                  value: before,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setBefore(e.target.value),
                  rows: 4,
                  className: 'tp-input',
                }),
              ),
              h(
                Field,
                { label: '后置步骤（每行一条）' },
                h('textarea', {
                  value: after,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setAfter(e.target.value),
                  rows: 4,
                  className: 'tp-input',
                }),
              ),
            ),
          )
        : null,
    )
  }

  function SuitesPage(): JSX.Element {
    const list = useLoad<{ items: SuiteItem[] }>(() => call('/tp/api/suites?kind=scenario'), [])
    const scenarios = useLoad<{ items: ScenarioRecord[] }>(() => call('/tp/api/scenarios'), [])
    const interfaces = useLoad<{ items: Array<{ id: string; name: string; method: string; path: string }> }>(
      () => call('/tp/api/interfaces'),
      [],
    )
    const environments = useLoad<{ items: Array<{ id: string; name: string; baseUrl: string }> }>(
      () => call('/tp/api/environments?scope=api'),
      [],
    )
    const plans = useLoad<{ items: PlanItem[] }>(() => call('/tp/api/plans'), [])
    const [open, setOpen] = useState(false)
    const [editing, setEditing] = useState<SuiteItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [picked, setPicked] = useState<string[]>([])
    const [disabledIds, setDisabledIds] = useState<string[]>([])
    const [mode, setMode] = useState<'serial' | 'parallel'>('serial')
    const [concurrency, setConcurrency] = useState(1)
    const [retryCount, setRetryCount] = useState(0)
    const [envId, setEnvId] = useState('')
    const [result, setResult] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [batch, setBatch] = useState<SuiteBatchSnapshot | null>(null)
    const [batchSuiteName, setBatchSuiteName] = useState('')
    const [batchEnvName, setBatchEnvName] = useState('')
    const [batchHidden, setBatchHidden] = useState(false)
    const [query, setQuery] = usePageMemory('api-suites:query', '')
    const [statusFilter, setStatusFilter] = usePageMemory<'' | 'serial' | 'parallel' | 'skip'>('api-suites:status', '')
    const [pickMode, setPickMode] = useState<'cases' | 'interfaces'>('cases')
    const [candidateQuery, setCandidateQuery] = useState('')
    const [candidateStatus, setCandidateStatus] = useState<'all' | 'confirmed' | 'draft'>('all')
    const [candidatePicked, setCandidatePicked] = useState<string[]>([])
    const [dragId, setDragId] = useState('')
    const [detailSource, setDetailSource] = useState<SuiteItem | null>(null)
    const [detailTab, setDetailTab] = useState<'members' | 'runs' | 'plans'>('members')
    const [detailMembers, setDetailMembers] = useState<string[]>([])
    const [detailDisabled, setDetailDisabled] = useState<string[]>([])
    const [detailRuns, setDetailRuns] = useState<SuiteBatchSnapshot[]>([])
    const [detailLoading, setDetailLoading] = useState(false)
    const [detailError, setDetailError] = useState<string | null>(null)
    const [detailDragId, setDetailDragId] = useState('')
    const [pendingDetailId, setPendingDetailId] = useState('')

    const items = list.data?.items ?? []
    const scenarioItems = scenarios.data?.items ?? []
    const interfaceItems = interfaces.data?.items ?? []
    const envItems = environments.data?.items ?? []
    const planItems = plans.data?.items ?? []
    const detail = detailSource

    type MemberState = 'runnable' | 'disabled' | 'missing' | 'unconfirmed'
    interface MemberView {
      id: string
      name: string
      state: MemberState
    }

    const previewMembers = (ids: string[], disabled: string[]): MemberView[] =>
      ids.map((id) => {
        const scenario = scenarioItems.find((entry) => entry.id === id)
        const state: MemberState = !scenario
          ? 'missing'
          : disabled.includes(id)
            ? 'disabled'
            : scenario.status === 'confirmed'
              ? 'runnable'
              : 'unconfirmed'
        return { id, name: scenario?.name ?? '已删除的节点流', state }
      })
    const membersOf = (item: SuiteItem): MemberView[] => previewMembers(item.scenarioIds, item.disabledIds ?? [])
    const countMembers = (
      members: MemberView[],
    ): { runnable: number; disabled: number; missing: number; unconfirmed: number; skipped: number } => {
      const counts = { runnable: 0, disabled: 0, missing: 0, unconfirmed: 0, skipped: 0 }
      for (const member of members) {
        counts[member.state] += 1
        if (member.state !== 'runnable') counts.skipped += 1
      }
      return counts
    }
    const memberStateLabel = (state: MemberState): string =>
      state === 'runnable' ? '可执行' : state === 'disabled' ? '已停用' : state === 'missing' ? '缺失' : '未确认'
    const memberStateClass = (state: MemberState): string =>
      state === 'runnable'
        ? 'tp-pill-green'
        : state === 'missing'
          ? 'tp-pill-red'
          : state === 'unconfirmed'
            ? 'tp-pill-amber'
            : 'tp-pill-gray'
    const skippedText = (members: MemberView[]): string => {
      const counts = countMembers(members)
      const parts: string[] = []
      if (counts.disabled > 0) parts.push(`停用 ${counts.disabled}`)
      if (counts.missing > 0) parts.push(`缺失 ${counts.missing}`)
      if (counts.unconfirmed > 0) parts.push(`未确认 ${counts.unconfirmed}`)
      return parts.join(' · ')
    }
    const modeText = (item: SuiteItem): string =>
      item.executionMode === 'parallel' ? `并行 · ${item.concurrency ?? 1} 并发` : '串行'
    const fmtTime = (value?: string | null): string => (value ? nowText(value) : '—')
    const skipReasonLabel = (reason?: string): string =>
      reason === 'disabled'
        ? '停用'
        : reason === 'missing'
          ? '缺失'
          : reason === 'unconfirmed'
            ? '未确认'
            : (reason ?? '跳过')

    const kw = query.trim().toLowerCase()
    const activeFilters = (query ? 1 : 0) + (statusFilter ? 1 : 0)
    const filtered = items.filter((item) => {
      const members = membersOf(item)
      const modeValue = item.executionMode === 'parallel' ? 'parallel' : 'serial'
      if (statusFilter === 'serial' && modeValue !== 'serial') return false
      if (statusFilter === 'parallel' && modeValue !== 'parallel') return false
      if (statusFilter === 'skip' && !members.some((member) => member.state !== 'runnable')) return false
      if (kw) {
        const text = `${item.id} ${item.name} ${item.description} ${members
          .map((member) => `${member.id} ${member.name}`)
          .join(' ')}`.toLowerCase()
        if (!text.includes(kw)) return false
      }
      return true
    })
    const paged = usePaged(filtered)

    const candidateKw = candidateQuery.trim().toLowerCase()
    const candidateScenarios = scenarioItems.filter((scenario) => {
      const statusOk =
        candidateStatus === 'all' ||
        (candidateStatus === 'confirmed' ? scenario.status === 'confirmed' : scenario.status !== 'confirmed')
      if (!statusOk) return false
      if (!candidateKw) return true
      return `${scenario.id} ${scenario.name} ${scenario.module ?? ''}`.toLowerCase().includes(candidateKw)
    })
    const candidateInterfaces = interfaceItems.filter((iface) => {
      if (!candidateKw) return true
      return `${iface.id} ${iface.method} ${iface.path} ${iface.name}`.toLowerCase().includes(candidateKw)
    })
    const linkedConfirmedScenarios = (interfaceId: string): ScenarioRecord[] =>
      scenarioItems.filter(
        (scenario) =>
          scenario.status === 'confirmed' && (scenario.steps ?? []).some((step) => step.interfaceId === interfaceId),
      )
    const detailPlans = detail
      ? planItems.filter((plan) => {
          const ids = plan.suiteIds?.length ? plan.suiteIds : plan.suiteId ? [plan.suiteId] : []
          return ids.includes(detail.id)
        })
      : []

    useEffect(() => {
      if (!batch || !isRunActive(batch.status)) return
      let cancelled = false
      const poll = async (): Promise<void> => {
        try {
          const data = await call<{ batch: SuiteBatchSnapshot }>(`/tp/api/batch-runs/${encodeURIComponent(batch.id)}`)
          if (cancelled) return
          setBatch(data.batch)
          if (!isRunActive(data.batch.status)) await list.reload()
        } catch (err) {
          if (!cancelled) setError(toErrorMessage(err))
        }
      }
      const timer = setInterval(() => {
        void poll()
      }, 1000)
      void poll()
      return () => {
        cancelled = true
        clearInterval(timer)
      }
    }, [batch?.id, batch?.status, list.reload])

    useEffect(() => {
      if (!detail || detailTab !== 'runs') return
      let cancelled = false
      setDetailLoading(true)
      setDetailError(null)
      void call<{ items: SuiteBatchSnapshot[] }>('/tp/api/batch-runs')
        .then((data) => {
          if (cancelled) return
          setDetailRuns(data.items.filter((entry) => entry.suiteId === detail.id))
          setDetailLoading(false)
        })
        .catch((err) => {
          if (cancelled) return
          setDetailError(toErrorMessage(err))
          setDetailLoading(false)
        })
      return () => {
        cancelled = true
      }
    }, [detail?.id, detailTab, list.data])

    const toggleId = (ids: string[], id: string, enabled: boolean): string[] =>
      enabled ? ids.filter((value) => value !== id) : ids.includes(id) ? ids : [...ids, id]
    const reorderIds = (ids: string[], sourceId: string, targetId: string): string[] => {
      if (!sourceId || sourceId === targetId) return ids
      const from = ids.indexOf(sourceId)
      const to = ids.indexOf(targetId)
      if (from < 0 || to < 0) return ids
      const next = [...ids]
      next.splice(from, 1)
      next.splice(to, 0, sourceId)
      return next
    }
    const moveId = (ids: string[], index: number, delta: number): string[] => {
      const target = index + delta
      if (target < 0 || target >= ids.length) return ids
      const next = [...ids]
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return next
    }
    const addPicked = (ids: string[]): boolean => {
      const unique = Array.from(new Set(ids)).filter((id) => !picked.includes(id))
      if (unique.length === 0) return true
      if (picked.length + unique.length > 20) {
        setError('套件成员最多 20 个，请先移除部分成员后再添加')
        return false
      }
      setPicked([...picked, ...unique])
      setError(null)
      return true
    }
    const removePicked = (id: string): void => {
      setPicked((prev) => prev.filter((value) => value !== id))
      setDisabledIds((prev) => prev.filter((value) => value !== id))
    }
    const setPickedAllEnabled = (enabled: boolean): void => {
      setDisabledIds(enabled ? [] : [...picked])
    }
    const removeDetailMember = (id: string): void => {
      setDetailMembers((prev) => prev.filter((value) => value !== id))
      setDetailDisabled((prev) => prev.filter((value) => value !== id))
    }
    const setDetailAllEnabled = (enabled: boolean): void => {
      setDetailDisabled(enabled ? [] : [...detailMembers])
    }
    const addCandidates = (): void => {
      const ids =
        pickMode === 'cases'
          ? candidatePicked.filter((id) =>
              scenarioItems.some((entry) => entry.id === id && entry.status === 'confirmed'),
            )
          : candidatePicked.flatMap((interfaceId) => linkedConfirmedScenarios(interfaceId).map((entry) => entry.id))
      if (addPicked(ids)) setCandidatePicked([])
    }

    const openCreate = (): void => {
      setEditing(null)
      setDetailSource(null)
      setName('')
      setDescription('')
      setPicked([])
      setDisabledIds([])
      setMode('serial')
      setConcurrency(1)
      setRetryCount(0)
      setPickMode('cases')
      setCandidateQuery('')
      setCandidateStatus('all')
      setCandidatePicked([])
      setError(null)
      setOpen(true)
    }
    const openEdit = (item: SuiteItem): void => {
      setEditing(item)
      setDetailSource(null)
      setName(item.name)
      setDescription(item.description)
      setPicked([...item.scenarioIds])
      setDisabledIds((item.disabledIds ?? []).filter((id) => item.scenarioIds.includes(id)))
      setMode(item.executionMode === 'parallel' ? 'parallel' : 'serial')
      setConcurrency(typeof item.concurrency === 'number' ? Math.min(Math.max(item.concurrency, 1), 10) : 1)
      setRetryCount(typeof item.retryCount === 'number' ? item.retryCount : 0)
      setPickMode('cases')
      setCandidateQuery('')
      setCandidateStatus('all')
      setCandidatePicked([])
      setError(null)
      setOpen(true)
    }
    const openDetail = (item: SuiteItem, tab: 'members' | 'runs' | 'plans' = 'members'): void => {
      setOpen(false)
      setDetailSource(item)
      setDetailTab(tab)
      setDetailMembers([...item.scenarioIds])
      setDetailDisabled((item.disabledIds ?? []).filter((id) => item.scenarioIds.includes(id)))
      setDetailRuns([])
      setDetailError(null)
      void plans.reload()
    }
    usePageAction<{ suiteId?: string }>('api:open-suite', (payload) => {
      const target = items.find((item) => item.id === payload?.suiteId)
      if (target) openDetail(target, 'members')
      else if (payload?.suiteId) setPendingDetailId(payload.suiteId)
    })
    useEffect(() => {
      if (!pendingDetailId) return
      const target = items.find((item) => item.id === pendingDetailId)
      if (!target) return
      setPendingDetailId('')
      openDetail(target, 'members')
    }, [items, pendingDetailId])
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        const payload = {
          name: name.trim(),
          description,
          kind: 'scenario',
          scenarioIds: picked,
          disabledIds: disabledIds.filter((id) => picked.includes(id)),
          executionMode: mode,
          concurrency: mode === 'parallel' ? Math.min(Math.max(Number(concurrency) || 1, 1), 10) : 1,
          retryCount: Math.min(Math.max(Number(retryCount) || 0, 0), 3),
        }
        if (editing) {
          await call(`/tp/api/suites/${editing.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              ...payload,
              ...(typeof editing.version === 'number' ? { expectedVersion: editing.version } : {}),
            }),
          })
          setResult(
            `测试套件 ${editing.id} 已保存（${mode === 'parallel' ? `并行 · ${payload.concurrency} 并发` : '串行'}）`,
          )
        } else {
          const res = await call<{ item: SuiteItem }>('/tp/api/suites', {
            method: 'POST',
            body: JSON.stringify(payload),
          })
          setResult(`测试套件 ${res.item?.id ?? ''} 已创建`)
        }
        setOpen(false)
        await list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
    }
    const saveDetailComposition = async (): Promise<void> => {
      if (!detail) return
      setBusy(true)
      setError(null)
      setDetailError(null)
      try {
        const keptDisabled = detailDisabled.filter((id) => detailMembers.includes(id))
        const res = await call<{ item: SuiteItem }>(`/tp/api/suites/${encodeURIComponent(detail.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            scenarioIds: detailMembers,
            disabledIds: keptDisabled,
            ...(typeof detail.version === 'number' ? { expectedVersion: detail.version } : {}),
          }),
        })
        setDetailSource(
          res.item ?? {
            ...detail,
            scenarioIds: [...detailMembers],
            disabledIds: keptDisabled,
            version: (detail.version ?? 0) + 1,
          },
        )
        setDetailDisabled(keptDisabled)
        setResult(`测试套件 ${detail.id} 成员编排已保存`)
        await list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        setDetailError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
    }
    const runSuite = async (item: SuiteItem): Promise<void> => {
      const environmentId = envId || envItems[0]?.id || ''
      if (!environmentId) {
        setError('先在「测试环境」创建一个环境再执行套件')
        return
      }
      setBusy(true)
      setError(null)
      setResult(null)
      try {
        const res: {
          async?: boolean
          batchRun?: SuiteBatchSnapshot
          results?: Array<{ scenarioId?: string; scriptId?: string; runId: string; status: string; flaky?: boolean }>
        } = await call(`/tp/api/suites/${item.id}/run`, {
          method: 'POST',
          body: JSON.stringify({ environmentId, async: true }),
        })
        if (res.async && res.batchRun) {
          setBatch(res.batchRun)
          setBatchSuiteName(item.name)
          setBatchEnvName(envItems.find((entry) => entry.id === environmentId)?.name ?? environmentId)
          setBatchHidden(false)
          await list.reload()
          return
        }
        const results = res.results ?? []
        const batchHint = res.batchRun ? `（批次 ${res.batchRun.id}）` : ''
        setResult(
          `已执行 ${results.length} 个节点流${batchHint}：${results
            .map((entry) => `${entry.runId}(${entry.status}${entry.flaky ? '/偶发' : ''})`)
            .join('、')}`,
        )
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const copySuite = async (item: SuiteItem): Promise<void> => {
      setBusy(true)
      setError(null)
      setResult(null)
      try {
        const res = await call<{ item: SuiteItem }>(`/tp/api/suites/${encodeURIComponent(item.id)}/copy`, {
          method: 'POST',
        })
        setResult(`测试套件已复制：${res.item.id} · ${res.item.name}（与原件独立维护）`)
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const removeSuite = async (item: SuiteItem): Promise<void> => {
      const ok = await confirmDialog(`删除测试套件「${item.name}」？不会删除其中的节点流或脚本。`, {
        title: '删除测试套件',
        confirmLabel: '删除套件',
        danger: true,
      })
      if (!ok) return
      setError(null)
      setResult(null)
      try {
        await call(`/tp/api/suites/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        if (detail?.id === item.id) setDetailSource(null)
        setResult(`测试套件 ${item.id} 已删除`)
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const renderEditMember = (id: string, index: number): JSX.Element => {
      const member = previewMembers([id], disabledIds)[0]
      const isDisabled = disabledIds.includes(id)
      return h(
        'div',
        {
          key: id,
          className: `tp-suite-order-row${isDisabled ? ' is-disabled' : ''}${dragId === id ? ' is-dragging' : ''}`,
          draggable: true,
          'data-member-id': id,
          onDragStart: (event: React.DragEvent<HTMLDivElement>) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', id)
            setDragId(id)
          },
          onDragOver: (event: React.DragEvent<HTMLDivElement>) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
          },
          onDrop: (event: React.DragEvent<HTMLDivElement>) => {
            event.preventDefault()
            const sourceId = dragId || event.dataTransfer.getData('text/plain')
            setPicked((prev) => reorderIds(prev, sourceId, id))
            setDragId('')
          },
          onDragEnd: () => setDragId(''),
        },
        h('span', { className: 'tp-suite-drag', 'aria-hidden': true }, '⋮⋮'),
        h(
          'label',
          { className: 'tp-check-item tp-suite-member-check' },
          h('input', {
            type: 'checkbox',
            checked: !isDisabled,
            'aria-label': `启用成员 ${id}`,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
              setDisabledIds((prev) => toggleId(prev, id, event.target.checked)),
          }),
          h('span', { className: 'tp-suite-member-name', title: `${id} · ${member.name}` }, `${id} · ${member.name}`),
        ),
        h('span', { className: `tp-pill ${memberStateClass(member.state)}` }, memberStateLabel(member.state)),
        h(
          'div',
          { className: 'tp-suite-order-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm tp-btn-ghost',
              'aria-label': `上移 ${id}`,
              disabled: index === 0,
              onClick: () => setPicked((prev) => moveId(prev, index, -1)),
            },
            '↑',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm tp-btn-ghost',
              'aria-label': `下移 ${id}`,
              disabled: index === picked.length - 1,
              onClick: () => setPicked((prev) => moveId(prev, index, 1)),
            },
            '↓',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm tp-btn-ghost',
              'aria-label': `移除成员 ${id}`,
              onClick: () => removePicked(id),
            },
            '移除',
          ),
        ),
      )
    }

    const renderDetailMember = (id: string, index: number): JSX.Element => {
      const member = previewMembers([id], detailDisabled)[0]
      const isDisabled = detailDisabled.includes(id)
      return h(
        'div',
        {
          key: id,
          className: `tp-suite-order-row${isDisabled ? ' is-disabled' : ''}${detailDragId === id ? ' is-dragging' : ''}`,
          draggable: true,
          'data-member-id': id,
          onDragStart: (event: React.DragEvent<HTMLDivElement>) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', id)
            setDetailDragId(id)
          },
          onDragOver: (event: React.DragEvent<HTMLDivElement>) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
          },
          onDrop: (event: React.DragEvent<HTMLDivElement>) => {
            event.preventDefault()
            const sourceId = detailDragId || event.dataTransfer.getData('text/plain')
            setDetailMembers((prev) => reorderIds(prev, sourceId, id))
            setDetailDragId('')
          },
          onDragEnd: () => setDetailDragId(''),
        },
        h('span', { className: 'tp-suite-drag', 'aria-hidden': true }, '⋮⋮'),
        h(
          'label',
          { className: 'tp-check-item tp-suite-member-check' },
          h('input', {
            type: 'checkbox',
            checked: !isDisabled,
            'aria-label': `详情启用成员 ${id}`,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
              setDetailDisabled((prev) => toggleId(prev, id, event.target.checked)),
          }),
          h('span', { className: 'tp-suite-member-name', title: `${id} · ${member.name}` }, `${id} · ${member.name}`),
        ),
        h('span', { className: `tp-pill ${memberStateClass(member.state)}` }, memberStateLabel(member.state)),
        h(
          'div',
          { className: 'tp-suite-order-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm tp-btn-ghost',
              'aria-label': `详情上移 ${id}`,
              disabled: index === 0,
              onClick: () => setDetailMembers((prev) => moveId(prev, index, -1)),
            },
            '↑',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm tp-btn-ghost',
              'aria-label': `详情下移 ${id}`,
              disabled: index === detailMembers.length - 1,
              onClick: () => setDetailMembers((prev) => moveId(prev, index, 1)),
            },
            '↓',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm tp-btn-ghost',
              'aria-label': `详情移除成员 ${id}`,
              onClick: () => removeDetailMember(id),
            },
            '移除',
          ),
        ),
      )
    }

    const detailTabs: Array<{ value: 'members' | 'runs' | 'plans'; label: string }> = [
      { value: 'members', label: '成员组成' },
      { value: 'runs', label: '运行历史' },
      { value: 'plans', label: '引用计划' },
    ]

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, {
          label: '测试套件',
          value: String(items.length),
          hint: '节点流组合回归资产',
        }),
        h(StatCard, {
          label: '串行套件',
          value: String(items.filter((item) => item.executionMode !== 'parallel').length),
          hint: '按成员顺序逐个执行',
        }),
        h(StatCard, {
          label: '并行套件',
          value: String(items.filter((item) => item.executionMode === 'parallel').length),
          hint: '受并发上限约束（1–10）',
        }),
        h(StatCard, {
          label: '含跳过成员',
          value: String(items.filter((item) => membersOf(item).some((member) => member.state !== 'runnable')).length),
          hint: '停用、缺失或未确认成员执行时跳过',
        }),
      ),
      h(
        'div',
        { className: 'tp-toolbar' },
        h(
          'div',
          { className: 'tp-toolbar-info' },
          h(
            'strong',
            null,
            `测试套件（${filtered.length}${filtered.length !== items.length ? `/${items.length}` : ''}）`,
          ),
          h('span', { className: 'tp-hint' }, '组合节点流、编排执行顺序与并发，支持详情、复制与运行历史'),
        ),
        h(
          'div',
          { className: 'tp-toolbar-actions' },
          h(
            Select,
            {
              className: 'tp-select',
              value: envId,
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEnvId(e.target.value),
              'aria-label': '执行环境',
            },
            h('option', { value: '' }, envItems.length > 0 ? '选择执行环境' : '无可用环境'),
            ...envItems.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} · ${env.name}`)),
          ),
          h('button', { className: 'tp-btn tp-btn-primary', onClick: openCreate }, '新建套件'),
        ),
      ),
      h(
        FilterBar,
        {
          activeCount: activeFilters,
          onReset: () => {
            setQuery('')
            setStatusFilter('')
          },
        },
        h('input', {
          className: 'tp-input tp-filter-search',
          value: query,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
          placeholder: '搜索套件编号、名称、说明或成员…',
          'aria-label': '搜索测试套件',
        }),
        h(
          Select,
          {
            className: 'tp-select',
            value: statusFilter,
            onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
              setStatusFilter(e.target.value as '' | 'serial' | 'parallel' | 'skip'),
            'aria-label': '套件筛选',
          },
          h('option', { value: '' }, '全部编排'),
          h('option', { value: 'serial' }, '串行执行'),
          h('option', { value: 'parallel' }, '并行执行'),
          h('option', { value: 'skip' }, '含跳过成员'),
        ),
      ),
      result ? h('div', { className: 'tp-success' }, result) : null,
      batch && batchHidden
        ? h(
            'div',
            { className: 'tp-success' },
            `批次 ${batch.id} · ${isRunActive(batch.status) ? '后台执行中' : '执行已结束'}`,
            h(
              'button',
              { type: 'button', className: 'tp-qs-step-link', onClick: () => setBatchHidden(false) },
              '查看进度',
            ),
          )
        : null,
      items.length === 0
        ? h(Empty, { text: '暂无测试套件', hint: '新建套件后可选择多个节点流组合执行，支持串行/并行与成员启停。' })
        : filtered.length === 0
          ? h(Empty, { text: '暂无匹配的测试套件', hint: '请调整搜索词或筛选条件。' })
          : h(
              TableFrame,
              {
                tableId: 'api-suites',
                className: 'tp-table',
                columns: [
                  { label: '编号', narrow: 'secondary' },
                  { label: '名称', narrow: 'primary' },
                  { label: '执行方式', compact: true, narrow: 'badge' },
                  { label: '成员编排', narrow: 'secondary' },
                  { label: '操作' },
                ],
              },
              h(
                'tbody',
                null,
                paged.items.map((item) => {
                  const members = membersOf(item)
                  const counts = countMembers(members)
                  const skipped = skippedText(members)
                  return h(
                    'tr',
                    { key: item.id },
                    h('td', { className: 'tp-mono' }, item.id),
                    h(
                      'td',
                      null,
                      h(
                        'div',
                        { className: 'tp-row-title-wrap' },
                        h('div', { className: 'tp-row-title-text', title: item.name }, item.name),
                        item.description ? h('div', { className: 'tp-hint' }, item.description) : null,
                        item.retryCount
                          ? h('div', { className: 'tp-hint' }, `失败自动重试：${item.retryCount} 次`)
                          : null,
                      ),
                    ),
                    h(
                      'td',
                      null,
                      h(
                        'span',
                        {
                          className: `tp-pill ${item.executionMode === 'parallel' ? 'tp-pill-green' : 'tp-pill-gray'}`,
                        },
                        modeText(item),
                      ),
                    ),
                    h(
                      'td',
                      null,
                      h('div', { className: 'tp-hint' }, `成员 ${item.scenarioIds.length} · 将执行 ${counts.runnable}`),
                      h(
                        'div',
                        { className: 'tp-hint' },
                        skipped ? `将跳过：${skipped}` : members.length === 0 ? '暂无成员' : '全部可执行',
                      ),
                    ),
                    h(
                      'td',
                      { className: 'tp-table-actions' },
                      h(RowActions, {
                        direct: [
                          {
                            label: busy ? '执行中…' : '执行',
                            disabled: busy,
                            onClick: () => {
                              void runSuite(item)
                            },
                          },
                          { label: '详情', onClick: () => openDetail(item) },
                          { label: '编辑', onClick: () => openEdit(item) },
                        ],
                        overflow: [
                          {
                            label: '复制套件',
                            disabled: busy,
                            onClick: () => {
                              void copySuite(item)
                            },
                          },
                          {
                            label: '删除',
                            danger: true,
                            onClick: () => {
                              void removeSuite(item)
                            },
                          },
                        ],
                      }),
                    ),
                  )
                }),
              ),
            ),
      h(Pager, { page: paged.page, total: filtered.length, onPage: paged.setPage }),
      batch && !batchHidden
        ? (() => {
            const counts = batch.counts ?? { total: 0, passed: 0, failed: 0, canceled: 0, interrupted: 0 }
            const pending = Math.max(
              0,
              counts.total - counts.passed - counts.failed - counts.canceled - counts.interrupted,
            )
            const finished = counts.passed + counts.failed + counts.canceled + counts.interrupted
            return h(
              Modal,
              {
                title: `套件执行进度 · ${batchSuiteName || batch.id}`,
                description: `批次 ${batch.id} · 执行环境 ${batchEnvName || '—'}`,
                onClose: () => setBatchHidden(true),
                footer: h(
                  'div',
                  { className: 'tp-flex-row tp-flex-end' },
                  isRunActive(batch.status)
                    ? h(Button, { onClick: () => setBatchHidden(true) }, '后台运行')
                    : h(Button, { onClick: () => setBatch(null) }, '关闭'),
                ),
              },
              h(
                'div',
                { className: 'tp-stack tp-gap-3' },
                h(
                  'div',
                  { className: 'tp-flex-row tp-gap-2 tp-wrap' },
                  h(Badge, { status: batch.status }),
                  h('span', { className: 'tp-hint' }, `已结束 ${finished} / 总计 ${counts.total}`),
                  batch.currentTitle && isRunActive(batch.status)
                    ? h('span', { className: 'tp-hint' }, `当前执行项：${batch.currentTitle}`)
                    : null,
                ),
                h(
                  'div',
                  { className: 'tp-hint' },
                  batch.executionMode === 'parallel'
                    ? `并行执行 · 并发上限 ${batch.concurrency ?? 1}`
                    : '串行执行 · 按成员顺序逐个运行',
                ),
                h(
                  'div',
                  { className: 'tp-progress', style: { height: 8 } },
                  h('div', {
                    className: 'tp-progress-fill',
                    style: {
                      width: `${Math.round((finished / Math.max(1, counts.total)) * 100)}%`,
                      height: '100%',
                      borderRadius: 'var(--tp-radius-pill)',
                      transition: 'width .2s ease',
                    },
                  }),
                ),
                h(
                  'div',
                  { className: 'tp-flex-row tp-gap-3 tp-wrap' },
                  h('span', { className: 'tp-hint' }, `通过 ${counts.passed}`),
                  h('span', { className: 'tp-hint' }, `失败 ${counts.failed}`),
                  h('span', { className: 'tp-hint' }, `取消 ${counts.canceled}`),
                  h('span', { className: 'tp-hint' }, `中断 ${counts.interrupted}`),
                  h('span', { className: 'tp-hint' }, `待执行 ${pending}`),
                ),
                batch.skippedTargets && batch.skippedTargets.length > 0
                  ? h(
                      'div',
                      { className: 'tp-hint' },
                      `已跳过 ${batch.skippedTargets.length} 个成员：${batch.skippedTargets
                        .map(
                          (target) =>
                            `${target.id}${target.title ? ` ${target.title}` : ''}（${skipReasonLabel(target.reason)}）`,
                        )
                        .join('、')}`,
                    )
                  : null,
                batch.error ? h(ErrorBanner, { error: batch.error }) : null,
                h(
                  'div',
                  { className: 'tp-hint' },
                  isRunActive(batch.status)
                    ? '套件正在宿主后台执行，关闭进度弹窗不会中断任务；可点击「查看进度」重新打开。'
                    : '套件执行已结束，可在运行记录中查看批次与子运行详情。',
                ),
              ),
            )
          })()
        : null,
      open
        ? h(
            Drawer,
            {
              title: editing ? `编辑测试套件 ${editing.id}` : '新建测试套件',
              onClose: () => setOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint' }, `节点流套件 · ${picked.length}/20 成员`),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setOpen(false) }, '取消'),
                  h(
                    'button',
                    { type: 'submit', form: 'tp-suite-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                    busy ? '保存中…' : '保存',
                  ),
                ),
              ),
            },
            h(
              'form',
              { id: 'tp-suite-form', className: 'tp-stack', onSubmit: submit },
              error ? h(ErrorBanner, { error }) : null,
              h(
                Field,
                { label: '名称' },
                h('input', {
                  value: name,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value),
                  required: true,
                  className: 'tp-input',
                }),
              ),
              h(
                Field,
                { label: '说明' },
                h('textarea', {
                  value: description,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value),
                  rows: 2,
                  className: 'tp-input',
                }),
              ),
              h(
                Field,
                { label: '失败自动重试次数（0–3 次，重试通过自动标注「偶发」）' },
                h('input', {
                  type: 'number',
                  min: 0,
                  max: 3,
                  value: retryCount,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                    setRetryCount(Math.min(Math.max(Number(e.target.value) || 0, 0), 3)),
                  className: 'tp-input',
                }),
              ),
              h(
                Field,
                { label: '执行模式' },
                h(
                  'div',
                  { className: 'tp-suite-mode-row' },
                  h(Seg, {
                    value: mode,
                    items: [
                      { value: 'serial', label: '串行' },
                      { value: 'parallel', label: '并行' },
                    ],
                    onChange: (next: string) => setMode(next === 'parallel' ? 'parallel' : 'serial'),
                  }),
                  mode === 'parallel'
                    ? h(
                        'label',
                        { className: 'tp-suite-concurrency' },
                        '并发上限',
                        h('input', {
                          type: 'number',
                          min: 1,
                          max: 10,
                          value: concurrency,
                          'aria-label': '并行并发上限',
                          className: 'tp-input',
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                            setConcurrency(Math.min(Math.max(Number(e.target.value) || 1, 1), 10)),
                          onBlur: () => setConcurrency((prev) => Math.min(Math.max(Number(prev) || 1, 1), 10)),
                        }),
                      )
                    : h('span', { className: 'tp-hint' }, '按成员顺序逐个执行'),
                ),
                h(
                  'div',
                  { className: 'tp-hint' },
                  mode === 'parallel'
                    ? `并行模式最多同时执行 ${concurrency} 个成员（上限 10），其余成员排队等待；停用、缺失、未确认成员自动跳过。`
                    : '串行模式按成员顺序逐个执行；停用、缺失、未确认成员自动跳过。',
                ),
              ),
              h(
                Field,
                { label: `成员编排（已选 ${picked.length}/20）` },
                h(
                  'div',
                  { className: 'tp-suite-section-head' },
                  h('span', { className: 'tp-hint' }, '拖动或用 ↑ ↓ 调整执行顺序，取消勾选可临时停用'),
                  h(
                    'div',
                    { className: 'tp-suite-inline-actions' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm tp-btn-ghost',
                        disabled: picked.length === 0,
                        onClick: () => setPickedAllEnabled(true),
                      },
                      '全部启用',
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm tp-btn-ghost',
                        disabled: picked.length === 0,
                        onClick: () => setPickedAllEnabled(false),
                      },
                      '全部停用',
                    ),
                  ),
                ),
                picked.length === 0
                  ? h(Empty, { text: '尚未选择成员', hint: '从下方候选区按用例或按接口添加节点流。' })
                  : h(
                      'div',
                      { className: 'tp-suite-order-list', 'aria-label': '已选套件成员' },
                      picked.map((id, index) => renderEditMember(id, index)),
                    ),
              ),
              h(
                Field,
                { label: '候选节点流' },
                h(
                  'div',
                  { className: 'tp-suite-candidate-head' },
                  h(Seg, {
                    value: pickMode,
                    items: [
                      { value: 'cases', label: '按用例' },
                      { value: 'interfaces', label: '按接口' },
                    ],
                    onChange: (next: string) => {
                      setPickMode(next === 'interfaces' ? 'interfaces' : 'cases')
                      setCandidatePicked([])
                    },
                  }),
                  h('input', {
                    className: 'tp-input tp-filter-search',
                    value: candidateQuery,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setCandidateQuery(e.target.value),
                    placeholder: pickMode === 'cases' ? '搜索用例编号或名称…' : '搜索接口编号、方法或路径…',
                    'aria-label': pickMode === 'cases' ? '搜索候选用例' : '搜索候选接口',
                  }),
                  pickMode === 'cases'
                    ? h(
                        Select,
                        {
                          className: 'tp-select',
                          value: candidateStatus,
                          onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                            setCandidateStatus(e.target.value as 'all' | 'confirmed' | 'draft'),
                          'aria-label': '候选状态筛选',
                        },
                        h('option', { value: 'all' }, '全部状态'),
                        h('option', { value: 'confirmed' }, '已确认'),
                        h('option', { value: 'draft' }, '草稿'),
                      )
                    : null,
                ),
                pickMode === 'cases'
                  ? candidateScenarios.length === 0
                    ? h(Empty, { text: '暂无匹配的节点流用例', hint: '调整搜索条件或先在「测试用例」创建并确认用例。' })
                    : h(
                        'div',
                        { className: 'tp-suite-candidate-list', 'aria-label': '候选节点流用例' },
                        candidateScenarios.map((scenario) => {
                          const confirmed = scenario.status === 'confirmed'
                          const already = picked.includes(scenario.id)
                          const checked = candidatePicked.includes(scenario.id)
                          return h(
                            'label',
                            {
                              key: scenario.id,
                              className: `tp-suite-candidate-row${!confirmed || already ? ' is-disabled' : ''}`,
                            },
                            h('input', {
                              type: 'checkbox',
                              checked,
                              disabled: !confirmed || already,
                              'aria-label': `选择用例 ${scenario.id}`,
                              onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                setCandidatePicked((prev) =>
                                  event.target.checked
                                    ? [...prev, scenario.id]
                                    : prev.filter((value) => value !== scenario.id),
                                ),
                            }),
                            h('span', { className: 'tp-suite-candidate-name' }, `${scenario.id} · ${scenario.name}`),
                            confirmed
                              ? already
                                ? h('span', { className: 'tp-pill tp-pill-green' }, '已添加')
                                : null
                              : h('span', { className: 'tp-pill tp-pill-amber' }, '草稿不可选'),
                          )
                        }),
                      )
                  : candidateInterfaces.length === 0
                    ? h(Empty, { text: '暂无匹配的接口', hint: '先在「接口管理」维护接口并关联已确认用例。' })
                    : h(
                        'div',
                        { className: 'tp-suite-candidate-list', 'aria-label': '候选接口' },
                        candidateInterfaces.map((iface) => {
                          const linked = linkedConfirmedScenarios(iface.id)
                          const allAdded = linked.length > 0 && linked.every((scenario) => picked.includes(scenario.id))
                          const checked = candidatePicked.includes(iface.id)
                          return h(
                            'label',
                            {
                              key: iface.id,
                              className: `tp-suite-candidate-row${linked.length === 0 || allAdded ? ' is-disabled' : ''}`,
                            },
                            h('input', {
                              type: 'checkbox',
                              checked,
                              disabled: linked.length === 0 || allAdded,
                              'aria-label': `选择接口 ${iface.id}`,
                              onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                setCandidatePicked((prev) =>
                                  event.target.checked
                                    ? [...prev, iface.id]
                                    : prev.filter((value) => value !== iface.id),
                                ),
                            }),
                            h(
                              'span',
                              { className: 'tp-suite-candidate-name' },
                              `${iface.method} ${iface.path} · ${iface.name}（${linked.length} 个已确认关联用例）`,
                            ),
                            allAdded
                              ? h('span', { className: 'tp-pill tp-pill-green' }, '已全部添加')
                              : linked.length === 0
                                ? h('span', { className: 'tp-pill tp-pill-gray' }, '无已确认用例')
                                : null,
                          )
                        }),
                      ),
                h(
                  'div',
                  { className: 'tp-suite-candidate-foot' },
                  h(
                    'span',
                    { className: 'tp-hint' },
                    pickMode === 'cases'
                      ? '仅可添加已确认用例；草稿需先确认，已添加或草稿用例不可选。'
                      : '勾选接口后点击添加，将加入该接口关联的全部已确认用例。',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn',
                      disabled: candidatePicked.length === 0,
                      onClick: addCandidates,
                    },
                    `添加所选（${candidatePicked.length}）`,
                  ),
                ),
              ),
            ),
          )
        : null,
      detail
        ? h(
            Drawer,
            {
              title: `测试套件详情 · ${detail.name}`,
              subtitle: `${detail.id} · 版本 v${detail.version ?? 1} · ${modeText(detail)}`,
              onClose: () => setDetailSource(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint' }, `成员 ${detailMembers.length} · 已停用 ${detailDisabled.length}`),
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setDetailSource(null) }, '关闭'),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              detailError ? h(ErrorBanner, { error: detailError }) : null,
              h(
                'div',
                { className: 'tp-tabs', role: 'tablist', 'aria-label': '套件详情页签' },
                detailTabs.map((tab) =>
                  h(
                    'button',
                    {
                      key: tab.value,
                      type: 'button',
                      role: 'tab',
                      'aria-selected': detailTab === tab.value,
                      className: `tp-tab${detailTab === tab.value ? ' active' : ''}`,
                      onClick: () => setDetailTab(tab.value),
                    },
                    tab.label,
                  ),
                ),
              ),
              detailTab === 'members'
                ? (() => {
                    const members = previewMembers(detailMembers, detailDisabled)
                    const counts = countMembers(members)
                    const skipped = skippedText(members)
                    return h(
                      'div',
                      { className: 'tp-stack' },
                      h(
                        'div',
                        { className: 'tp-drawer-section' },
                        h(
                          'div',
                          { className: 'tp-flex-row tp-gap-2 tp-wrap' },
                          h('span', { className: 'tp-pill tp-pill-gray' }, modeText(detail)),
                          h('span', { className: 'tp-pill tp-pill-green' }, `将执行 ${counts.runnable}`),
                          h(
                            'span',
                            { className: `tp-pill ${counts.skipped > 0 ? 'tp-pill-amber' : 'tp-pill-gray'}` },
                            `将跳过 ${counts.skipped}`,
                          ),
                        ),
                        h(
                          'div',
                          { className: 'tp-hint' },
                          skipped
                            ? `跳过原因：${skipped}。修改后用「保存编排」写回套件。`
                            : '全部成员可执行；禁用成员、缺失资产与未确认用例不会被执行且不会计入进度总数。',
                        ),
                      ),
                      h(
                        'div',
                        { className: 'tp-suite-section-head' },
                        h('span', { className: 'tp-hint' }, '拖动或用 ↑ ↓ 调整执行顺序，取消勾选可临时停用'),
                        h(
                          'div',
                          { className: 'tp-suite-inline-actions' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm tp-btn-ghost',
                              disabled: detailMembers.length === 0,
                              onClick: () => setDetailAllEnabled(true),
                            },
                            '全部启用',
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm tp-btn-ghost',
                              disabled: detailMembers.length === 0,
                              onClick: () => setDetailAllEnabled(false),
                            },
                            '全部停用',
                          ),
                        ),
                      ),
                      detailMembers.length === 0
                        ? h(Empty, { text: '该套件暂无成员', hint: '可在「编辑」中添加节点流成员。' })
                        : h(
                            'div',
                            { className: 'tp-suite-order-list', 'aria-label': '详情套件成员' },
                            detailMembers.map((id, index) => renderDetailMember(id, index)),
                          ),
                      h(
                        'div',
                        { className: 'tp-suite-detail-save' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-primary',
                            disabled: busy,
                            onClick: () => {
                              void saveDetailComposition()
                            },
                          },
                          busy ? '保存中…' : '保存编排',
                        ),
                      ),
                    )
                  })()
                : detailTab === 'runs'
                  ? h(
                      'div',
                      { className: 'tp-stack' },
                      detailLoading
                        ? h('div', { className: 'tp-hint' }, '正在加载运行历史…')
                        : detailRuns.length === 0
                          ? h(Empty, { text: '暂无运行历史', hint: '执行该套件后，批次会记录在这里。' })
                          : h(
                              'div',
                              { className: 'tp-suite-run-list' },
                              detailRuns.map((entry) =>
                                h(
                                  'div',
                                  { key: entry.id, className: 'tp-suite-run-card' },
                                  h(
                                    'div',
                                    { className: 'tp-flex-row tp-gap-2 tp-wrap' },
                                    h('span', { className: 'tp-mono' }, entry.id),
                                    h(Badge, { status: entry.status }),
                                    h('span', { className: 'tp-hint' }, fmtTime(entry.createdAt)),
                                  ),
                                  h(
                                    'div',
                                    { className: 'tp-hint' },
                                    `${entry.executionMode === 'parallel' ? `并行 · 并发上限 ${entry.concurrency ?? 1}` : '串行'} · 通过 ${entry.counts?.passed ?? 0} / 失败 ${entry.counts?.failed ?? 0} / 总计 ${entry.counts?.total ?? 0}`,
                                  ),
                                  entry.skippedTargets && entry.skippedTargets.length > 0
                                    ? h(
                                        'div',
                                        { className: 'tp-hint' },
                                        `跳过成员：${entry.skippedTargets
                                          .map(
                                            (target) =>
                                              `${target.id}${target.title ? ` ${target.title}` : ''}（${skipReasonLabel(target.reason)}）`,
                                          )
                                          .join('、')}`,
                                      )
                                    : null,
                                  entry.error ? h(ErrorBanner, { error: entry.error }) : null,
                                ),
                              ),
                            ),
                    )
                  : detailPlans.length === 0
                    ? h(Empty, {
                        text: '暂无引用该套件的执行计划',
                        hint: '在「执行计划」创建计划并绑定该套件后会显示在这里。',
                      })
                    : h(
                        'div',
                        { className: 'tp-suite-plan-list' },
                        detailPlans.map((plan) =>
                          h(
                            'div',
                            { key: plan.id, className: 'tp-suite-plan-card' },
                            h(
                              'div',
                              { className: 'tp-flex-row tp-gap-2 tp-wrap' },
                              h('span', { className: 'tp-mono' }, plan.id),
                              h('strong', null, plan.name),
                              h(
                                'span',
                                { className: `tp-pill ${plan.enabled ? 'tp-pill-green' : 'tp-pill-gray'}` },
                                plan.enabled ? '已启用' : '已停用',
                              ),
                            ),
                            h(
                              'div',
                              { className: 'tp-hint' },
                              `Cron：${plan.cron} · 下次执行 ${fmtTime(plan.nextRunAt)} · 最近执行 ${fmtTime(plan.lastRunAt)}${plan.lastStatus ? `（${plan.lastStatus}）` : ''}`,
                            ),
                            plan.lastError ? h(ErrorBanner, { error: plan.lastError }) : null,
                          ),
                        ),
                      ),
            ),
          )
        : null,
    )
  }

  function PlansPage(props: { moduleKind?: 'scenario' | 'web' | 'app' }): JSX.Element {
    const moduleKind = props?.moduleKind
    const scopeKey = moduleKind === 'web' ? 'web' : moduleKind === 'app' ? 'app' : 'api'
    const list = useLoad<{ items: PlanItem[] }>(() => call('/tp/api/plans'), [])
    const suites = useLoad<{ items: SuiteItem[] }>(() => call('/tp/api/suites'), [])
    const environments = useLoad<{ items: Array<{ id: string; name: string; scope?: string }> }>(
      () =>
        call(
          moduleKind === 'web'
            ? '/tp/api/environments?scope=web'
            : moduleKind === 'app'
              ? '/tp/api/environments'
              : '/tp/api/environments?scope=api',
        ),
      [moduleKind],
    )
    const appProfiles = useLoad<{ items: Array<{ id: string; name: string; packageName: string; envTag: string }> }>(
      () => call('/tp/api/app/profiles'),
      [],
    )
    const [open, setOpen] = useState(false)
    const [editing, setEditing] = useState<PlanItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [suiteIds, setSuiteIds] = useState<string[]>([])
    const [cron, setCron] = useState('0 9 * * 1-5')
    const [enabled, setEnabled] = useState(false)
    const [scheduleEnv, setScheduleEnv] = useState('')
    const [appProfileId, setAppProfileId] = useState('')
    const [runEnv, setRunEnv] = useState('')
    const [errs, setErrs] = useState<Record<string, string>>({})
    const [message, setMessage] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [query, setQuery] = usePageMemory(`${scopeKey}-plans:query`, '')
    const [enabledFilter, setEnabledFilter] = usePageMemory<'' | 'enabled' | 'disabled' | 'paused'>(
      `${scopeKey}-plans:enabled`,
      '',
    )
    const [candidateQuery, setCandidateQuery] = useState('')
    const [dragSuiteId, setDragSuiteId] = useState('')
    const [detailOpen, setDetailOpen] = useState(false)
    const [detailData, setDetailData] = useState<PlanDetailData | null>(null)
    const [detailLoading, setDetailLoading] = useState(false)
    const [detailError, setDetailError] = useState<string | null>(null)

    const allItems = list.data?.items ?? []
    const allSuiteItems = suites.data?.items ?? []
    const envItems = environments.data?.items ?? []
    const appProfileItems = appProfiles.data?.items ?? []
    const suiteById = new Map(allSuiteItems.map((entry) => [entry.id, entry]))
    const envById = new Map(envItems.map((entry) => [entry.id, entry]))
    const kindOf = (suite: SuiteItem | undefined): 'scenario' | 'web' | 'app' =>
      suite?.kind === 'web' ? 'web' : suite?.kind === 'app' ? 'app' : 'scenario'
    const kindLabel = (kind: 'scenario' | 'web' | 'app'): string =>
      kind === 'web' ? 'Web 套件' : kind === 'app' ? 'APP 套件' : '接口自动化套件'
    const suiteIdsOf = (item: PlanItem): string[] =>
      item.suiteIds?.length ? item.suiteIds : item.suiteId ? [item.suiteId] : []
    const membersOfSuite = (suite: SuiteItem): string[] => {
      const kind = kindOf(suite)
      return kind === 'web' ? suite.webScriptIds : kind === 'app' ? suite.appScriptIds : suite.scenarioIds
    }
    const suiteItems = moduleKind ? allSuiteItems.filter((entry) => kindOf(entry) === moduleKind) : allSuiteItems
    const items = moduleKind
      ? allItems.filter((item) => {
          const bound = suiteIdsOf(item)
            .map((suiteId) => suiteById.get(suiteId))
            .filter((entry): entry is SuiteItem => Boolean(entry))
          if (bound.length === 0) return moduleKind === 'scenario'
          return bound.some((entry) => kindOf(entry) === moduleKind)
        })
      : allItems
    const isPaused = (item: PlanItem): boolean => Boolean(item.paused || item.lastError)
    const stateOf = (item: PlanItem): 'enabled' | 'disabled' | 'paused' =>
      item.enabled ? 'enabled' : isPaused(item) ? 'paused' : 'disabled'
    const stateLabel = (state: 'enabled' | 'disabled' | 'paused'): string =>
      state === 'enabled' ? '已启用' : state === 'disabled' ? '未启用' : '已暂停'
    const stateClass = (state: 'enabled' | 'disabled' | 'paused'): string =>
      state === 'enabled' ? 'tp-pill-green' : state === 'paused' ? 'tp-pill-amber' : 'tp-pill-gray'
    const runStatusLabel = (status?: string | null): string => {
      if (!status) return '未执行'
      if (status === 'passed') return '通过'
      if (status === 'failed' || status === 'error') return '失败'
      if (status === 'running') return '执行中'
      if (status === 'queued') return '排队中'
      if (status === 'canceled') return '已取消'
      if (status === 'interrupted') return '已中断'
      if (status === 'partial') return '部分完成'
      return status
    }
    const runStatusClass = (status?: string | null): string =>
      !status
        ? 'tp-pill-gray'
        : status === 'passed'
          ? 'tp-pill-green'
          : status === 'failed' || status === 'error'
            ? 'tp-pill-red'
            : status === 'running'
              ? 'tp-pill-blue'
              : 'tp-pill-amber'
    const durationText = (ms?: number | null): string => {
      if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—'
      if (ms < 1000) return `${Math.round(ms)} ms`
      return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`
    }
    const kw = query.trim().toLowerCase()
    const activeFilters = (query ? 1 : 0) + (enabledFilter ? 1 : 0)
    const filtered = items.filter((item) => {
      if (enabledFilter && stateOf(item) !== enabledFilter) return false
      if (kw) {
        const ids = suiteIdsOf(item)
        const suiteText = ids.map((suiteId) => `${suiteId} ${suiteById.get(suiteId)?.name ?? ''}`).join(' ')
        const envName = item.environmentId ? (envById.get(item.environmentId)?.name ?? '') : ''
        const text =
          `${item.id} ${item.name} ${item.description ?? ''} ${ids.join(' ')} ${suiteText} ${item.suiteId ?? ''} ${envName} ${item.cron}`.toLowerCase()
        if (!text.includes(kw)) return false
      }
      return true
    })
    const paged = usePaged(filtered)
    const selectedSuites = suiteIds
      .map((suiteId) => suiteById.get(suiteId))
      .filter((entry): entry is SuiteItem => Boolean(entry))
    const selectedKind = selectedSuites[0] ? kindOf(selectedSuites[0]) : (moduleKind ?? 'scenario')
    const isAppSuite = selectedKind === 'app'
    const selectedProfile = appProfileItems.find((entry) => entry.id === appProfileId)
    const candidateKw = candidateQuery.trim().toLowerCase()
    const candidates = suiteItems.filter((entry) => {
      if (suiteIds.includes(entry.id)) return false
      if (!candidateKw) return true
      return `${entry.id} ${entry.name} ${entry.description ?? ''}`.toLowerCase().includes(candidateKw)
    })
    const selectedMemberCount = selectedSuites.reduce((sum, entry) => sum + membersOfSuite(entry).length, 0)
    const uniqueMemberCount = new Set(selectedSuites.flatMap((entry) => membersOfSuite(entry))).size
    const disabledMemberCount = selectedSuites.reduce(
      (sum, entry) => sum + (entry.disabledIds ?? []).filter((id) => membersOfSuite(entry).includes(id)).length,
      0,
    )
    const duplicateCount = Math.max(0, selectedMemberCount - uniqueMemberCount)

    const addSuite = (suiteId: string): void => {
      setSuiteIds((prev) => (prev.includes(suiteId) ? prev : [...prev, suiteId]))
      setErrs((prev) => ({ ...prev, suiteIds: '' }))
    }
    const removeSuite = (suiteId: string): void => {
      setSuiteIds((prev) => prev.filter((id) => id !== suiteId))
    }
    const moveSuite = (suiteId: string, direction: -1 | 1): void => {
      setSuiteIds((prev) => {
        const index = prev.indexOf(suiteId)
        const target = index + direction
        if (index < 0 || target < 0 || target >= prev.length) return prev
        const next = [...prev]
        ;[next[index], next[target]] = [next[target]!, next[index]!]
        return next
      })
    }
    const dropSuite = (targetId: string, sourceId: string): void => {
      if (!sourceId || sourceId === targetId) return
      setSuiteIds((prev) => {
        if (!prev.includes(sourceId) || !prev.includes(targetId)) return prev
        const next = prev.filter((id) => id !== sourceId)
        const targetIndex = next.indexOf(targetId)
        next.splice(targetIndex, 0, sourceId)
        return next
      })
    }
    const resetForm = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setSuiteIds([])
      setCron('0 9 * * 1-5')
      setEnabled(false)
      setScheduleEnv('')
      setAppProfileId('')
      setCandidateQuery('')
      setDragSuiteId('')
      setErrs({})
    }
    const openCreate = (): void => {
      resetForm()
      setError(null)
      setOpen(true)
    }
    const openEdit = (item: PlanItem): void => {
      setEditing(item)
      setName(item.name)
      setDescription(item.description ?? '')
      setSuiteIds(suiteIdsOf(item))
      setCron(item.cron)
      setEnabled(item.enabled)
      setScheduleEnv(item.environmentId ?? '')
      setAppProfileId(item.appProfileId ?? '')
      setCandidateQuery('')
      setDragSuiteId('')
      setErrs({})
      setError(null)
      setOpen(true)
    }
    const validate = (): boolean => {
      const next: Record<string, string> = {}
      if (!name.trim()) next.name = '请填写计划名称'
      if (suiteIds.length === 0) next.suiteIds = '请至少选择一个测试套件'
      const kinds = new Set(selectedSuites.map((entry) => kindOf(entry)))
      if (kinds.size > 1) next.suiteIds = '同一执行计划只能绑定同类型测试套件'
      if (enabled && !scheduleEnv) next.scheduleEnv = '启用定时执行前请选择执行环境'
      const cronParts = cron.trim()
        ? cron
            .trim()
            .split(/\s+/)
            .filter((part) => part.length > 0)
        : []
      if (cronParts.length === 0) next.cron = '请填写 cron 执行时间'
      else if (cronParts.length !== 5) next.cron = 'cron 表达式需要 5 段（分 时 日 月 周）'
      if (enabled && selectedKind === 'app' && selectedProfile?.envTag === 'prod') {
        next.appProfileId = '生产环境（prod）应用档案永久禁止启用定时计划，请切换为 dev/test 档案'
      }
      setErrs(next)
      return Object.keys(next).length === 0
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!validate()) return
      if (enabled) {
        const ok = await confirmDialog(
          '启用执行计划将签发 L2 计划授权凭证，并按 cron 在当前宿主进程存活期间自动执行。套件、环境或并发参数变更后凭证自动失效，需重新签发。',
          { title: '启用执行计划', confirmLabel: '签发并启用' },
        )
        if (!ok) return
      }
      setBusy(true)
      setError(null)
      try {
        // 先保存为停用状态；若用户勾选启用，再针对最终绑定内容签发 L2 凭证并二次启用，
        // 避免凭证绑定旧套件/环境版本而立即失效。
        const payload = {
          name: name.trim(),
          description: description.trim(),
          suiteIds,
          environmentId: scheduleEnv || null,
          appProfileId: isAppSuite ? appProfileId || null : null,
          cron: cron.trim(),
          enabled: false,
        }
        let savedItem: PlanItem | undefined
        if (editing) {
          const saved = await call<{ item?: PlanItem }>('/tp/api/plans/' + editing.id, {
            method: 'PATCH',
            body: JSON.stringify({
              ...payload,
              ...(typeof editing.version === 'number' ? { expectedVersion: editing.version } : {}),
            }),
          })
          savedItem = saved.item ?? editing
        } else {
          const saved = await call<{ item?: PlanItem }>('/tp/api/plans', {
            method: 'POST',
            body: JSON.stringify(payload),
          })
          savedItem = saved.item
        }
        if (enabled && savedItem?.id) {
          const credentialId = await issuePlanCredential(savedItem.id)
          const enabledSaved = await call<{ item?: PlanItem }>('/tp/api/plans/' + savedItem.id, {
            method: 'PATCH',
            body: JSON.stringify({
              enabled: true,
              authCredentialId: credentialId,
              environmentId: scheduleEnv || null,
              ...(typeof savedItem.version === 'number' ? { expectedVersion: savedItem.version } : {}),
            }),
          })
          savedItem = enabledSaved.item ?? savedItem
        }
        setOpen(false)
        setMessage(
          enabled
            ? `${editing ? '执行计划已更新' : '执行计划已创建'}并启用（已签发 L2 计划授权凭证）`
            : editing
              ? '执行计划已更新'
              : '执行计划已创建',
        )
        resetForm()
        await list.reload()
        if (detailOpen && editing) await loadDetail(editing.id)
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
    }
    const issuePlanCredential = async (planId: string): Promise<string> => {
      const issued = await call<{ credential?: { id?: string } }>('/tp/api/credentials/issue', {
        method: 'POST',
        body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: planId }),
      })
      if (!issued.credential?.id) throw new Error('签发计划授权凭证失败：服务未返回凭证编号')
      return issued.credential.id
    }
    const loadDetail = async (planId: string): Promise<void> => {
      setDetailError(null)
      setDetailLoading(true)
      try {
        const data = await call<PlanDetailData>(`/tp/api/plans/${encodeURIComponent(planId)}/detail`)
        setDetailData(data)
      } catch (err) {
        setDetailError(toErrorMessage(err))
      } finally {
        setDetailLoading(false)
      }
    }
    const openDetail = (item: PlanItem): void => {
      setDetailOpen(true)
      setDetailData(null)
      void loadDetail(item.id)
    }
    const reloadAfterPlanChange = async (planId?: string): Promise<void> => {
      await list.reload()
      if (planId && detailOpen) await loadDetail(planId)
    }
    const runPlan = async (item: PlanItem): Promise<void> => {
      const environmentId = runEnv || item.environmentId || ''
      if (!environmentId) {
        setError('该计划未绑定执行环境：请先在工具栏选择执行环境，或编辑计划绑定环境')
        return
      }
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const res: {
          results?: Array<{ runId: string; status: string }>
          batchRun?: { id: string; status: string; counts?: { total: number; passed: number; failed: number } }
        } = await call('/tp/api/plans/' + item.id + '/run', {
          method: 'POST',
          body: JSON.stringify({ environmentId }),
        })
        const env = envItems.find((entry) => entry.id === environmentId)
        const envLabel = env ? env.id + ' · ' + env.name : environmentId
        if (res.batchRun) {
          const counts = res.batchRun.counts
          setMessage(
            `执行计划已执行：批次 ${res.batchRun.id} · ${runStatusLabel(res.batchRun.status)}` +
              (counts ? `（共 ${counts.total}，通过 ${counts.passed}，失败 ${counts.failed}）` : '') +
              ` · 环境 ${envLabel}`,
          )
        } else {
          const results = res.results ?? []
          setMessage(
            `已执行 ${results.length} 项（环境 ${envLabel}）：` +
              results.map((entry) => entry.runId + '(' + entry.status + ')').join('、'),
          )
        }
        await reloadAfterPlanChange(item.id)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const toggle = async (item: PlanItem): Promise<void> => {
      setError(null)
      if (!item.enabled) {
        if (!item.environmentId && !runEnv) {
          setError('启用定时执行前请先为计划绑定执行环境，或在工具栏选择立即执行环境')
          return
        }
        const ok = await confirmDialog(
          `启用执行计划「${item.name}」将签发 L2 计划授权凭证，并按 cron 在当前宿主进程存活期间自动执行。是否继续？`,
          { title: '启用执行计划', confirmLabel: '签发并启用' },
        )
        if (!ok) return
      }
      setBusy(true)
      try {
        const authCredentialId = item.enabled ? undefined : await issuePlanCredential(item.id)
        await call('/tp/api/plans/' + item.id, {
          method: 'PATCH',
          body: JSON.stringify({
            enabled: !item.enabled,
            environmentId: item.environmentId ?? (runEnv || null),
            ...(authCredentialId ? { authCredentialId } : {}),
            ...(item.appProfileId !== undefined ? { appProfileId: item.appProfileId } : {}),
            ...(typeof item.version === 'number' ? { expectedVersion: item.version } : {}),
          }),
        })
        setMessage(
          item.enabled
            ? '执行计划已停用'
            : `执行计划已启用（已签发 L2 计划授权凭证${authCredentialId ? ' ' + authCredentialId : ''}）`,
        )
        await reloadAfterPlanChange(item.id)
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
    }
    const toggleMember = async (member: PlanMemberDetail, enabledValue: boolean): Promise<void> => {
      if (!detailData) return
      setBusy(true)
      setDetailError(null)
      try {
        await call(`/tp/api/plans/${encodeURIComponent(detailData.plan.id)}/members/${encodeURIComponent(member.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled: enabledValue }),
        })
        setMessage(`已${enabledValue ? '启用' : '停用'}用例 ${member.id}（同步所有引用该用例的套件）`)
        await Promise.all([list.reload(), suites.reload(), loadDetail(detailData.plan.id)])
      } catch (err) {
        setDetailError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const removePlan = async (item: PlanItem): Promise<void> => {
      const ok = await confirmDialog('删除执行计划「' + item.name + '」？删除后将不再按 cron 调度。', {
        title: '删除执行计划',
      })
      if (!ok) return
      setError(null)
      try {
        await call('/tp/api/plans/' + item.id, { method: 'DELETE' })
        setMessage('执行计划已删除')
        if (detailData?.plan.id === item.id) setDetailOpen(false)
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }
    const openSuitePage = (suiteId: string): void => {
      setDetailOpen(false)
      if (moduleKind === 'web') navigateWorkbench('web', 'suite')
      else if (moduleKind === 'app') navigateWorkbench('app', 'serial-suites')
      else requestPageAction('api', 'suites', 'api:open-suite', { suiteId })
    }
    const detailPlan = detailData?.plan ?? null
    const detailSuites = detailData?.suites ?? []
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '计划总数', value: items.length, hint: '当前模块执行计划' }),
        h(StatCard, {
          label: '已启用',
          value: items.filter((item) => stateOf(item) === 'enabled').length,
          hint: '按 cron 自动调度',
          accent: 'success',
        }),
        h(StatCard, {
          label: '未启用',
          value: items.filter((item) => stateOf(item) === 'disabled').length,
          hint: '仅支持手动运行',
        }),
        h(StatCard, {
          label: '已暂停',
          value: items.filter((item) => stateOf(item) === 'paused').length,
          hint: '授权失效或执行异常',
          accent: items.some((item) => stateOf(item) === 'paused') ? 'warning' : undefined,
        }),
      ),
      h(
        'div',
        { className: 'tp-toolbar' },
        h(
          'div',
          { className: 'tp-toolbar-info' },
          h(
            'strong',
            null,
            `执行计划（${filtered.length}${filtered.length !== items.length ? `/${items.length}` : ''}）`,
          ),
          h(InfoTip, {
            text: '按 cron 定时执行（插件运行期间生效）或立即执行；支持多套件按顺序去重执行，工具栏环境优先于计划绑定环境。',
          }),
        ),
        h(
          'div',
          { className: 'tp-toolbar-actions' },
          h(
            Select,
            {
              className: 'tp-select',
              value: runEnv,
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setRunEnv(e.target.value),
              'aria-label': '立即执行环境',
            },
            h('option', { value: '' }, envItems.length > 0 ? '选择执行环境' : '无可用环境'),
            ...envItems.map((env) => h('option', { key: env.id, value: env.id }, env.id + ' · ' + env.name)),
          ),
          h('button', { className: 'tp-btn tp-btn-primary', onClick: openCreate }, '新建计划'),
        ),
      ),
      h(
        FilterBar,
        {
          activeCount: activeFilters,
          onReset: () => {
            setQuery('')
            setEnabledFilter('')
          },
        },
        h('input', {
          className: 'tp-input tp-filter-search',
          value: query,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
          placeholder: '请输入计划名称、编号、套件或环境…',
          'aria-label': '搜索执行计划',
        }),
        h(
          Select,
          {
            className: 'tp-select',
            value: enabledFilter,
            onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
              setEnabledFilter(e.target.value as '' | 'enabled' | 'disabled' | 'paused'),
            'aria-label': '按启用状态筛选',
          },
          h('option', { value: '' }, '全部状态'),
          h('option', { value: 'enabled' }, '已启用'),
          h('option', { value: 'disabled' }, '未启用'),
          h('option', { value: 'paused' }, '已暂停'),
        ),
      ),
      message ? h('div', { className: 'tp-success' }, message) : null,
      items.length === 0
        ? h(Empty, {
            text: '暂无执行计划',
            hint: '新建计划并选择一个或多个套件，系统按加入顺序去重执行用例。',
          })
        : filtered.length === 0
          ? h(Empty, { text: '暂无匹配的执行计划', hint: '请调整搜索词或筛选条件。' })
          : h(
              TableFrame,
              {
                tableId: `${scopeKey}-plans`,
                className: 'tp-table',
                columns: [
                  { label: '编号', narrow: 'secondary' },
                  { label: '计划名称与编号', narrow: 'primary' },
                  { label: '套件数', compact: true, narrow: 'badge' },
                  { label: '执行环境', compact: true, narrow: 'hidden' },
                  { label: '执行时间', optional: true, narrow: 'hidden' },
                  { label: '更新时间', optional: true, narrow: 'hidden' },
                  { label: '状态', compact: true, narrow: 'badge' },
                  { label: '操作' },
                ],
              },
              h(
                'tbody',
                null,
                paged.items.map((item) => {
                  const ids = suiteIdsOf(item)
                  const e = item.environmentId ? envById.get(item.environmentId) : undefined
                  const state = stateOf(item)
                  return h(
                    'tr',
                    { key: item.id, className: 'tp-plan-row', 'data-testid': `plan-row-${item.id}` },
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
                            className: 'tp-plan-name-btn',
                            'aria-label': `查看计划详情 ${item.id}`,
                            onClick: () => openDetail(item),
                          },
                          item.name,
                        ),
                        h(
                          'div',
                          { className: 'tp-hint' },
                          item.id + ' · ' + (item.description?.trim() || '暂无计划描述'),
                        ),
                        item.lastError
                          ? h(
                              'div',
                              { className: 'tp-hint tp-text-danger', title: item.lastError },
                              '上次失败：' + item.lastError.slice(0, 60),
                            )
                          : null,
                      ),
                    ),
                    h(
                      'td',
                      null,
                      h('span', { className: 'tp-pill tp-pill-blue' }, `${ids.length} 个套件`),
                      h(
                        'div',
                        { className: 'tp-hint tp-plan-suite-names' },
                        ids.map((suiteId) => suiteById.get(suiteId)?.name ?? suiteId).join('、') || '—',
                      ),
                    ),
                    h(
                      'td',
                      null,
                      item.environmentId
                        ? h(EntityRef, { id: item.environmentId, name: e?.name ?? item.environmentId })
                        : '—',
                      item.appProfileId
                        ? h(
                            'div',
                            { className: 'tp-hint' },
                            'APP档案：' +
                              (appProfileItems.find((profile) => profile.id === item.appProfileId)?.name ??
                                item.appProfileId),
                          )
                        : null,
                    ),
                    h('td', { className: 'tp-mono' }, item.cron),
                    h(
                      'td',
                      null,
                      h(
                        'span',
                        { className: 'tp-hint' },
                        item.lastRunAt ? '最近 ' + nowText(item.lastRunAt) : '尚未执行',
                      ),
                      h('div', { className: 'tp-mono' }, item.nextRunAt ? '下次 ' + nowText(item.nextRunAt) : '—'),
                    ),
                    h('td', { className: 'tp-mono' }, nowText(item.updatedAt)),
                    h(
                      'td',
                      null,
                      h('span', { className: `tp-pill ${stateClass(state)}` }, stateLabel(state)),
                      item.lastStatus
                        ? h('div', { className: 'tp-hint' }, '最近结果：' + runStatusLabel(item.lastStatus))
                        : null,
                      item.scheduleError ? h('div', { className: 'tp-hint tp-text-danger' }, item.scheduleError) : null,
                    ),
                    h(
                      'td',
                      { className: 'tp-table-actions' },
                      h(RowActions, {
                        direct: [
                          {
                            label: '立即执行',
                            disabled: busy,
                            onClick: () => {
                              void runPlan(item)
                            },
                          },
                          { label: '详情', onClick: () => openDetail(item) },
                        ],
                        overflow: [
                          { label: '编辑', onClick: () => openEdit(item) },
                          {
                            label: item.enabled ? '停用' : '启用',
                            onClick: () => {
                              void toggle(item)
                            },
                          },
                          {
                            label: '删除',
                            danger: true,
                            onClick: () => {
                              void removePlan(item)
                            },
                          },
                        ],
                      }),
                    ),
                  )
                }),
              ),
            ),
      h(Pager, { page: paged.page, total: filtered.length, onPage: paged.setPage }),
      open
        ? h(
            Drawer,
            {
              title: editing ? '编辑执行计划 ' + editing.id : '新建执行计划',
              onClose: () => setOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint' }, enabled ? '保存后按 cron 自动调度' : '保存为未启用'),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setOpen(false) }, '取消'),
                  h(
                    'button',
                    { type: 'submit', form: 'tp-plan-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                    busy ? '保存中…' : '保存',
                  ),
                ),
              ),
            },
            h(
              'form',
              { id: 'tp-plan-form', noValidate: true, onSubmit: submit, className: 'tp-plan-form' },
              error ? h(ErrorBanner, { error }) : null,
              h(
                Field,
                { label: '名称' },
                h('input', {
                  value: name,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value),
                  className: 'tp-input' + (errs.name ? ' tp-input-err' : ''),
                  'aria-label': '计划名称',
                }),
                errs.name ? h('div', { className: 'tp-field-err' }, errs.name) : null,
              ),
              h(
                Field,
                { label: '默认执行环境（定时执行必选）' },
                h(
                  Select,
                  {
                    value: scheduleEnv,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setScheduleEnv(e.target.value),
                    className: 'tp-select',
                    'aria-label': '计划绑定环境',
                  },
                  h('option', { value: '' }, '选择执行环境'),
                  ...envItems.map((env) => h('option', { key: env.id, value: env.id }, env.id + ' · ' + env.name)),
                ),
                errs.scheduleEnv ? h('div', { className: 'tp-field-err' }, errs.scheduleEnv) : null,
              ),
              h(
                Field,
                { label: '计划描述' },
                h('input', {
                  value: description,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDescription(e.target.value),
                  className: 'tp-input',
                  'aria-label': '计划描述',
                  placeholder: '例如：接口测试全量回归',
                }),
              ),
              h(
                Field,
                { label: `测试套件（已选 ${suiteIds.length} 个，拖动调整执行顺序）` },
                h(
                  'div',
                  { className: 'tp-plan-picker' },
                  h(
                    'div',
                    { className: 'tp-plan-picker-panel' },
                    h('div', { className: 'tp-plan-picker-title' }, `可选套件（${candidates.length}）`),
                    h('input', {
                      className: 'tp-input tp-filter-search',
                      value: candidateQuery,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setCandidateQuery(e.target.value),
                      placeholder: '搜索套件名称或编号',
                      'aria-label': '搜索可选套件',
                    }),
                    candidates.length === 0
                      ? h(
                          'div',
                          { className: 'tp-hint tp-plan-picker-empty' },
                          candidateQuery ? '未找到匹配套件' : '没有更多可选套件',
                        )
                      : h(
                          'div',
                          { className: 'tp-plan-candidate-list' },
                          ...candidates.map((suite) =>
                            h(
                              'div',
                              {
                                key: suite.id,
                                className: 'tp-plan-candidate-row',
                                'data-testid': `plan-candidate-${suite.id}`,
                              },
                              h(
                                'div',
                                { className: 'tp-plan-candidate-main' },
                                h('strong', null, `${suite.id} · ${suite.name}`),
                                h(
                                  'span',
                                  { className: 'tp-hint' },
                                  `${kindLabel(kindOf(suite))} · ${membersOfSuite(suite).length} 条用例`,
                                ),
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn tp-btn-sm',
                                  'aria-label': `添加套件 ${suite.id}`,
                                  onClick: () => addSuite(suite.id),
                                },
                                '+ 添加',
                              ),
                            ),
                          ),
                        ),
                  ),
                  h(
                    'div',
                    { className: 'tp-plan-picker-panel' },
                    h('div', { className: 'tp-plan-picker-title' }, `已选套件（${suiteIds.length}）`),
                    h('div', { className: 'tp-hint' }, '拖动调整执行顺序，重复用例按首次出现的顺序只执行一次'),
                    selectedSuites.length === 0
                      ? h('div', { className: 'tp-plan-picker-empty tp-hint' }, '从左侧选择套件，按加入顺序编排')
                      : h(
                          'div',
                          { className: 'tp-plan-selected-list' },
                          ...selectedSuites.map((suite, index) =>
                            h(
                              'div',
                              {
                                key: suite.id,
                                className: 'tp-plan-selected-row' + (dragSuiteId === suite.id ? ' is-dragging' : ''),
                                draggable: true,
                                onDragStart: () => setDragSuiteId(suite.id),
                                onDragEnd: () => setDragSuiteId(''),
                                onDragOver: (e: React.DragEvent) => e.preventDefault(),
                                onDrop: (e: React.DragEvent) => {
                                  e.preventDefault()
                                  dropSuite(suite.id, dragSuiteId)
                                  setDragSuiteId('')
                                },
                                'aria-label': `计划套件 ${suite.id}`,
                              },
                              h('span', { className: 'tp-suite-drag', title: '拖动排序' }, '⋮⋮'),
                              h('span', { className: 'tp-plan-order-index' }, String(index + 1)),
                              h(
                                'div',
                                { className: 'tp-plan-candidate-main' },
                                h('strong', null, `${suite.id} · ${suite.name}`),
                                h(
                                  'span',
                                  { className: 'tp-hint' },
                                  `${kindLabel(kindOf(suite))} · ${membersOfSuite(suite).length} 条用例`,
                                ),
                              ),
                              h(
                                'div',
                                { className: 'tp-suite-order-actions' },
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-icon-btn',
                                    disabled: index === 0,
                                    'aria-label': `上移套件 ${suite.id}`,
                                    onClick: () => moveSuite(suite.id, -1),
                                  },
                                  '↑',
                                ),
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-icon-btn',
                                    disabled: index === selectedSuites.length - 1,
                                    'aria-label': `下移套件 ${suite.id}`,
                                    onClick: () => moveSuite(suite.id, 1),
                                  },
                                  '↓',
                                ),
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-icon-btn',
                                    'aria-label': `移除套件 ${suite.id}`,
                                    onClick: () => removeSuite(suite.id),
                                  },
                                  '×',
                                ),
                              ),
                            ),
                          ),
                        ),
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-hint tp-plan-picker-summary' },
                  `已选 ${suiteIds.length} 个套件 · 用例 ${selectedMemberCount} 条 · 去重 ${duplicateCount} 条 · 已停用 ${disabledMemberCount} 条`,
                ),
                errs.suiteIds ? h('div', { className: 'tp-field-err' }, errs.suiteIds) : null,
              ),
              isAppSuite || Boolean(editing?.appProfileId)
                ? h(
                    Field,
                    { label: '被测应用档案（APP 计划，dev/test 可定时，prod 永久禁定时）' },
                    h(
                      Select,
                      {
                        value: appProfileId,
                        onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setAppProfileId(e.target.value),
                        className: 'tp-select',
                        'aria-label': 'APP 被测应用档案',
                      },
                      h(
                        'option',
                        { value: '' },
                        appProfileItems.length > 0 ? '不指定档案（按工作区校验）' : '暂无已登记应用档案',
                      ),
                      ...appProfileItems.map((profile) =>
                        h(
                          'option',
                          { key: profile.id, value: profile.id },
                          profile.name + '（' + profile.packageName + ' · ' + profile.envTag + '）',
                        ),
                      ),
                    ),
                    selectedProfile?.envTag === 'prod'
                      ? h(
                          'div',
                          { className: 'tp-field-err' },
                          '生产环境（prod）应用档案永久禁止启用定时计划，请切换为 dev/test 档案',
                        )
                      : null,
                    errs.appProfileId ? h('div', { className: 'tp-field-err' }, errs.appProfileId) : null,
                  )
                : null,
              h(
                Field,
                { label: '执行时间（5 段 cron，如 0 9 * * 1-5）' },
                h('input', {
                  value: cron,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setCron(e.target.value),
                  className: 'tp-input' + (errs.cron ? ' tp-input-err' : ''),
                  'aria-label': '计划 cron 表达式',
                }),
                errs.cron ? h('div', { className: 'tp-field-err' }, errs.cron) : null,
              ),
              h(
                Field,
                { label: '启用' },
                h(
                  'label',
                  { className: 'tp-check-inline' },
                  h('input', {
                    type: 'checkbox',
                    checked: enabled,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEnabled(e.target.checked),
                    'aria-label': '启用计划',
                  }),
                  '保存后按 cron 定时调度',
                ),
              ),
            ),
          )
        : null,
      detailOpen
        ? h(
            Drawer,
            {
              title: '执行计划详情 ' + (detailPlan?.id ?? ''),
              onClose: () => setDetailOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint' }, '启用开关会同步到所有引用该用例的套件'),
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setDetailOpen(false) }, '关闭'),
              ),
            },
            detailLoading && !detailData
              ? h('div', { className: 'tp-hint tp-plan-detail-loading' }, '正在加载执行计划详情…')
              : detailError
                ? h(ErrorBanner, { error: detailError })
                : detailData && detailPlan
                  ? h(
                      'div',
                      { className: 'tp-plan-detail' },
                      h(
                        'div',
                        { className: 'tp-plan-detail-summary' },
                        h(
                          'div',
                          { className: 'tp-plan-detail-heading' },
                          h('strong', null, detailPlan.name),
                          h(
                            'span',
                            { className: `tp-pill ${stateClass(stateOf(detailPlan))}` },
                            stateLabel(stateOf(detailPlan)),
                          ),
                          detailPlan.description ? h('span', { className: 'tp-hint' }, detailPlan.description) : null,
                        ),
                        h(
                          'div',
                          { className: 'tp-plan-detail-meta' },
                          h(
                            'span',
                            null,
                            `环境：${detailPlan.environmentId ? (envById.get(detailPlan.environmentId)?.id ?? detailPlan.environmentId) : '—'}`,
                          ),
                          h('span', null, `cron：${detailPlan.cron}`),
                          h('span', null, `下次执行：${detailPlan.nextRunAt ? nowText(detailPlan.nextRunAt) : '—'}`),
                          h('span', null, `套件数：${detailSuites.length}`),
                        ),
                        detailPlan.scheduleError
                          ? h('div', { className: 'tp-field-err' }, detailPlan.scheduleError)
                          : null,
                      ),
                      h(
                        'div',
                        { className: 'tp-kpis tp-plan-detail-kpis' },
                        h(StatCard, {
                          label: '最近执行用例',
                          value: detailData.stats.total,
                          hint: detailData.lastBatch ? `批次 ${detailData.lastBatch.id}` : '尚未执行',
                        }),
                        h(StatCard, {
                          label: '通过',
                          value: detailData.stats.passed,
                          accent: 'success',
                        }),
                        h(StatCard, {
                          label: '失败',
                          value: detailData.stats.failed,
                          accent: detailData.stats.failed > 0 ? 'danger' : undefined,
                        }),
                        h(StatCard, {
                          label: '耗时',
                          value: durationText(detailData.stats.durationMs),
                          hint: detailData.lastBatch
                            ? `状态：${runStatusLabel(detailData.lastBatch.status)}`
                            : detailData.lastRun
                              ? `状态：${runStatusLabel(detailData.lastRun.status)}`
                              : '未执行',
                        }),
                      ),
                      detailData.lastBatch
                        ? h(
                            'div',
                            { className: 'tp-plan-last-batch' },
                            h(
                              'span',
                              null,
                              `最近批次 ${detailData.lastBatch.id}`,
                              ' · ',
                              h(
                                'span',
                                { className: `tp-pill ${runStatusClass(detailData.lastBatch.status)}` },
                                runStatusLabel(detailData.lastBatch.status),
                              ),
                              ` · 开始 ${nowText(detailData.lastBatch.createdAt)}` +
                                (detailData.lastBatch.skippedTargets.length > 0
                                  ? ` · 跳过 ${detailData.lastBatch.skippedTargets.length} 条`
                                  : ''),
                            ),
                            detailData.lastBatch.error
                              ? h('div', { className: 'tp-field-err' }, detailData.lastBatch.error)
                              : null,
                          )
                        : null,
                      h(
                        'div',
                        { className: 'tp-suite-section-head' },
                        h('h3', null, `执行套件（${detailSuites.length}）`),
                        h(RowActions, {
                          direct: [
                            {
                              label: '立即执行',
                              disabled: busy,
                              onClick: () => {
                                void runPlan(detailPlan)
                              },
                            },
                          ],
                          overflow: [{ label: '编辑计划', onClick: () => openEdit(detailPlan) }],
                        }),
                      ),
                      detailSuites.length === 0
                        ? h(Empty, { text: '该计划尚未绑定套件', hint: '点击编辑计划添加一个或多个套件。' })
                        : h(
                            'div',
                            { className: 'tp-plan-suite-list' },
                            ...detailSuites.map((suite, suiteIndex) =>
                              h(
                                'div',
                                {
                                  key: suite.id,
                                  className: 'tp-plan-suite-card',
                                  'data-testid': `plan-detail-suite-${suite.id}`,
                                },
                                h(
                                  'div',
                                  { className: 'tp-plan-suite-head' },
                                  h(
                                    'div',
                                    { className: 'tp-plan-suite-title' },
                                    h('span', { className: 'tp-plan-order-index' }, String(suiteIndex + 1)),
                                    h('strong', null, `${suite.id} · ${suite.name}`),
                                    h(
                                      'span',
                                      { className: 'tp-pill tp-pill-gray' },
                                      suite.exists
                                        ? kindLabel((suite.kind as 'scenario' | 'web' | 'app') ?? 'scenario')
                                        : '套件缺失',
                                    ),
                                    h(
                                      'span',
                                      { className: 'tp-hint' },
                                      suite.executionMode === 'parallel'
                                        ? `并行 · ${suite.concurrency ?? 1} 并发`
                                        : '串行',
                                    ),
                                  ),
                                  h(
                                    'div',
                                    { className: 'tp-plan-suite-actions' },
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'tp-btn tp-btn-sm',
                                        disabled: !suite.exists,
                                        'aria-label': `查看套件 ${suite.id}`,
                                        onClick: () => openSuitePage(suite.id),
                                      },
                                      '查看套件',
                                    ),
                                  ),
                                ),
                                h(
                                  'div',
                                  { className: 'tp-hint' },
                                  suite.exists
                                    ? `用例 ${suite.members.length} 条 · 启用 ${suite.members.filter((member) => member.enabled).length} 条 · 停用 ${suite.members.filter((member) => !member.enabled).length} 条`
                                    : '套件已删除，计划执行前请先编辑并移除该套件',
                                ),
                                !suite.exists || suite.members.length === 0
                                  ? h(
                                      'div',
                                      { className: 'tp-hint tp-plan-detail-loading' },
                                      suite.exists ? '套件暂无成员' : '套件不可用',
                                    )
                                  : h(
                                      'div',
                                      { className: 'tp-plan-member-table' },
                                      h(
                                        'div',
                                        { className: 'tp-plan-member-head' },
                                        h('span', null, '用例名称 / 编号'),
                                        h('span', null, '启用状态'),
                                        h('span', null, '最近执行结果'),
                                        h('span', null, '更新时间'),
                                      ),
                                      ...suite.members.map((member) =>
                                        h(
                                          'div',
                                          { key: member.id, className: 'tp-plan-member-row' },
                                          h(
                                            'div',
                                            { className: 'tp-plan-member-name' },
                                            h('strong', null, member.title),
                                            h('span', { className: 'tp-hint tp-mono' }, member.id),
                                          ),
                                          h(
                                            'label',
                                            { className: 'tp-plan-member-switch' },
                                            h('input', {
                                              type: 'checkbox',
                                              checked: member.enabled,
                                              disabled: busy || !['runnable', 'disabled'].includes(member.status),
                                              'aria-label': `启用计划用例 ${member.id}`,
                                              onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                                                void toggleMember(member, e.target.checked)
                                              },
                                            }),
                                            member.enabled
                                              ? '已启用'
                                              : member.status === 'disabled'
                                                ? '已停用'
                                                : '不可执行',
                                          ),
                                          h(
                                            'div',
                                            { className: 'tp-plan-member-result' },
                                            null,
                                            member.lastRun
                                              ? h(
                                                  'span',
                                                  { className: `tp-pill ${runStatusClass(member.lastRun.status)}` },
                                                  runStatusLabel(member.lastRun.status),
                                                )
                                              : h('span', { className: 'tp-hint' }, '未执行'),
                                            member.lastRun?.id
                                              ? h('div', { className: 'tp-hint tp-mono' }, member.lastRun.id)
                                              : null,
                                          ),
                                          h(
                                            'div',
                                            { className: 'tp-hint tp-mono tp-plan-member-time' },
                                            member.lastRun
                                              ? nowText(member.lastRun.finishedAt ?? member.lastRun.startedAt ?? '')
                                              : '—',
                                          ),
                                        ),
                                      ),
                                    ),
                              ),
                            ),
                          ),
                    )
                  : h(Empty, { text: '暂无计划详情', hint: '请关闭后重试。' }),
          )
        : null,
    )
  }

  return {
    FixturesPage,
    SuitesPage,
    PlansPage,
  }
}
