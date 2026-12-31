/** 节点流步骤编排与编辑器抽屉（#466）。 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import {
  assertionDraftsOf,
  createRulesEditor,
  extractDraftsOf,
  validateRules,
  type RulesErrors,
} from '../../rules-editor.js'
import {
  WAIT_MAX_MS,
  emptyStepDraft,
  stepDraftOf,
  stepDraftPayload,
  type ScenarioRecord,
  type ScenarioRunRecord,
  type StepDraft,
} from '../scenario.js'
import { mergeExtracted, runToResultData, runsOfScenario } from '../scenario-shared.js'
import type { ApiItem, EnvItem, FixtureItem } from '../api/types.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { collectEnvVarSuggestions, createVarAutocomplete, type EnvVarSuggestion } from '../api/env-var-autocomplete.js'
import { copyText } from '../../ui/clipboard.js'
import type { createScenarioExecutionDrawers } from './execution.js'
import type { AiSessionTask } from '../../prompts.js'

/** 清理不再满足并发前提的标记（最后一步、控制流或其下一步是控制流）。 */
function sanitizeParallelSteps(steps: StepDraft[]): StepDraft[] {
  return steps.map((step, index) => {
    const next = steps[index + 1]
    const eligible =
      Boolean(next) &&
      step.kind !== 'condition' &&
      step.kind !== 'loop' &&
      next.kind !== 'condition' &&
      next.kind !== 'loop'
    return step.parallelWithNext && !eligible ? { ...step, parallelWithNext: false } : step
  })
}

export function createScenarioEditorDrawer(
  kit: ClientKit,
  execDrawers: ReturnType<typeof createScenarioExecutionDrawers>,
) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,

    requestPageAction,
    confirmDialog,
    showToast,
    startTestModeAiTask,

    Badge,
    Select,
    ErrorBanner,
    Drawer,
    DrawerSection,

    Empty,
    Field,
  } = kit

  const rulesEditor = createRulesEditor(kit)
  const { VarAutocompleteField, VarPreviewStrip } = createVarAutocomplete(kit)
  const MAX_SCENARIO_STEPS = 30
  const { MethodPill, ScenarioResultView, ScenarioHistory } = execDrawers

  function ScenarioEditor(props: {
    scenarioId: string | null
    onClose: () => void
    onChanged: () => void
    onGenerateCases?: (scenarioId: string, scenarioName: string) => void
  }): JSX.Element {
    const detail = useLoad<{ item: ScenarioRecord } | null>(
      () => (props.scenarioId ? call(`/tp/api/scenarios/${props.scenarioId}`) : Promise.resolve(null)),
      [props.scenarioId],
    )
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments'), [])
    const runs = useLoad<{ items: ScenarioRunRecord[] }>(() => call('/tp/api/runs?kind=scenario&limit=100'), [])
    const apis = useLoad<{ items: ApiItem[] }>(() => call('/tp/api/interfaces'), [])
    const fixtures = useLoad<{ items: FixtureItem[] }>(() => call('/tp/api/fixtures'), [])
    const [current, setCurrent] = useState<ScenarioRecord | null>(null)
    const [initialized, setInitialized] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [moduleName, setModuleName] = useState('')
    const [steps, setSteps] = useState<StepDraft[]>([])
    const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
    const dbConnsLoad = useLoad<{ items: Array<{ id: string; name: string; kind: string }> }>(
      () => call('/tp/api/db/connections'),
      [],
    )
    const sqlSnippetsLoad = useLoad<{ items: Array<{ id: string; name: string }> }>(
      () => call('/tp/api/sqlsnippets'),
      [],
    )
    const dbConnItems = dbConnsLoad.data?.items ?? []
    const sqlSnippetItems = sqlSnippetsLoad.data?.items ?? []
    const [fixtureId, setFixtureId] = useState('')
    const [busy, setBusy] = useState(false)
    const [confirming, setConfirming] = useState(false)
    const [running, setRunning] = useState(false)
    const [environmentId, setEnvironmentId] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [outcome, setOutcome] = useState<ScenarioRunRecord | null>(null)
    const [jsonText, setJsonText] = useState<string | null>(null)
    const [jsonError, setJsonError] = useState('')
    const [aiBuilding, setAiBuilding] = useState(false)
    const [stepErrors, setStepErrors] = useState<Record<number, RulesErrors>>({})
    const [scriptTestOut, setScriptTestOut] = useState<Record<number, { ok: boolean; logs: string[]; error?: string }>>(
      {},
    )

    const getStepVarSuggestions = (stepIndex: number): EnvVarSuggestion[] => {
      const allEnvs = envs.data?.items ?? []
      const chosenEnv = environmentId ? allEnvs.find((e) => e.id === environmentId) : allEnvs[0]
      const extractRules: Array<{ name: string; expr?: string; from?: string }> = []
      const extraVars: EnvVarSuggestion[] = []
      const apiById = new Map((apis.data?.items ?? []).map((a) => [a.id, a]))
      for (let i = 0; i < stepIndex; i += 1) {
        const prev = steps[i]
        if (!prev) continue
        if (prev.kind === 'loop') {
          extraVars.push({ key: '__loopIndex', preview: '当前循环序号（从 1 开始）', source: `第 ${i + 1} 步循环` })
        }
        for (const ex of prev.extracts ?? []) {
          if (ex.name?.trim()) extractRules.push({ name: ex.name.trim(), expr: ex.expr, from: ex.from })
        }
        if (prev.kind === 'request' && prev.interfaceId) {
          const bound = apiById.get(prev.interfaceId)
          for (const ex of bound?.extracts ?? []) {
            if (ex.name?.trim()) extractRules.push({ name: ex.name.trim(), expr: ex.expr ?? ex.path, from: ex.from })
          }
        }
      }
      if (!environmentId && allEnvs.length > 1) {
        for (const env of allEnvs.slice(1)) {
          for (const v of env.variables ?? []) {
            if (!v.key?.trim()) continue
            extraVars.push({
              key: v.key.trim(),
              preview: v.secret ? v.masked || '••••••' : v.value || '（空值）',
              source: env.name || env.id,
              secret: v.secret,
            })
          }
        }
      }
      return collectEnvVarSuggestions(chosenEnv, '', {
        extracted: outcome ? Object.fromEntries(mergeExtracted(outcome.steps ?? [])) : undefined,
        extractRules,
        extraVars,
      })
    }

    const jumpToEnvForMissingVar = (varKey: string): void => {
      const allEnvs = envs.data?.items ?? []
      const targetEnv = (environmentId ? allEnvs.find((e) => e.id === environmentId) : allEnvs[0]) as
        (EnvItem & { scope?: 'api' | 'web' | 'perf' }) | undefined
      props.onClose()
      if (targetEnv?.scope === 'web') {
        requestPageAction('web', 'env', 'env:quick-add-var', { envId: targetEnv.id, varKey, targetScope: 'web' })
      } else if (targetEnv?.scope === 'perf') {
        requestPageAction('perf', 'environments', 'env:quick-add-var', {
          envId: targetEnv.id,
          varKey,
          targetScope: 'perf',
        })
      } else {
        requestPageAction('api', 'environments', 'env:quick-add-var', {
          envId: targetEnv?.id,
          varKey,
          targetScope: 'api',
        })
      }
    }

    const SCRIPT_TEMPLATES = {
      hmac: {
        phase: 'pre' as const,
        code: `const ts = String(Date.now());\nconst sig = crypto.hmacSha256(environment.get('SECRET') || 'demo', request.method + ':' + ts);\nrequest.headers['X-Timestamp'] = ts;\nrequest.headers['X-Signature'] = sig;\nvariables.set('lastSig', sig);\nconsole.log('已生成签名', sig);`,
      },
      bearer: {
        phase: 'pre' as const,
        code: `const tok = variables.get('token') || environment.get('TOKEN') || '';\nif (tok) request.headers['Authorization'] = 'Bearer ' + tok;\nconsole.log('注入 Bearer 令牌');`,
      },
      cleanup: {
        phase: 'post' as const,
        code: `console.log('响应状态', response.status);\nvariables.set('cleanupDone', '1');`,
      },
    }

    const testStepScript = async (idx: number, phase: 'pre' | 'post', code: string): Promise<void> => {
      try {
        const res = await call('/tp/api/scenarios/test-script', {
          method: 'POST',
          body: JSON.stringify({ phase, script: code }),
        })
        setScriptTestOut((prev) => ({ ...prev, [idx]: res.result }))
      } catch (err) {
        setScriptTestOut((prev) => ({
          ...prev,
          [idx]: { ok: false, logs: [], error: toErrorMessage(err) },
        }))
      }
    }

    useEffect(() => {
      const item = detail.data?.item
      if (!item || initialized === item.id) return
      setInitialized(item.id)
      setCurrent(item)
      setName(item.name)
      setDescription(item.description ?? '')
      setModuleName(item.module ?? '')
      setFixtureId(item.fixtureId ?? '')
      setSteps(sanitizeParallelSteps(item.steps.map(stepDraftOf)))
    }, [detail.data, initialized])

    const clearStepErrors = (): void => setStepErrors({})
    const updateStep = (index: number, patch: Partial<StepDraft>): void => {
      setSteps((prev) => sanitizeParallelSteps(prev.map((step, at) => (at === index ? { ...step, ...patch } : step))))
      setStepErrors((prev) => {
        if (!prev[index]) return prev
        const next = { ...prev }
        delete next[index]
        return next
      })
    }
    const addStep = (): void => {
      clearStepErrors()
      setSteps((prev) => sanitizeParallelSteps(prev.length >= MAX_SCENARIO_STEPS ? prev : [...prev, emptyStepDraft()]))
    }
    const removeStep = (index: number): void => {
      clearStepErrors()
      setSteps((prev) => sanitizeParallelSteps(prev.filter((_, at) => at !== index)))
    }
    const moveStep = (index: number, offset: number): void => {
      clearStepErrors()
      setSteps((prev) => {
        const target = index + offset
        if (target < 0 || target >= prev.length) return prev
        const next = prev.slice()
        const tmp = next[index]
        next[index] = next[target]
        next[target] = tmp
        return sanitizeParallelSteps(next)
      })
    }

    const savedSteps = current?.steps ?? []
    const draftPayload = {
      name: name.trim(),
      description: description.trim(),
      module: moduleName.trim(),
      fixtureId: fixtureId || null,
      steps: steps.map(stepDraftPayload),
    }
    const savedPayload = current
      ? {
          name: current.name,
          description: current.description ?? '',
          module: current.module ?? '',
          fixtureId: current.fixtureId ?? null,
          steps: savedSteps.map(stepDraftOf).map(stepDraftPayload),
        }
      : null
    const dirty = savedPayload ? JSON.stringify(draftPayload) !== JSON.stringify(savedPayload) : false
    const draftJson = JSON.stringify(
      {
        name,
        description,
        module: moduleName.trim(),
        fixtureId: fixtureId || null,
        steps: steps.map(stepDraftPayload),
      },
      null,
      2,
    )

    const [nameError, setNameError] = useState('')
    const [editorTab, setEditorTab] = useState<'flow' | 'config' | 'json' | 'runs'>(
      props.scenarioId ? 'flow' : 'config',
    )
    const duplicateStep = (index: number): void => {
      clearStepErrors()
      setSteps((prev) => {
        if (prev.length >= MAX_SCENARIO_STEPS) return prev
        const target = prev[index]
        if (!target) return prev
        const copy: StepDraft = {
          ...target,
          name: target.name ? `${target.name}（副本）` : '',
          assertions: (target.assertions ?? []).map((item) => ({ ...item })),
          extracts: (target.extracts ?? []).map((item) => ({ ...item })),
        }
        const next = prev.slice()
        next.splice(index + 1, 0, copy)
        return sanitizeParallelSteps(next)
      })
    }
    const save = async (andGenerate = false): Promise<void> => {
      setError(null)
      setMessage(null)
      setNameError('')
      const trimmedName = name.trim()
      if (!trimmedName) {
        setEditorTab('config')
        setNameError('请填写节点流名称')
        return
      }
      for (let index = 0; index < steps.length; index += 1) {
        if (steps[index].kind === 'request' && !steps[index].interfaceId) {
          setEditorTab('flow')
          setError(`第 ${index + 1} 步是调用接口，请选择接口。`)
          return
        }
      }
      const nextStepErrors: Record<number, RulesErrors> = {}
      let firstBadStep = -1
      for (let index = 0; index < steps.length; index += 1) {
        const step = steps[index]
        if (step.kind !== 'request') continue
        const validated = validateRules({ assertions: step.assertions ?? [], extracts: step.extracts ?? [] })
        if (validated.ok) continue
        nextStepErrors[index] = validated.errors
        if (firstBadStep < 0) firstBadStep = index
      }
      if (firstBadStep >= 0) {
        setStepErrors(nextStepErrors)
        setEditorTab('flow')
        setError(`第 ${firstBadStep + 1} 步的断言或变量提取配置有误，请按行内提示修正。`)
        return
      }
      setStepErrors({})
      if (!current && props.scenarioId) {
        setError('节点流还在加载，请稍候再保存。')
        return
      }
      setBusy(true)
      try {
        const payload = JSON.stringify({
          name: trimmedName,
          description: description.trim(),
          module: moduleName.trim(),
          fixtureId: fixtureId || null,
          steps: steps.map(stepDraftPayload),
        })
        const data = current
          ? await call(`/tp/api/scenarios/${current.id}`, { method: 'PATCH', body: payload })
          : await call('/tp/api/scenarios', { method: 'POST', body: payload })
        const item = data.item as ScenarioRecord
        setCurrent(item)
        setInitialized(item.id)
        setMessage('已保存')
        props.onChanged()
        runs.reload()
        if (andGenerate && props.onGenerateCases) props.onGenerateCases(item.id, item.name)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const confirmScenario = async (): Promise<void> => {
      if (!current) return
      setConfirming(true)
      setError(null)
      try {
        const data = await call(`/tp/api/scenarios/${current.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
        setCurrent(data.item as ScenarioRecord)
        setMessage('已确认')
        props.onChanged()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setConfirming(false)
      }
    }

    const execute = async (): Promise<void> => {
      if (!current || !environmentId || dirty) return
      setRunning(true)
      setError(null)
      try {
        let trialCred: { trialRun?: boolean; credentialId?: string } = {}
        if (current.status === 'draft') {
          const ok = await confirmDialog(
            `节点流 ${current.id} 当前为草稿，试跑将签发一次性 L2 凭证（不计入覆盖率与用例聚合统计），是否继续？`,
            { title: '草稿试跑（L2 确认）', confirmLabel: '确认试跑' },
          )
          if (!ok) return
          const cred = (await call('/tp/api/credentials/issue', {
            method: 'POST',
            body: JSON.stringify({ kind: 'l2_onetime', action: 'draft_trial_run', targetId: current.id }),
          })) as { credential?: { id: string } }
          trialCred = { trialRun: true, credentialId: cred.credential?.id }
        }
        const data = await call(`/tp/api/scenarios/${current.id}/execute`, {
          method: 'POST',
          body: JSON.stringify({ environmentId, ...trialCred }),
        })
        setOutcome(data.run as ScenarioRunRecord)
        runs.reload()
        props.onChanged()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setRunning(false)
      }
    }

    const apiItems = apis.data?.items ?? []
    const apiMap = new Map<string, ApiItem>(apiItems.map((item) => [item.id, item]))
    const envItems = envs.data?.items ?? []
    const fixtureItems = fixtures.data?.items ?? []
    const activeFixture = fixtureId ? (fixtureItems.find((f) => f.id === fixtureId) ?? null) : null
    const historyRuns = current ? runsOfScenario(runs.data?.items ?? [], current.id) : []
    const envName = (id: string | null | undefined): string => {
      if (!id) return '—'
      const env = envItems.find((item) => item.id === id)
      return env ? env.name : id
    }
    const copyDraftJson = (): void => {
      void copyText(jsonText ?? draftJson).then((ok) => {
        if (ok) showToast.success('已复制节点流 JSON')
        else showToast.error('复制失败，请检查剪贴板权限')
      })
    }

    const applyDraftJson = (): void => {
      const raw = jsonText ?? draftJson
      try {
        const parsed: unknown = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('顶层必须是 JSON 对象')
        }
        const record = parsed as Record<string, unknown>
        if (typeof record.name !== 'string') throw new Error('name 必须是字符串')
        if (record.description !== undefined && typeof record.description !== 'string') {
          throw new Error('description 必须是字符串')
        }
        if (record.module !== undefined && (typeof record.module !== 'string' || record.module.length > 80)) {
          throw new Error('module 必须是不超过 80 字的字符串')
        }
        if (record.fixtureId !== undefined && record.fixtureId !== null && typeof record.fixtureId !== 'string') {
          throw new Error('fixtureId 必须是字符串或 null')
        }
        if (record.fixtureId && !/^FIX-\d{3,}$/.test(String(record.fixtureId))) {
          throw new Error('fixtureId 格式应为 FIX-###')
        }
        if (!Array.isArray(record.steps)) throw new Error('steps 必须是数组')
        if (record.steps.length > MAX_SCENARIO_STEPS) {
          throw new Error(`steps 最多 ${MAX_SCENARIO_STEPS} 步`)
        }
        const validKinds = ['request', 'wait', 'condition', 'loop', 'db_assert']
        const nextSteps = record.steps.map((rawStep: unknown, index: number) => {
          if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
            throw new Error(`第 ${index + 1} 步必须是对象`)
          }
          const stepRecord = rawStep as Record<string, unknown>
          if (typeof stepRecord.kind !== 'string' || !validKinds.includes(stepRecord.kind)) {
            throw new Error(`第 ${index + 1} 步 kind 无效`)
          }
          return stepDraftOf(stepRecord as Parameters<typeof stepDraftOf>[0])
        })
        setName(record.name)
        setDescription(typeof record.description === 'string' ? record.description : '')
        setModuleName(typeof record.module === 'string' ? record.module : '')
        setFixtureId(typeof record.fixtureId === 'string' ? record.fixtureId : '')
        setSteps(sanitizeParallelSteps(nextSteps))
        setNameError('')
        setJsonText(null)
        setJsonError('')
        setMessage('已从 JSON 应用到表单，请检查后保存生效。')
        setEditorTab('flow')
      } catch (err) {
        setJsonError(`JSON 应用失败：${toErrorMessage(err)}`)
        setMessage(null)
      }
    }

    const startAiBuild = async (): Promise<void> => {
      if (!current) return
      setError(null)
      setAiBuilding(true)
      const task: AiSessionTask = {
        title: `请为节点流 ${current.id}（${current.name}，当前 ${steps.length} 步）构建完整的节点流 JSON 草稿：`,
        skill: 'api-case-orchestration',
        instruction: [
          '请依据 `api-case-orchestration` 技能检查并完善当前节点流编排，输出可直接粘贴到节点流编辑器 JSON 页的完整 JSON 草稿。',
          '',
          '1. **只输出一个 JSON 代码块**，顶层字段为 name/description/module/fixtureId/steps；不要修改或删除已有节点流资产，也不要直接写入正式配置。',
          '2. **保持编辑器字段契约**：步骤支持 kind(request|wait|condition|loop|db_assert)、interfaceId、name、waitMs、body、assertions、extracts、preScript、postScript、group、disabled、locked、parallel_with_next 等；request 步骤必须关联上下文中已存在的接口 ID；已有 locked=true 的步骤保持锁定和内容不变。',
          '3. **检查编排质量**：核对步骤顺序、变量引用、断言与提取；仅在确实需要并发时对相邻非控制流步骤设置 parallel_with_next=true，并说明原因。',
          '4. **输出由人工确认**：回复中简要说明调整点，并给出完整 JSON；由我在编辑器内应用并保存。',
        ].join('\n'),
        context: [
          `- 节点流：${current.id} ${current.name}（状态 ${current.status}）`,
          `- 当前编辑器步骤 JSON：\n${draftJson}`,
          `- 可用接口（最多展示 80 个）：\n${
            apiItems.length > 0
              ? apiItems
                  .slice(0, 80)
                  .map((item) => `  - ${item.id} ${item.method} ${item.path}`)
                  .join('\n')
              : '  （暂无接口）'
          }`,
          `- 当前选择环境：${environmentId || '未选择'}`,
        ].join('\n'),
      }
      try {
        await startTestModeAiTask(task)
        setMessage('已在 test-mode 新会话发送节点流构建提示，请等待 AI 返回 JSON 草稿。')
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setAiBuilding(false)
      }
    }

    const headerExtra = h(
      React.Fragment,
      null,
      h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: copyDraftJson }, '复制 JSON'),
      current ? h(Badge, { status: current.status }) : null,
      current && current.status === 'draft'
        ? h(
            'button',
            {
              className: 'tp-btn tp-btn-primary',
              disabled: confirming || dirty || busy,
              onClick: () => {
                void confirmScenario()
              },
            },
            confirming ? '确认中…' : '确认',
          )
        : null,
    )

    return h(
      Drawer,
      {
        title: current ? `${current.id} 节点流编排` : '新建节点流',
        subtitle: current ? current.name : '给节点流起名，再按顺序编排接口步骤。',
        flow: true,
        headerExtra,
        onClose: props.onClose,
        footer: h(
          'div',
          { className: 'tp-drawer-foot-split' },
          h('span', { className: 'tp-hint' }, dirty ? '存在未保存修改' : `共 ${steps.length} 个步骤`),
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '取消'),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary',
                disabled: busy,
                onClick: () => {
                  void save()
                },
              },
              busy ? '保存中…' : '保存',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn',
                disabled: busy || !current,
                title: !current ? '先保存节点流后再生成用例' : undefined,
                onClick: () => {
                  if (current) {
                    if (dirty) void save(true)
                    else {
                      props.onChanged()
                      props.onGenerateCases?.(current.id, current.name)
                    }
                  }
                },
              },
              '保存并生成用例',
            ),
          ),
        ),
      },
      h(ErrorBanner, { error: detail.error ?? envs.error ?? runs.error ?? apis.error ?? error ?? null }),
      message ? h('div', { className: 'tp-hint' }, message) : null,
      props.scenarioId && !current
        ? h(Empty, { text: detail.loading ? '加载中…' : '加载不到节点流。' })
        : h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'tp-tabs tp-mb-1', role: 'tablist' },
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': editorTab === 'config',
                  className: `tp-tab${editorTab === 'config' ? ' tp-tab-active' : ''}`,
                  onClick: () => setEditorTab('config'),
                },
                '用例配置',
              ),
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': editorTab === 'flow',
                  className: `tp-tab${editorTab === 'flow' ? ' tp-tab-active' : ''}`,
                  onClick: () => setEditorTab('flow'),
                },
                `节点流（${steps.length}）`,
              ),
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': editorTab === 'json',
                  className: `tp-tab${editorTab === 'json' ? ' tp-tab-active' : ''}`,
                  onClick: () => {
                    setJsonText(null)
                    setJsonError('')
                    setEditorTab('json')
                  },
                },
                'JSON',
              ),
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': editorTab === 'runs',
                  className: `tp-tab${editorTab === 'runs' ? ' tp-tab-active' : ''}`,
                  onClick: () => setEditorTab('runs'),
                },
                `运行结果（${historyRuns.length}）`,
              ),
            ),
            editorTab === 'config'
              ? h(
                  DrawerSection,
                  { title: '基本信息' },
                  h(
                    Field,
                    { label: '名称' },
                    h('input', {
                      className: `tp-input${nameError ? ' tp-input-err' : ''}`,
                      value: name,
                      maxLength: 120,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                        setName(event.target.value)
                        if (nameError) setNameError('')
                      },
                      placeholder: '例如：登录后修改收货地址',
                    }),
                    nameError ? h('div', { className: 'tp-field-err' }, nameError) : null,
                  ),
                  h(
                    Field,
                    { label: '说明（可选）' },
                    h('textarea', {
                      value: description,
                      maxLength: 2000,
                      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(event.target.value),
                      placeholder: '节点流用途 / 前置条件…',
                    }),
                  ),
                  h(
                    Field,
                    { label: '所属模块（可选，用于业务流程筛选）' },
                    h('input', {
                      value: moduleName,
                      maxLength: 80,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => setModuleName(event.target.value),
                      placeholder: '例如：订单 / 营销 / 支付',
                      'aria-label': '所属模块',
                    }),
                  ),
                  h(
                    Field,
                    { label: '测试夹具（可选）' },
                    h(
                      Select,
                      {
                        value: fixtureId,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setFixtureId(event.target.value),
                        'aria-label': '测试夹具',
                      },
                      h('option', { value: '' }, '不使用夹具'),
                      fixtureItems.map((fixture) =>
                        h('option', { key: fixture.id, value: fixture.id }, `${fixture.id} ${fixture.name}`),
                      ),
                    ),
                  ),
                )
              : null,
            editorTab === 'flow'
              ? h(
                  React.Fragment,
                  null,
                  current
                    ? h(
                        DrawerSection,
                        { title: '快速调试' },
                        envItems.length === 0
                          ? h('div', { className: 'tp-hint' }, '还没有测试环境，先去「执行分析 → 测试环境」创建一个。')
                          : null,
                        h(
                          'div',
                          { className: 'tp-row tp-items-end' },
                          h(
                            Field,
                            { label: '执行环境' },
                            h(
                              Select,
                              {
                                value: environmentId,
                                onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                  setEnvironmentId(event.target.value),
                                'aria-label': '执行环境',
                              },
                              h('option', { value: '' }, '选择执行环境…'),
                              envItems.map((env) =>
                                h('option', { key: env.id, value: env.id }, `${env.id} ${env.name}`),
                              ),
                            ),
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-primary',
                              disabled: running || !environmentId || dirty,
                              onClick: () => {
                                void execute()
                              },
                            },
                            running ? '执行中…' : outcome ? '再次执行' : '运行节点流',
                          ),
                        ),
                        dirty
                          ? h('div', { className: 'tp-hint' }, '检测到未保存修改，请先点击底部「保存」后再执行。')
                          : h(
                              'div',
                              { className: 'tp-hint' },
                              '按节点顺序执行，失败即停；开启「与下一步并行」的相邻步骤会同时发送，变量以 {{name}} 自动传递。',
                            ),
                      )
                    : null,
                  h(
                    DrawerSection,
                    { title: `步骤编排（${steps.length}）` },
                    current
                      ? h(
                          'div',
                          { className: 'tp-row tp-gap-2 tp-mb-2' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn',
                              disabled: aiBuilding,
                              onClick: () => {
                                void startAiBuild()
                              },
                            },
                            aiBuilding ? 'AI 构建中…' : 'AI 构建',
                          ),
                          h(
                            'span',
                            { className: 'tp-hint' },
                            '在 test-mode 新会话中由 AI 生成当前节点流 JSON 草稿（不直接写入，需人工应用保存）。',
                          ),
                        )
                      : h(
                          'div',
                          { className: 'tp-hint tp-mb-2' },
                          '保存节点流后可使用「AI 构建」生成节点流 JSON 草稿。',
                        ),
                    activeFixture
                      ? h(
                          React.Fragment,
                          null,
                          h(
                            'div',
                            { className: 'tp-fixture-card' },
                            h(
                              'div',
                              { className: 'tp-flex-row tp-gap-2' },
                              h(MethodPill, { method: 'FIX' }),
                              h('strong', null, `${activeFixture.id} ${activeFixture.name}`),
                              h(
                                'span',
                                { className: 'tp-hint' },
                                `前置夹具（${Array.isArray(activeFixture.steps) ? activeFixture.steps.length : 0} 步）`,
                              ),
                            ),
                            h(
                              'button',
                              { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setEditorTab('config') },
                              '切换夹具',
                            ),
                          ),
                          steps.length > 0 ? h('div', { className: 'tp-flow-connector' }, '↓') : null,
                        )
                      : null,
                    steps.length === 0
                      ? h('div', { className: 'tp-hint' }, '还没有步骤，点击「添加步骤」开始编排。')
                      : (() => {
                          const groupNames = Array.from(
                            new Set(steps.map((s) => (s.group ?? '').trim()).filter(Boolean)),
                          )
                          return h(
                            'div',
                            { className: 'tp-stack', style: { gap: 0 } },
                            groupNames.length > 0
                              ? h(
                                  'div',
                                  { className: 'tp-flex-row tp-gap-1 tp-flex-wrap tp-mb-2' },
                                  h('span', { className: 'tp-hint tp-m-0' }, '分组折叠：'),
                                  ...groupNames.map((gName) => {
                                    const isCollapsed = Boolean(collapsedGroups[gName])
                                    const count = steps.filter((s) => (s.group ?? '').trim() === gName).length
                                    return h(
                                      'button',
                                      {
                                        key: gName,
                                        type: 'button',
                                        className: `tp-btn tp-btn-sm${isCollapsed ? '' : ' tp-btn-active'}`,
                                        onClick: () =>
                                          setCollapsedGroups((prev) => ({ ...prev, [gName]: !prev[gName] })),
                                      },
                                      `${isCollapsed ? '▸' : '▾'} ${gName}（${count}）`,
                                    )
                                  }),
                                )
                              : null,
                            steps.map((step, index) => {
                              const boundApi =
                                step.kind === 'request' && step.interfaceId ? apiMap.get(step.interfaceId) : null
                              const boundProtocol = boundApi
                                ? (boundApi.protocol ??
                                  (boundApi.method === 'WS'
                                    ? 'websocket'
                                    : boundApi.method === 'PUBLISH' || boundApi.method === 'SUBSCRIBE'
                                      ? 'mqtt'
                                      : 'http'))
                                : 'http'
                              const groupKey = (step.group ?? '').trim()
                              const nextStep = steps[index + 1]
                              const locked = Boolean(step.locked)
                              const parallelDisabled =
                                !nextStep ||
                                step.kind === 'condition' ||
                                step.kind === 'loop' ||
                                nextStep.kind === 'condition' ||
                                nextStep.kind === 'loop'
                              if (groupKey && collapsedGroups[groupKey]) {
                                return h(
                                  'div',
                                  {
                                    key: index,
                                    className: 'tp-row tp-gap-2 tp-mb-1 tp-text-sm',
                                    style: {
                                      padding: '4px 10px',
                                      opacity: step.disabled ? 0.55 : 0.85,
                                      background: 'var(--tp-bg-subtle)',
                                      borderRadius: 'var(--tp-radius-sm)',
                                    },
                                  },
                                  h('span', { className: 'tp-mono' }, `N${index + 1}`),
                                  h('span', { className: 'tp-pill tp-pill-gray' }, groupKey),
                                  h('span', null, step.name || boundApi?.path || step.kind),
                                  step.disabled ? h('span', { className: 'tp-pill tp-pill-amber' }, '已禁用') : null,
                                  locked ? h('span', { className: 'tp-pill tp-pill-gray' }, '已锁定') : null,
                                )
                              }
                              return h(
                                React.Fragment,
                                { key: index },
                                h(
                                  'div',
                                  {
                                    className: `tp-step-editor${locked ? ' tp-step-locked' : ''}`,
                                    style: step.disabled ? { opacity: 0.6 } : undefined,
                                  },
                                  h(
                                    'div',
                                    { className: 'tp-step-editor-head' },
                                    h('span', { className: 'tp-flow-node' }, `N${index + 1}`),
                                    step.disabled ? h('span', { className: 'tp-pill tp-pill-amber' }, '已禁用') : null,
                                    locked ? h('span', { className: 'tp-pill tp-pill-gray' }, '已锁定') : null,
                                    h(MethodPill, {
                                      method:
                                        step.kind === 'wait'
                                          ? 'WAIT'
                                          : step.kind === 'condition'
                                            ? 'COND'
                                            : step.kind === 'loop'
                                              ? 'LOOP'
                                              : step.kind === 'db_assert'
                                                ? 'DB'
                                                : (boundApi?.method ?? 'REQ'),
                                    }),
                                    boundApi
                                      ? h(
                                          'span',
                                          {
                                            className: 'tp-mono tp-hint tp-ellipsis',
                                            style: { maxWidth: 200 },
                                            title: boundApi.path,
                                          },
                                          boundApi.path,
                                        )
                                      : null,
                                    h(
                                      Select,
                                      {
                                        value: step.kind,
                                        disabled: locked,
                                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                          updateStep(index, { kind: event.target.value as StepDraft['kind'] }),
                                        'aria-label': `第 ${index + 1} 步类型`,
                                      },
                                      h('option', { value: 'request' }, '调用接口'),
                                      h('option', { value: 'wait' }, '等待'),
                                      h('option', { value: 'condition' }, '条件分支'),
                                      h('option', { value: 'loop' }, '循环控制'),
                                      h('option', { value: 'db_assert' }, '只读 DB 断言'),
                                    ),
                                    h('input', {
                                      className: 'tp-input tp-text-sm',
                                      style: { width: 120, height: 26, padding: '2px 8px' },
                                      value: step.group ?? '',
                                      maxLength: 80,
                                      placeholder: '分组（可选）',
                                      'aria-label': `第 ${index + 1} 步分组`,
                                      disabled: locked,
                                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                        updateStep(index, { group: event.target.value }),
                                    }),
                                    h(
                                      'label',
                                      {
                                        className: 'tp-flex-row tp-gap-1 tp-text-sm',
                                        title: '锁定后该步骤只读，解锁后才能修改、移动或删除',
                                      },
                                      h('input', {
                                        type: 'checkbox',
                                        checked: locked,
                                        'aria-label': `第 ${index + 1} 步锁定`,
                                        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                          updateStep(index, { locked: event.target.checked }),
                                      }),
                                      locked ? '已锁定' : '锁定',
                                    ),
                                    h(
                                      'label',
                                      {
                                        className: 'tp-flex-row tp-gap-1 tp-text-sm',
                                        title: locked
                                          ? '先解锁后再调整并行设置'
                                          : parallelDisabled
                                            ? '仅相邻的非控制流步骤支持并行'
                                            : '开启后与相邻下一步同时发送',
                                        style: parallelDisabled ? { opacity: 0.5 } : undefined,
                                      },
                                      h('input', {
                                        type: 'checkbox',
                                        checked: Boolean(step.parallelWithNext),
                                        disabled: parallelDisabled || locked,
                                        'aria-label': `第 ${index + 1} 步与下一步并行`,
                                        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                          updateStep(index, { parallelWithNext: event.target.checked }),
                                      }),
                                      '与下一步并行',
                                    ),
                                    h(
                                      'div',
                                      { className: 'tp-flow-actions' },
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'tp-btn',
                                          disabled: locked,
                                          onClick: () => updateStep(index, { disabled: !step.disabled }),
                                        },
                                        step.disabled ? '启用' : '禁用',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'tp-btn',
                                          disabled: locked || steps.length >= MAX_SCENARIO_STEPS,
                                          onClick: () => duplicateStep(index),
                                        },
                                        '复制',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'tp-btn',
                                          disabled: locked || index === 0,
                                          onClick: () => moveStep(index, -1),
                                        },
                                        '上移',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'tp-btn',
                                          disabled: locked || index === steps.length - 1,
                                          onClick: () => moveStep(index, 1),
                                        },
                                        '下移',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'tp-btn',
                                          disabled: locked,
                                          onClick: () => removeStep(index),
                                        },
                                        '删除',
                                      ),
                                    ),
                                  ),
                                  h(
                                    'fieldset',
                                    { disabled: locked, className: 'tp-step-lock-body' },
                                    step.kind === 'request'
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
                                                'aria-label': `第 ${index + 1} 步接口`,
                                                searchable: true,
                                              },
                                              h(
                                                'option',
                                                { value: '' },
                                                apiItems.length > 0 ? '选择接口…' : '还没有接口',
                                              ),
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
                                              placeholder: '例如：前置 用户登录',
                                            }),
                                          ),
                                        )
                                      : step.kind === 'condition'
                                        ? h(
                                            'div',
                                            { className: 'tp-stack tp-gap-2' },
                                            h(
                                              'div',
                                              { className: 'tp-step-grid' },
                                              h(
                                                Field,
                                                { label: '条件表达式（不命中时自动跳过下一步）' },
                                                h(VarAutocompleteField, {
                                                  as: 'input',
                                                  value: step.conditionExpr ?? '',
                                                  placeholder: '例如 {{status}} == "ok" 或 {{count}} >= 1',
                                                  suggestions: getStepVarSuggestions(index),
                                                  onChange: (nextVal: string) =>
                                                    updateStep(index, { conditionExpr: nextVal }),
                                                  ariaLabel: `第 ${index + 1} 步条件表达式`,
                                                }),
                                                h(VarPreviewStrip, {
                                                  text: step.conditionExpr ?? '',
                                                  suggestions: getStepVarSuggestions(index),
                                                  onQuickAddMissing: jumpToEnvForMissingVar,
                                                  quickAddLabel: '去环境配置 →',
                                                  quickAddTitle: (k) => `点击前往测试环境配置，补充变量 {{${k}}}`,
                                                }),
                                              ),
                                              h(
                                                Field,
                                                { label: '步骤名（可选）' },
                                                h('input', {
                                                  value: step.name,
                                                  maxLength: 120,
                                                  onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                                    updateStep(index, { name: event.target.value }),
                                                  placeholder: '例如：判断订单是否已支付',
                                                }),
                                              ),
                                            ),
                                          )
                                        : step.kind === 'loop'
                                          ? h(
                                              'div',
                                              { className: 'tp-step-grid' },
                                              h(
                                                Field,
                                                { label: '循环次数（1–100，对下一步循环执行并注入 {{__loopIndex}}）' },
                                                h('input', {
                                                  type: 'number',
                                                  min: 1,
                                                  max: 100,
                                                  value: step.loopCount ?? '2',
                                                  onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                                    updateStep(index, { loopCount: event.target.value }),
                                                  'aria-label': `第 ${index + 1} 步循环次数`,
                                                }),
                                              ),
                                              h(
                                                Field,
                                                { label: '步骤名（可选）' },
                                                h('input', {
                                                  value: step.name,
                                                  maxLength: 120,
                                                  onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                                    updateStep(index, { name: event.target.value }),
                                                  placeholder: '例如：轮询查询结果',
                                                }),
                                              ),
                                            )
                                          : step.kind === 'db_assert'
                                            ? h(
                                                'div',
                                                { className: 'tp-stack tp-gap-2' },
                                                h(
                                                  'div',
                                                  { className: 'tp-step-grid' },
                                                  h(
                                                    Field,
                                                    { label: '只读数据库连接（留空复用环境默认连接）' },
                                                    h(
                                                      Select,
                                                      {
                                                        value: step.dbConnectionId ?? '',
                                                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                                          updateStep(index, { dbConnectionId: event.target.value }),
                                                        'aria-label': `第 ${index + 1} 步数据库连接`,
                                                      },
                                                      h('option', { value: '' }, '复用环境默认只读连接'),
                                                      dbConnItems.map((c) =>
                                                        h(
                                                          'option',
                                                          { key: c.id, value: c.id },
                                                          `${c.id} · ${c.name}（${c.kind}）`,
                                                        ),
                                                      ),
                                                    ),
                                                  ),
                                                  h(
                                                    Field,
                                                    { label: '公共 SQL 模板（可选）' },
                                                    h(
                                                      Select,
                                                      {
                                                        value: step.sqlSnippetId ?? '',
                                                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                                          updateStep(index, { sqlSnippetId: event.target.value }),
                                                        'aria-label': `第 ${index + 1} 步SQL模板`,
                                                      },
                                                      h('option', { value: '' }, '不使用模板（填写下方内联 SQL）'),
                                                      sqlSnippetItems.map((s) =>
                                                        h('option', { key: s.id, value: s.id }, `${s.id} · ${s.name}`),
                                                      ),
                                                    ),
                                                  ),
                                                ),
                                                h(
                                                  'div',
                                                  { className: 'tp-step-grid' },
                                                  h(
                                                    Field,
                                                    { label: '预期返回行数（留空默认校验 > 0 行）' },
                                                    h('input', {
                                                      type: 'number',
                                                      min: 0,
                                                      value: step.expectedRowCount ?? '',
                                                      placeholder: '例如 1',
                                                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                                        updateStep(index, { expectedRowCount: event.target.value }),
                                                    }),
                                                  ),
                                                  h(
                                                    Field,
                                                    { label: '步骤名（可选）' },
                                                    h('input', {
                                                      value: step.name,
                                                      maxLength: 120,
                                                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                                        updateStep(index, { name: event.target.value }),
                                                      placeholder: '例如：核对订单落库记录',
                                                    }),
                                                  ),
                                                ),
                                                h(
                                                  Field,
                                                  { label: '内联只读 SQL（未选模板时必填，仅允许 SELECT / WITH）' },
                                                  h(VarAutocompleteField, {
                                                    as: 'textarea',
                                                    value: step.body,
                                                    rows: 2,
                                                    placeholder: 'SELECT id FROM orders WHERE id = {{orderId}}',
                                                    suggestions: getStepVarSuggestions(index),
                                                    onChange: (nextVal: string) => updateStep(index, { body: nextVal }),
                                                  }),
                                                  h(VarPreviewStrip, {
                                                    text: step.body,
                                                    suggestions: getStepVarSuggestions(index),
                                                    onQuickAddMissing: jumpToEnvForMissingVar,
                                                    quickAddLabel: '去环境配置 →',
                                                    quickAddTitle: (k) => `点击前往测试环境配置，补充变量 {{${k}}}`,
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
                                                  'aria-label': `第 ${index + 1} 步等待毫秒`,
                                                }),
                                              ),
                                    step.kind === 'request' && boundProtocol !== 'http'
                                      ? h(
                                          React.Fragment,
                                          null,
                                          h(
                                            Field,
                                            { label: '协议动作（留空自动：WebSocket 连接 / MQTT 按方法发布或订阅）' },
                                            h(
                                              Select,
                                              {
                                                value: step.protocolAction ?? '',
                                                'aria-label': `第 ${index + 1} 步协议动作`,
                                                onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                                  updateStep(index, { protocolAction: event.target.value }),
                                              },
                                              h('option', { value: '' }, '自动（按接口默认）'),
                                              h(
                                                'option',
                                                { value: boundProtocol === 'websocket' ? 'connect' : 'publish' },
                                                boundProtocol === 'websocket' ? '连接 connect' : '发布 publish',
                                              ),
                                              h(
                                                'option',
                                                { value: boundProtocol === 'websocket' ? 'send' : 'subscribe' },
                                                boundProtocol === 'websocket' ? '发送 send' : '订阅 subscribe',
                                              ),
                                              h(
                                                'option',
                                                { value: 'receive' },
                                                boundProtocol === 'websocket'
                                                  ? '接收消息 receive'
                                                  : '订阅并接收 receive',
                                              ),
                                            ),
                                          ),
                                          h(
                                            'label',
                                            { className: 'tp-flex-row tp-gap-2', style: { alignItems: 'center' } },
                                            h('input', {
                                              type: 'checkbox',
                                              checked: Boolean(step.protocolWaitMessage),
                                              onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                                updateStep(index, { protocolWaitMessage: event.target.checked }),
                                            }),
                                            h(
                                              'span',
                                              { className: 'tp-hint tp-m-0' },
                                              boundProtocol === 'websocket'
                                                ? '发送 / 连接后等待一条消息'
                                                : '发布后等待一条消息（MQTT_REPLY_TOPIC 或同主题）',
                                            ),
                                          ),
                                          boundProtocol === 'mqtt'
                                            ? h(
                                                React.Fragment,
                                                null,
                                                h(
                                                  Field,
                                                  { label: 'QoS' },
                                                  h(
                                                    Select,
                                                    {
                                                      value: String(step.protocolQos ?? 0),
                                                      'aria-label': `第 ${index + 1} 步 MQTT QoS`,
                                                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                                        updateStep(index, {
                                                          protocolQos: event.target.value === '1' ? 1 : 0,
                                                        }),
                                                    },
                                                    h('option', { value: '0' }, 'QoS 0'),
                                                    h('option', { value: '1' }, 'QoS 1'),
                                                  ),
                                                ),
                                                h(
                                                  'label',
                                                  {
                                                    className: 'tp-flex-row tp-gap-2',
                                                    style: { alignItems: 'center' },
                                                  },
                                                  h('input', {
                                                    type: 'checkbox',
                                                    checked: Boolean(step.protocolRetain),
                                                    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                                      updateStep(index, { protocolRetain: event.target.checked }),
                                                  }),
                                                  h('span', { className: 'tp-hint tp-m-0' }, 'retain（保留消息）'),
                                                ),
                                              )
                                            : null,
                                        )
                                      : null,
                                    step.kind === 'request'
                                      ? h(
                                          Field,
                                          {
                                            label:
                                              boundProtocol === 'http'
                                                ? '请求体覆盖（可选，留空沿用接口定义）'
                                                : '消息内容覆盖（可选，留空沿用协议接口定义）',
                                          },
                                          h(VarAutocompleteField, {
                                            as: 'textarea',
                                            value: step.body,
                                            rows: 3,
                                            placeholder: '{"username":"demo"}；支持 {{变量}} 替换',
                                            suggestions: getStepVarSuggestions(index),
                                            onChange: (nextVal: string) => updateStep(index, { body: nextVal }),
                                            ariaLabel: `第 ${index + 1} 步请求体`,
                                          }),
                                          h(VarPreviewStrip, {
                                            text: step.body,
                                            suggestions: getStepVarSuggestions(index),
                                            onQuickAddMissing: jumpToEnvForMissingVar,
                                            quickAddLabel: '去环境配置 →',
                                            quickAddTitle: (k) => `点击前往测试环境配置，补充变量 {{${k}}}`,
                                          }),
                                          h(
                                            'div',
                                            { className: 'tp-flex-row tp-gap-2 tp-mt-2' },
                                            h(
                                              'button',
                                              {
                                                type: 'button',
                                                className: 'tp-btn tp-btn-sm',
                                                disabled: !boundApi?.body?.trim(),
                                                onClick: () => updateStep(index, { body: boundApi?.body ?? '' }),
                                              },
                                              '载入接口请求体',
                                            ),
                                            h(
                                              'button',
                                              {
                                                type: 'button',
                                                className: 'tp-btn tp-btn-sm',
                                                disabled: !step.body,
                                                onClick: () => updateStep(index, { body: '' }),
                                              },
                                              '清空覆盖',
                                            ),
                                            h(
                                              'span',
                                              { className: 'tp-hint' },
                                              boundApi?.body?.trim()
                                                ? '载入后可在本步骤单独修改，不影响接口定义。'
                                                : '接口定义暂无请求体，可直接填写本步骤覆盖。',
                                            ),
                                          ),
                                        )
                                      : null,
                                    step.kind === 'request'
                                      ? h(
                                          'div',
                                          { className: 'tp-mt-3' },
                                          rulesEditor.renderRules({
                                            drafts: {
                                              assertions: step.assertions ?? [],
                                              extracts: step.extracts ?? [],
                                            },
                                            errors: stepErrors[index] ?? null,
                                            title: '本步骤断言与变量提取',
                                            hint: boundApi
                                              ? '留空时沿用接口定义中的断言与变量提取；配置后仅对本步骤生效。'
                                              : '选择接口后，可用「同步接口断言」把接口定义复制到本步骤。',
                                            onChange: (next) =>
                                              updateStep(index, {
                                                assertions: next.assertions,
                                                extracts: next.extracts,
                                              }),
                                          }),
                                          h(
                                            'div',
                                            { className: 'tp-flex-row tp-gap-2 tp-mt-2' },
                                            h(
                                              'button',
                                              {
                                                type: 'button',
                                                className: 'tp-btn tp-btn-sm',
                                                disabled: !boundApi,
                                                onClick: () =>
                                                  updateStep(index, {
                                                    assertions: assertionDraftsOf(boundApi?.assertions),
                                                    extracts: extractDraftsOf(boundApi?.extracts),
                                                  }),
                                              },
                                              '同步接口断言',
                                            ),
                                            h(
                                              'span',
                                              { className: 'tp-hint' },
                                              '覆盖本步骤当前配置，保存后对本步骤生效。',
                                            ),
                                          ),
                                          h(
                                            'details',
                                            { className: 'tp-mt-3' },
                                            h(
                                              'summary',
                                              { className: 'tp-hint tp-cursor-pointer tp-fw-500' },
                                              '前置 / 后置 JS 脚本（签名、令牌注入、清理）',
                                            ),
                                            h(
                                              'div',
                                              { className: 'tp-stack tp-mt-2' },
                                              h(
                                                'div',
                                                { className: 'tp-flex-row tp-gap-1 tp-flex-wrap' },
                                                h(
                                                  'button',
                                                  {
                                                    type: 'button',
                                                    className: 'tp-btn tp-btn-sm',
                                                    onClick: () =>
                                                      updateStep(index, { preScript: SCRIPT_TEMPLATES.hmac.code }),
                                                  },
                                                  '插入 HMAC 签名模板',
                                                ),
                                                h(
                                                  'button',
                                                  {
                                                    type: 'button',
                                                    className: 'tp-btn tp-btn-sm',
                                                    onClick: () =>
                                                      updateStep(index, { preScript: SCRIPT_TEMPLATES.bearer.code }),
                                                  },
                                                  '插入 Bearer 注入模板',
                                                ),
                                                h(
                                                  'button',
                                                  {
                                                    type: 'button',
                                                    className: 'tp-btn tp-btn-sm',
                                                    onClick: () =>
                                                      updateStep(index, {
                                                        postScript: SCRIPT_TEMPLATES.cleanup.code,
                                                        postScriptAlways: true,
                                                      }),
                                                  },
                                                  '插入数据清理模板',
                                                ),
                                              ),
                                              h(
                                                Field,
                                                {
                                                  label:
                                                    '前置脚本（preScript，可改写 request.headers/body 与 variables）',
                                                },
                                                h('textarea', {
                                                  className: 'tp-mono',
                                                  rows: 3,
                                                  value: step.preScript ?? '',
                                                  placeholder: "例如：request.headers['X-Trace'] = String(Date.now());",
                                                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
                                                    updateStep(index, { preScript: e.target.value }),
                                                }),
                                              ),
                                              h(
                                                Field,
                                                {
                                                  label:
                                                    '后置脚本（postScript，可读取 response.status/body 与写 variables）',
                                                },
                                                h('textarea', {
                                                  className: 'tp-mono',
                                                  rows: 3,
                                                  value: step.postScript ?? '',
                                                  placeholder: "例如：console.log('status=', response.status);",
                                                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
                                                    updateStep(index, { postScript: e.target.value }),
                                                }),
                                              ),
                                              h(
                                                'div',
                                                { className: 'tp-flex-between' },
                                                h(
                                                  'label',
                                                  { className: 'tp-flex-row tp-gap-1 tp-cursor-pointer' },
                                                  h('input', {
                                                    type: 'checkbox',
                                                    checked: Boolean(step.postScriptAlways),
                                                    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                                      updateStep(index, { postScriptAlways: e.target.checked }),
                                                  }),
                                                  h('span', { className: 'tp-hint' }, '请求失败也执行后置脚本'),
                                                ),
                                                h(
                                                  'div',
                                                  { className: 'tp-flex-row tp-gap-1' },
                                                  h(
                                                    'button',
                                                    {
                                                      type: 'button',
                                                      className: 'tp-btn tp-btn-sm',
                                                      disabled: !(step.preScript ?? '').trim(),
                                                      onClick: () => {
                                                        void testStepScript(index, 'pre', step.preScript ?? '')
                                                      },
                                                    },
                                                    '试跑前置',
                                                  ),
                                                  h(
                                                    'button',
                                                    {
                                                      type: 'button',
                                                      className: 'tp-btn tp-btn-sm',
                                                      disabled: !(step.postScript ?? '').trim(),
                                                      onClick: () => {
                                                        void testStepScript(index, 'post', step.postScript ?? '')
                                                      },
                                                    },
                                                    '试跑后置',
                                                  ),
                                                ),
                                              ),
                                              scriptTestOut[index]
                                                ? h(
                                                    'div',
                                                    { className: scriptTestOut[index].ok ? 'tp-hint' : 'tp-field-err' },
                                                    scriptTestOut[index].ok
                                                      ? `试跑通过；日志：${scriptTestOut[index].logs.join(' | ') || '（无输出）'}`
                                                      : `试跑失败：${scriptTestOut[index].error ?? '未知错误'}`,
                                                  )
                                                : null,
                                            ),
                                          ),
                                        )
                                      : null,
                                    step.kind === 'request' && apiItems.length === 0
                                      ? h(
                                          'div',
                                          { className: 'tp-hint' },
                                          '还没有接口，先去「接口资产 → 接口管理」导入或登记接口。',
                                        )
                                      : null,
                                  ),
                                ),
                                index < steps.length - 1 ? h('div', { className: 'tp-flow-connector' }, '↓') : null,
                              )
                            }),
                          )
                        })(),
                    h(
                      'div',
                      { className: 'tp-row tp-mt-3' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn',
                          disabled: steps.length >= MAX_SCENARIO_STEPS,
                          onClick: addStep,
                        },
                        '添加步骤',
                      ),
                      h(
                        'span',
                        { className: 'tp-hint' },
                        `步骤按 N1、N2… 顺序执行（最多 ${MAX_SCENARIO_STEPS} 个）；开启「与下一步并行」时相邻两步同时发送。`,
                      ),
                    ),
                  ),
                  outcome
                    ? h(
                        DrawerSection,
                        { title: '执行结果' },
                        h(ScenarioResultView, {
                          data: runToResultData(outcome),
                          envName: envName(outcome.environmentId),
                        }),
                      )
                    : null,
                )
              : null,
            editorTab === 'json'
              ? h(
                  DrawerSection,
                  { title: '节点流 JSON' },
                  h(
                    'div',
                    { className: 'tp-hint' },
                    'JSON 与当前用例配置、节点流表单保持同一份草稿；修改文本后点击「应用 JSON 到表单」再保存。',
                  ),
                  h('textarea', {
                    className: 'tp-input tp-mono',
                    style: { width: '100%', minHeight: 380, marginTop: 8 },
                    'aria-label': '节点流 JSON',
                    value: jsonText ?? draftJson,
                    spellCheck: false,
                    onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                      setJsonText(event.target.value)
                      if (jsonError) setJsonError('')
                    },
                  }),
                  jsonError ? h('div', { className: 'tp-field-err' }, jsonError) : null,
                  h(
                    'div',
                    { className: 'tp-row tp-gap-2 tp-mt-2' },
                    h('button', { type: 'button', className: 'tp-btn', onClick: copyDraftJson }, '复制 JSON'),
                    h(
                      'button',
                      { type: 'button', className: 'tp-btn tp-btn-primary', onClick: applyDraftJson },
                      '应用 JSON 到表单',
                    ),
                    h(
                      'span',
                      { className: 'tp-hint' },
                      jsonText !== null && jsonText !== draftJson
                        ? 'JSON 已修改，应用后回填表单。'
                        : '当前 JSON 与表单一致。',
                    ),
                  ),
                )
              : null,
            editorTab === 'runs'
              ? h(
                  React.Fragment,
                  null,
                  outcome
                    ? h(
                        DrawerSection,
                        { title: '本次执行结果' },
                        h(ScenarioResultView, {
                          data: runToResultData(outcome),
                          envName: envName(outcome.environmentId),
                        }),
                      )
                    : null,
                  current
                    ? h(
                        DrawerSection,
                        { title: '历史执行' },
                        h(ScenarioHistory, { scenarioId: current.id, runs: historyRuns, envName }),
                      )
                    : h(Empty, { text: '保存节点流并执行后，将在此展示历史运行结果。' }),
                )
              : null,
          ),
    )
  }

  return { ScenarioEditor }
}
