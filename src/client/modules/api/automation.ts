/**
 * 接口自动化编排资产视图：业务流程、测试夹具、测试套件与执行计划。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { ApiItem, SuiteItem, FixtureItem, PlanItem } from './types.js'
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
  currentTitle?: string | null
  error?: string | null
  counts?: { total: number; passed: number; failed: number; canceled: number; interrupted: number }
  childRunIds?: string[]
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
    FilterBar,
    Pager,
    usePaged,
    showToast,
    startTestModeAiTask,
    buildFixtureAiTask,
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
    const webScripts = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/webscripts'), [])
    const appScripts = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/appscripts'), [])
    const environments = useLoad<{ items: Array<{ id: string; name: string; baseUrl: string }> }>(
      () => call('/tp/api/environments?scope=api'),
      [],
    )
    const [open, setOpen] = useState(false)
    const [editing, setEditing] = useState<SuiteItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [picked, setPicked] = useState<string[]>([])
    const [pickedWeb, setPickedWeb] = useState<string[]>([])
    const [pickedApp, setPickedApp] = useState<string[]>([])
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
    const [kindFilter, setKindFilter] = usePageMemory<'' | 'scenario' | 'web' | 'app'>('api-suites:kind', '')
    const items = list.data?.items ?? []
    const scenarioItems = scenarios.data?.items ?? []
    const webScriptItems = webScripts.data?.items ?? []
    const appScriptItems = appScripts.data?.items ?? []
    const envItems = environments.data?.items ?? []
    const kindOf = (item: SuiteItem): 'scenario' | 'web' | 'app' =>
      item.kind === 'web' ? 'web' : item.kind === 'app' ? 'app' : 'scenario'
    const kw = query.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (kindFilter && kindOf(item) !== kindFilter) return false
      if (kw && !`${item.id} ${item.name} ${item.description}`.toLowerCase().includes(kw)) return false
      return true
    })
    const paged = usePaged(filtered)
    const kindLabel = (kind: 'scenario' | 'web' | 'app'): string =>
      kind === 'web' ? 'Web 套件' : kind === 'app' ? 'APP 套件' : '节点流套件'
    const unitLabel = (kind: 'scenario' | 'web' | 'app'): string =>
      kind === 'web' ? '个 Web 用例' : kind === 'app' ? '个 APP 用例' : '个节点流'
    const drawerKindLabel = (): string => (editing ? kindLabel(kindOf(editing)) : kindLabel('scenario'))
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
    const contentOf = (item: SuiteItem): string => {
      const kind = kindOf(item)
      const ids = kind === 'web' ? item.webScriptIds : kind === 'app' ? item.appScriptIds : item.scenarioIds
      if (!ids || ids.length === 0) return '—'
      return ids
        .map((id) => {
          const found =
            kind === 'web'
              ? webScriptItems.find((entry) => entry.id === id)
              : kind === 'app'
                ? appScriptItems.find((entry) => entry.id === id)
                : scenarioItems.find((entry) => entry.id === id)
          return found && found.name ? id + ' · ' + found.name : id
        })
        .join('、')
    }
    const openCreate = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setPicked([])
      setPickedWeb([])
      setPickedApp([])
      setRetryCount(0)
      setError(null)
      setOpen(true)
    }
    const openEdit = (item: SuiteItem): void => {
      const kind = kindOf(item)
      setEditing(item)
      setName(item.name)
      setDescription(item.description)
      setPicked(kind === 'scenario' ? [...item.scenarioIds] : [])
      setPickedWeb(kind === 'web' ? [...item.webScriptIds] : [])
      setPickedApp(kind === 'app' ? [...item.appScriptIds] : [])
      setRetryCount(typeof item.retryCount === 'number' ? item.retryCount : 0)
      setError(null)
      setOpen(true)
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        const kind = editing ? kindOf(editing) : 'scenario'
        const ids =
          kind === 'web'
            ? { webScriptIds: pickedWeb }
            : kind === 'app'
              ? { appScriptIds: pickedApp }
              : { scenarioIds: picked }
        const payload = {
          name: name.trim(),
          description,
          kind,
          retryCount: Math.min(Math.max(Number(retryCount) || 0, 0), 3),
          ...ids,
        }
        if (editing) {
          await call(`/tp/api/suites/${editing.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              ...payload,
              ...(typeof editing.version === 'number' ? { expectedVersion: editing.version } : {}),
            }),
          })
        } else {
          await call('/tp/api/suites', { method: 'POST', body: JSON.stringify(payload) })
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
    const runSuite = async (item: SuiteItem): Promise<void> => {
      const kind = kindOf(item)
      if (kind === 'app') {
        setError('APP 串行套件自动执行需接入 Appium 与真机/模拟器，当前版本支持在 APP 自动化模块维护套件与回归清单。')
        return
      }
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
          `已执行 ${results.length} ${unitLabel(kind)}${batchHint}：${results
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
        setResult(`测试套件 ${item.id} 已删除`)
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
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
            `测试套件（${filtered.length}${filtered.length !== items.length ? `/${items.length}` : ''}）`,
          ),
          h('span', { className: 'tp-hint' }, '把节点流组合成回归套件，按顺序执行'),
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
          activeCount: query ? 1 : 0,
          onReset: () => {
            setQuery('')
            setKindFilter('')
          },
        },
        h('input', {
          className: 'tp-input tp-filter-search',

          value: query,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
          placeholder: '搜索套件编号、名称或说明…',
          'aria-label': '搜索测试套件',
        }),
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
        ? h(Empty, { text: '暂无测试套件', hint: '新建套件后可选择多个节点流组合执行。' })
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
                  { label: '类型', compact: true, narrow: 'badge' },
                  { label: '内容', narrow: 'secondary' },
                  { label: '操作' },
                ],
              },
              h(
                'tbody',
                null,
                paged.items.map((item) =>
                  h(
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
                    h('td', null, h('span', { className: 'tp-pill tp-pill-gray' }, kindLabel(kindOf(item)))),
                    h('td', { className: 'tp-hint' }, contentOf(item)),
                    h(
                      'td',
                      { className: 'tp-table-actions' },
                      h(RowActions, {
                        direct: [
                          {
                            label: busy ? '执行中…' : '执行',
                            disabled: busy || kindOf(item) === 'app',
                            onClick: () => {
                              void runSuite(item)
                            },
                          },
                          { label: '编辑', onClick: () => openEdit(item) },
                        ],
                        overflow: [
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
                  ),
                ),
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
                  { className: 'tp-flex-row tp-gap-2' },
                  h(Badge, { status: batch.status }),
                  h('span', { className: 'tp-hint' }, `已结束 ${finished} / 总计 ${counts.total}`),
                  batch.currentTitle && isRunActive(batch.status)
                    ? h('span', { className: 'tp-hint' }, `当前执行项：${batch.currentTitle}`)
                    : null,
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
                h('span', { className: 'tp-hint' }, drawerKindLabel()),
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
              { id: 'tp-suite-form', onSubmit: submit },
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
                { label: drawerKindLabel() + '（按勾选顺序执行）' },
                h(
                  'div',
                  { className: 'tp-check-list' },
                  ...(drawerKindLabel() === 'Web 套件'
                    ? webScriptItems.map((script) =>
                        h(
                          'label',
                          { key: script.id, className: 'tp-check-item' },
                          h('input', {
                            type: 'checkbox',
                            checked: pickedWeb.includes(script.id),
                            onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                              setPickedWeb((prev) =>
                                e.target.checked ? [...prev, script.id] : prev.filter((id) => id !== script.id),
                              ),
                          }),
                          ' ' + script.id + ' · ' + script.name,
                        ),
                      )
                    : drawerKindLabel() === 'APP 套件'
                      ? appScriptItems.map((script) =>
                          h(
                            'label',
                            { key: script.id, className: 'tp-check-item' },
                            h('input', {
                              type: 'checkbox',
                              checked: pickedApp.includes(script.id),
                              onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                setPickedApp((prev) =>
                                  e.target.checked ? [...prev, script.id] : prev.filter((id) => id !== script.id),
                                ),
                            }),
                            ' ' + script.id + ' · ' + script.name,
                          ),
                        )
                      : scenarioItems.map((scenario) =>
                          h(
                            'label',
                            { key: scenario.id, className: 'tp-check-item' },
                            h('input', {
                              type: 'checkbox',
                              checked: picked.includes(scenario.id),
                              onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                setPicked((prev) =>
                                  e.target.checked ? [...prev, scenario.id] : prev.filter((id) => id !== scenario.id),
                                ),
                            }),
                            ` ${scenario.id} · ${scenario.name}`,
                          ),
                        )),
                  drawerKindLabel() === 'Web 套件' && webScriptItems.length === 0
                    ? h('span', { className: 'tp-hint' }, '还没有 Web 自动化用例，请先在「Web 自动化」创建。')
                    : drawerKindLabel() === 'APP 套件' && appScriptItems.length === 0
                      ? h('span', { className: 'tp-hint' }, '还没有 APP 自动化用例，请先在「APP 自动化」创建。')
                      : drawerKindLabel() === '节点流套件' && scenarioItems.length === 0
                        ? h('span', { className: 'tp-hint' }, '还没有节点流，请先在「测试用例」创建。')
                        : null,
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
    const [suiteId, setSuiteId] = useState('')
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
    const [enabledFilter, setEnabledFilter] = usePageMemory<'' | 'enabled' | 'disabled'>(
      `${scopeKey}-plans:enabled`,
      '',
    )
    const allItems = list.data?.items ?? []
    const allSuiteItems = suites.data?.items ?? []
    const envItems = environments.data?.items ?? []
    const appProfileItems = appProfiles.data?.items ?? []
    const suiteById = new Map(allSuiteItems.map((s) => [s.id, s]))
    const envById = new Map(envItems.map((e) => [e.id, e]))
    const kindOf = (suite: SuiteItem | undefined): 'scenario' | 'web' | 'app' =>
      suite?.kind === 'web' ? 'web' : suite?.kind === 'app' ? 'app' : 'scenario'
    const suiteItems = moduleKind ? allSuiteItems.filter((s) => kindOf(s) === moduleKind) : allSuiteItems
    const items = moduleKind
      ? allItems.filter((item) => {
          const boundSuite = item.suiteId ? suiteById.get(item.suiteId) : undefined
          if (!boundSuite) return moduleKind === 'scenario'
          return kindOf(boundSuite) === moduleKind
        })
      : allItems
    const kw = query.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (enabledFilter === 'enabled' && !item.enabled) return false
      if (enabledFilter === 'disabled' && item.enabled) return false
      if (kw) {
        const sName = suiteById.get(item.suiteId)?.name ?? ''
        const eName = item.environmentId ? (envById.get(item.environmentId)?.name ?? '') : ''
        if (!`${item.id} ${item.name} ${item.suiteId} ${sName} ${eName} ${item.cron}`.toLowerCase().includes(kw))
          return false
      }
      return true
    })
    const paged = usePaged(filtered)
    const selectedSuite = suiteItems.find((entry) => entry.id === suiteId)
    const isAppSuite = selectedSuite?.kind === 'app'
    const selectedProfile = appProfileItems.find((entry) => entry.id === appProfileId)
    const kindLabel = (kind: 'scenario' | 'web' | 'app'): string =>
      kind === 'web' ? 'Web 套件' : kind === 'app' ? 'APP 套件' : '节点流套件'
    const unitLabel = (kind: 'scenario' | 'web' | 'app'): string =>
      kind === 'web' ? '个 Web 用例' : kind === 'app' ? '个 APP 用例' : '个节点流'
    const resetForm = (): void => {
      setEditing(null)
      setName('')
      setSuiteId('')
      setCron('0 9 * * 1-5')
      setEnabled(false)
      setScheduleEnv('')
      setAppProfileId('')
      setErrs({})
    }
    const openCreate = (): void => {
      resetForm()
      setOpen(true)
    }
    const openEdit = (item: PlanItem): void => {
      setEditing(item)
      setName(item.name)
      setSuiteId(item.suiteId ?? '')
      setCron(item.cron)
      setEnabled(item.enabled)
      setScheduleEnv(item.environmentId ?? '')
      setAppProfileId(item.appProfileId ?? '')
      setErrs({})
      setOpen(true)
    }
    const validate = (): boolean => {
      const next: Record<string, string> = {}
      if (!name.trim()) next.name = '请填写计划名称'
      if (!suiteId) next.suiteId = '请选择要执行的测试套件'
      if (enabled && !scheduleEnv) next.scheduleEnv = '启用定时执行前请选择执行环境'
      const cronText = cron.trim()
      const cronParts = cronText.length > 0 ? cronText.split(' ').filter((part) => part.length > 0) : []
      if (cronParts.length === 0) next.cron = '请填写 cron 执行时间'
      else if (cronParts.length !== 5) next.cron = 'cron 表达式需要 5 段（分 时 日 月 周）'
      setErrs(next)
      return Object.keys(next).length === 0
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!validate()) return
      setBusy(true)
      setError(null)
      try {
        const payload = {
          name: name.trim(),
          suiteId,
          environmentId: scheduleEnv || null,
          appProfileId: isAppSuite ? appProfileId || null : null,
          cron: cron.trim(),
          enabled,
        }
        if (editing) {
          await call('/tp/api/plans/' + editing.id, {
            method: 'PATCH',
            body: JSON.stringify({
              ...payload,
              ...(typeof editing.version === 'number' ? { expectedVersion: editing.version } : {}),
            }),
          })
        } else {
          await call('/tp/api/plans', { method: 'POST', body: JSON.stringify(payload) })
        }
        setOpen(false)
        setMessage(editing ? '执行计划已更新' : '执行计划已创建')
        resetForm()
        await list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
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
        const res: { results: Array<{ runId: string; status: string }> } = await call(
          '/tp/api/plans/' + item.id + '/run',
          {
            method: 'POST',
            body: JSON.stringify({ environmentId }),
          },
        )
        const suite = suiteItems.find((entry) => entry.id === item.suiteId)
        const unit = unitLabel(kindOf(suite))
        const env = envItems.find((entry) => entry.id === environmentId)
        const envLabel = env ? env.id + ' · ' + env.name : environmentId
        setMessage(
          '已执行 ' +
            res.results.length +
            ' ' +
            unit +
            '（环境 ' +
            envLabel +
            '）：' +
            res.results.map((entry) => entry.runId + '(' + entry.status + ')').join('、'),
        )
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const toggle = async (item: PlanItem): Promise<void> => {
      setError(null)
      try {
        await call('/tp/api/plans/' + item.id, {
          method: 'PATCH',
          body: JSON.stringify({
            enabled: !item.enabled,
            environmentId: item.environmentId ?? (runEnv || null),
            ...(item.appProfileId !== undefined ? { appProfileId: item.appProfileId } : {}),
            ...(typeof item.version === 'number' ? { expectedVersion: item.version } : {}),
          }),
        })
        await list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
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
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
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
            `执行计划（${filtered.length}${filtered.length !== items.length ? `/${items.length}` : ''}）`,
          ),
          h(InfoTip, { text: '按 cron 定时执行（插件运行期间生效）或立即执行；工具栏环境优先于计划绑定环境。' }),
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
          activeCount: [query, enabledFilter].filter(Boolean).length,
          onReset: () => {
            setQuery('')
            setEnabledFilter('')
          },
        },
        h('input', {
          className: 'tp-input tp-filter-search',

          value: query,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
          placeholder: '搜索计划名称、套件、环境或 cron…',
          'aria-label': '搜索执行计划',
        }),
        h(
          Select,
          {
            className: 'tp-select',
            value: enabledFilter,
            onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
              setEnabledFilter(e.target.value as '' | 'enabled' | 'disabled'),
            'aria-label': '按启用状态筛选',
          },
          h('option', { value: '' }, '全部状态'),
          h('option', { value: 'enabled' }, '已启用'),
          h('option', { value: 'disabled' }, '未启用'),
        ),
      ),
      message ? h('div', { className: 'tp-success' }, message) : null,
      items.length === 0
        ? h(Empty, { text: '暂无执行计划', hint: '新建并启用计划后按 cron 定时触发，列表将展示下次执行时间。' })
        : filtered.length === 0
          ? h(Empty, { text: '暂无匹配的执行计划', hint: '请调整搜索词或筛选条件。' })
          : h(
              TableFrame,
              {
                tableId: `${scopeKey}-plans`,
                className: 'tp-table',
                columns: [
                  { label: '编号', narrow: 'secondary' },
                  { label: '名称', narrow: 'primary' },
                  { label: '套件', narrow: 'secondary' },
                  { label: '环境', compact: true, narrow: 'hidden' },
                  { label: '执行时间', optional: true, narrow: 'hidden' },
                  { label: '下次执行', optional: true, narrow: 'hidden' },
                  { label: '状态', compact: true, narrow: 'badge' },
                  { label: '操作' },
                ],
              },
              h(
                'tbody',
                null,
                paged.items.map((item) => {
                  const s = item.suiteId ? suiteById.get(item.suiteId) : undefined
                  const e = item.environmentId ? envById.get(item.environmentId) : undefined
                  return h(
                    'tr',
                    { key: item.id },
                    h('td', { className: 'tp-mono' }, item.id),
                    h('td', null, item.name),
                    h(
                      'td',
                      null,
                      item.suiteId ? h(EntityRef, { id: item.suiteId, name: s?.name ?? item.suiteId }) : '—',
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
                              (appProfileItems.find((p) => p.id === item.appProfileId)?.name ?? item.appProfileId),
                          )
                        : null,
                    ),
                    h('td', { className: 'tp-mono' }, item.cron),
                    h('td', { className: 'tp-mono' }, item.nextRunAt ? nowText(item.nextRunAt) : '—'),
                    h(
                      'td',
                      null,
                      item.enabled
                        ? h('span', { className: 'tp-pill tp-pill-green' }, '已启用')
                        : h('span', { className: 'tp-pill tp-pill-gray' }, '未启用'),
                      item.lastError
                        ? h(
                            'div',
                            { className: 'tp-hint', title: item.lastError },
                            '上次失败：' + item.lastError.slice(0, 60),
                          )
                        : null,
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
                          {
                            label: item.enabled ? '停用' : '启用',
                            onClick: () => {
                              void toggle(item)
                            },
                          },
                        ],
                        overflow: [
                          { label: '编辑', onClick: () => openEdit(item) },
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
              { id: 'tp-plan-form', noValidate: true, onSubmit: submit },
              h(
                Field,
                { label: '名称' },
                h('input', {
                  value: name,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value),
                  className: 'tp-input' + (errs.name ? ' tp-input-err' : ''),
                }),
                errs.name ? h('div', { className: 'tp-field-err' }, errs.name) : null,
              ),
              h(
                Field,
                { label: '测试套件' },
                h(
                  Select,
                  {
                    value: suiteId,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setSuiteId(e.target.value),
                    className: 'tp-select',
                  },
                  h('option', { value: '' }, '选择测试套件'),
                  ...suiteItems.map((suite) =>
                    h(
                      'option',
                      { key: suite.id, value: suite.id },
                      suite.id + ' · ' + suite.name + '（' + kindLabel(kindOf(suite)) + '）',
                    ),
                  ),
                ),
                errs.suiteId ? h('div', { className: 'tp-field-err' }, errs.suiteId) : null,
              ),
              h(
                Field,
                {
                  label:
                    moduleKind === 'app' ? '执行环境（定时执行必选，可复用接口/全局环境）' : '执行环境（定时执行必选）',
                },
                h(
                  Select,
                  {
                    value: scheduleEnv,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setScheduleEnv(e.target.value),
                    className: 'tp-select',
                  },
                  h('option', { value: '' }, '选择执行环境'),
                  ...envItems.map((env) => {
                    const scopeTag =
                      moduleKind === 'app' && env.scope
                        ? ` · ${env.scope === 'web' ? 'Web' : env.scope === 'perf' ? '压测' : '接口'}`
                        : ''
                    return h('option', { key: env.id, value: env.id }, env.id + ' · ' + env.name + scopeTag)
                  }),
                ),
                errs.scheduleEnv ? h('div', { className: 'tp-field-err' }, errs.scheduleEnv) : null,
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
                      },
                      h(
                        'option',
                        { value: '' },
                        appProfileItems.length > 0 ? '不指定档案（按工作区校验）' : '暂无已登记应用档案',
                      ),
                      ...appProfileItems.map((p) =>
                        h(
                          'option',
                          { key: p.id, value: p.id },
                          p.name + '（' + p.packageName + ' · ' + p.envTag + '）',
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
                  )
                : null,
              h(
                Field,
                { label: '执行时间（5 段 cron，如 0 9 * * 1-5）' },
                h('input', {
                  value: cron,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setCron(e.target.value),
                  className: 'tp-input' + (errs.cron ? ' tp-input-err' : ''),
                }),
                errs.cron ? h('div', { className: 'tp-field-err' }, errs.cron) : null,
              ),
              h(
                Field,
                { label: '启用' },
                h('input', {
                  type: 'checkbox',
                  checked: enabled,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEnabled(e.target.checked),
                }),
              ),
            ),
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
