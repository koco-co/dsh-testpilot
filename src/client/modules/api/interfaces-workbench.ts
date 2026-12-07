/**
 * 接口详情与分栏调试工作台抽屉（含一键生成断言 / 提取变量）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { ApiItem, EnvItem, RunRecord, RunItem } from './types.js'
import { SOURCE_LABEL } from '../../workbench-config.js'
import {
  assertionDraftsOf,
  createRulesEditor,
  extractDraftsOf,
  validateRules,
  type AssertionDraft,
  type ExtractDraft,
  type RulesErrors,
} from '../../rules-editor.js'
import { bodyFieldWarnings, topLevelBodyFields, MENU_ITEM_STYLE } from './interfaces-form.js'

export function createInterfacesWorkbenchSection(
  kit: ClientKit,
  deps: {
    GenerateCasesDrawer: (props: { target: 'interface' | 'scenario'; targetId: string; targetName: string; onClose: () => void }) => JSX.Element
  },
) {
  const { GenerateCasesDrawer } = deps
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    qaConfirm,
    navigateWorkbench,
    nowText,
    methodClass,
    jsonText,
    Badge,
    QaButton,
    QaSelect,
    QaModal,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Kv,
    Empty,
    Field,
    AssertionsTable,
    CsvImportButton,
  } = kit

  const rulesEditor = createRulesEditor(kit)

  /** 接口详情抽屉：只读信息 + 草稿确认 + 调试执行。 */
  function InterfaceDrawer(props: {
    apiId: string
    /** 外部编辑保存后递增，用于让详情重新拉取接口定义。 */
    refreshKey?: number
    onClose: () => void
    onChanged: () => void
    onEdit?: (item: ApiItem) => void
    onDeleted?: (item: ApiItem) => void
  }): JSX.Element {
    const detail = useLoad<{ item: ApiItem }>(() => call(`/qa/api/interfaces/${props.apiId}`), [props.apiId, props.refreshKey ?? 0])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/qa/api/environments'), [])
    const [environmentId, setEnvironmentId] = useState('')
    const [running, setRunning] = useState(false)
    const [confirming, setConfirming] = useState(false)
    const [actionError, setActionError] = useState<string | null>(null)
    const [execResult, setExecResult] = useState<RunRecord | null>(null)
    /** 执行前置校验：把问题定位到具体字段，避免点击后界面毫无反应。 */
    const [execFieldError, setExecFieldError] = useState<{ field: 'env' | 'headers' | 'variables' | 'body'; message: string } | null>(null)
    /** 右上角瞬时提示，用于告知「为什么没有执行」。 */
    const [execNotice, setExecNotice] = useState<string | null>(null)
    /** 执行结束后结果区高亮 2 秒，帮助用户定位到刚产生的记录。 */
    const [execFlash, setExecFlash] = useState(false)
    const [execCopied, setExecCopied] = useState(false)
    const envRowRef = React.useRef<HTMLDivElement | null>(null)
    const headersAreaRef = React.useRef<HTMLTextAreaElement | null>(null)
    const variablesAreaRef = React.useRef<HTMLTextAreaElement | null>(null)
    const bodyAreaRef = React.useRef<HTMLTextAreaElement | null>(null)
    const resultAnchorRef = React.useRef<HTMLDivElement | null>(null)
    const flashTimerRef = React.useRef<number | null>(null)
    const [dataRowsText, setDataRowsText] = useState('')
    const [dataBusy, setDataBusy] = useState(false)
    const [dataRunId, setDataRunId] = useState<string | null>(null)
    const [dataConfirmStop, setDataConfirmStop] = useState(false)
    const [dataResult, setDataResult] = useState<{
      runId?: string
      status?: string
      summary: { total: number; passed: number; failed: number; skipped?: number }
      rows: Array<{ index: number; name: string; runId: string; status: string; statusCode: number | null; ms: number; error: string | null }>
    } | null>(null)
    const [tab, setTab] = useState<'doc' | 'debug' | 'cases'>('doc')
    const cases = useLoad<{ items: Array<{ id: string; title: string; priority: string; status: string; updatedAt: string; interfaceId?: string | null }> }>(() => call('/qa/api/cases'), [props.apiId])
    const linkedCases = (cases.data?.items ?? []).filter((entry) => entry.interfaceId === props.apiId)
    /** 引用本接口的节点流，供「按场景生成用例」选择场景。 */
    const scenarios = useLoad<{ items: Array<{ id: string; name: string; steps?: Array<{ interfaceId?: string | null }> }> }>(() => call('/qa/api/scenarios'), [])
    const relatedScenarios = (scenarios.data?.items ?? []).filter((entry) => (entry.steps ?? []).some((step) => step.interfaceId === props.apiId))
    /** 调试请求覆盖项：请求头 / 请求体 / 变量以文本编辑，执行时覆盖接口定义。 */
    const [headersText, setHeadersText] = useState('{}')
    const [bodyText, setBodyText] = useState('')
    const [variablesText, setVariablesText] = useState('{}')
    const [requestError, setRequestError] = useState<string | null>(null)
    const [bodyError, setBodyError] = useState<string | null>(null)
    const [savingBody, setSavingBody] = useState(false)
    /** 文档标签的断言与变量提取编辑草稿，保存后写入接口定义。 */
    const [assertionDrafts, setAssertionDrafts] = useState<AssertionDraft[]>([])
    const [extractDrafts, setExtractDrafts] = useState<ExtractDraft[]>([])
    const [rulesErrors, setRulesErrors] = useState<RulesErrors | null>(null)
    const [rulesMessage, setRulesMessage] = useState<string | null>(null)
    const [rulesSaving, setRulesSaving] = useState(false)
    const [headersError, setHeadersError] = useState<string | null>(null)
    const [headersMessage, setHeadersMessage] = useState<string | null>(null)
    const [headersSaving, setHeadersSaving] = useState(false)
    /** 详情页动作区：生成用例、按场景生成、更多菜单与删除确认。 */
    const [generateInterfaceOpen, setGenerateInterfaceOpen] = useState(false)
    const [generateScenario, setGenerateScenario] = useState<{ id: string; name: string } | null>(null)
    const [scenarioPickerOpen, setScenarioPickerOpen] = useState(false)
    const [moreOpen, setMoreOpen] = useState(false)
    const [actionMessage, setActionMessage] = useState<string | null>(null)
    const moreRef = React.useRef<HTMLDivElement | null>(null)
    useEffect(() => {
      if (!moreOpen) return undefined
      const onMouseDown = (event: MouseEvent): void => {
        const node = moreRef.current
        if (node && event.target instanceof Node && node.contains(event.target)) return
        setMoreOpen(false)
      }
      document.addEventListener('mousedown', onMouseDown)
      return () => document.removeEventListener('mousedown', onMouseDown)
    }, [moreOpen])
    useEffect(() => {
      const current = detail.data?.item
      if (!current) return
      setHeadersText(JSON.stringify(current.headers ?? {}, null, 2))
      const definedBody = (current.body ?? '').trim()
      if (definedBody) {
        let pretty = definedBody
        try {
          pretty = JSON.stringify(JSON.parse(definedBody), null, 2)
        } catch {
          pretty = definedBody
        }
        setBodyText(pretty)
      } else {
        const bodyParams = (current.params ?? []).filter((param) => param.in === 'body')
        setBodyText(bodyParams.length > 0 ? JSON.stringify(Object.fromEntries(bodyParams.map((param) => [param.name, ''])), null, 2) : '')
      }
      setVariablesText('{}')
      setRequestError(null)
      setBodyError(null)
      setAssertionDrafts(assertionDraftsOf(current.assertions))
      setExtractDrafts(extractDraftsOf(current.extracts))
      setRulesErrors(null)
      setRulesMessage(null)
      setHeadersError(null)
      setHeadersMessage(null)
    }, [detail.data?.item?.id])

    /** 仅当文本看起来是 JSON（以 { 或 [ 开头）时才校验，普通文本请求体保持原样发送。 */
    const validateBodyText = (text: string): string | null => {
      const trimmed = text.trim()
      if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) return null
      try {
        JSON.parse(trimmed)
        return null
      } catch (err) {
        return `请求体不是合法 JSON：${err instanceof Error ? err.message : String(err)}`
      }
    }

    const formatBodyText = (): void => {
      const trimmed = bodyText.trim()
      if (!trimmed) {
        setBodyError(null)
        return
      }
      try {
        setBodyText(JSON.stringify(JSON.parse(trimmed), null, 2))
        setBodyError(null)
      } catch (err) {
        setBodyError(`请求体不是合法 JSON，无法格式化：${err instanceof Error ? err.message : String(err)}`)
      }
    }

    const runToDataResult = (run: any, totalRows: number) => {
      const steps = Array.isArray(run?.steps) ? run.steps : []
      const rows = steps.map((s: any, idx: number) => ({
        index: typeof s.index === 'number' ? s.index + 1 : idx + 1,
        name: String(s.name ?? `第 ${idx + 1} 行`),
        runId: String(s.nodeId ?? `ROW-${idx + 1}`),
        status: String(s.status ?? 'pending'),
        statusCode: typeof s.statusCode === 'number' ? s.statusCode : null,
        ms: typeof s.ms === 'number' ? s.ms : 0,
        error: typeof s.error === 'string' ? s.error : null,
      }))
      const passed = rows.filter((r: any) => r.status === 'passed').length
      const failed = rows.filter((r: any) => r.status === 'failed' || r.status === 'error').length
      const skipped = rows.filter((r: any) => r.status === 'skipped').length
      return {
        runId: String(run?.id ?? ''),
        status: String(run?.status ?? 'running'),
        summary: { total: totalRows || rows.length, passed, failed, skipped },
        rows,
      }
    }

    const executeDataDriven = async (overrideRows?: Array<{ name?: string; variables: Record<string, string> }>): Promise<void> => {
      setDataBusy(true)
      setActionError(null)
      setDataResult(null)
      setDataRunId(null)
      try {
        let dataRows: Array<{ name?: string; variables: Record<string, string> }>
        if (overrideRows) {
          dataRows = overrideRows
        } else {
          const parsed = JSON.parse(dataRowsText) as unknown
          if (!Array.isArray(parsed)) throw new Error('数据行必须是 JSON 数组，例如 [{"username":"demo"}]')
          dataRows = parsed.map((row, index) => {
            if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`第 ${index + 1} 行不是对象`)
            const variables: Record<string, string> = {}
            for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
              if (typeof value !== 'string') throw new Error(`第 ${index + 1} 行的变量 ${key} 必须是字符串`)
              variables[key] = value
            }
            return { variables }
          })
        }
        if (dataRows.length === 0) throw new Error('至少需要一行数据')
        const startData = await call('/qa/api/execute/data-driven', {
          method: 'POST',
          body: JSON.stringify({ interfaceId: props.apiId, environmentId, dataRows }),
        })
        const runId = String(startData?.runId ?? startData?.run?.id ?? '')
        const totalRows = Number(startData?.totalRows ?? dataRows.length)
        setDataRunId(runId)
        setDataResult(runToDataResult(startData?.run, totalRows))

        // 轮询直到终态（兼容无 SSE 环境与真实宿主）
        let finished = false
        for (let tick = 0; tick < 400; tick += 1) {
          await new Promise((r) => window.setTimeout(r, 800))
          const polled = await call(`/qa/api/runs/${encodeURIComponent(runId)}`)
          const run = polled?.item
          if (!run) break
          setDataResult(runToDataResult(run, totalRows))
          if (!['queued', 'running'].includes(String(run.status))) {
            finished = true
            break
          }
        }
        if (finished) props.onChanged()
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
      } finally {
        setDataBusy(false)
        setDataConfirmStop(false)
      }
    }

    const stopDataDriven = async (): Promise<void> => {
      if (!dataRunId) return
      try {
        await call(`/qa/api/runs/${encodeURIComponent(dataRunId)}/cancel`, { method: 'POST' })
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
      } finally {
        setDataConfirmStop(false)
      }
    }

    const item = detail.data?.item
    const isDraft = item?.status === 'draft'

    const confirmItem = async (): Promise<void> => {
      setConfirming(true)
      setActionError(null)
      try {
        await call(`/qa/api/interfaces/${props.apiId}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
      } finally {
        setConfirming(false)
      }
    }

    /** 把调试覆盖项解析成对象；空文本视为不覆盖。 */
    const parseOverrideObject = (text: string, label: string): Record<string, string> | undefined => {
      const trimmed = text.trim()
      if (!trimmed) return undefined
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        throw new Error(`${label}不是合法 JSON：${trimmed.slice(0, 80)}`)
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label}必须是 JSON 对象`)
      const result: Record<string, string> = {}
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value !== 'string') throw new Error(`${label}的 ${key} 必须是字符串`)
        result[key] = value
      }
      return result
    }
    /** 执行结束后把结果区滚到可视范围并高亮 2 秒。 */
    const revealResult = (): void => {
      window.setTimeout(() => {
        const anchor = resultAnchorRef.current
        if (!anchor) return
        anchor.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        setExecFlash(true)
        if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current)
        flashTimerRef.current = window.setTimeout(() => setExecFlash(false), 2000)
      }, 40)
    }
    /** 把校验失败的字段滚动到可视位置并聚焦，用户能立刻改。 */
    const focusExecField = (field: 'env' | 'headers' | 'variables' | 'body'): void => {
      const target =
        field === 'env'
          ? envRowRef.current
          : field === 'headers'
            ? headersAreaRef.current
            : field === 'variables'
              ? variablesAreaRef.current
              : bodyAreaRef.current
      if (!target) return
      target.scrollIntoView({ block: 'center', behavior: 'smooth' })
      if (target instanceof HTMLTextAreaElement) target.focus()
      else target.querySelector('button')?.focus()
    }
    /** 点击执行的统一前置校验：返回第一处问题，没有问题时返回 null。 */
    const validateExecInput = (): { field: 'env' | 'headers' | 'variables' | 'body'; message: string } | null => {
      if (!environmentId) {
        return { field: 'env', message: '请先选择运行环境：请求地址由环境 baseUrl 拼接，未选环境无法确定目标地址。' }
      }
      for (const [field, text, label] of [
        ['headers', headersText, '请求头'],
        ['variables', variablesText, '变量'],
      ] as const) {
        try {
          parseOverrideObject(text, label)
        } catch (err) {
          return { field, message: err instanceof Error ? err.message : String(err) }
        }
      }
      const bodyInvalid = validateBodyText(bodyText)
      if (bodyInvalid) return { field: 'body', message: bodyInvalid }
      return null
    }
    const execute = async (): Promise<void> => {
      const issue = validateExecInput()
      if (issue) {
        setExecFieldError(issue)
        setExecNotice(issue.message)
        setRequestError(null)
        if (issue.field === 'body') setBodyError(issue.message)
        focusExecField(issue.field)
        return
      }
      setExecFieldError(null)
      setExecNotice(null)
      setBodyError(null)
      setRunning(true)
      setActionError(null)
      setRequestError(null)
      setExecCopied(false)
      try {
        const headers = parseOverrideObject(headersText, '请求头')
        const variables = parseOverrideObject(variablesText, '变量')
        const data = await call('/qa/api/execute', {
          method: 'POST',
          body: JSON.stringify({
            interfaceId: props.apiId,
            environmentId: environmentId || null,
            headers,
            variables,
            body: bodyText.trim() ? bodyText.trim() : null,
          }),
        })
        setExecResult(data.run as RunRecord)
        revealResult()
      } catch (err) {
        setRequestError(err instanceof Error ? err.message : String(err))
        revealResult()
      } finally {
        setRunning(false)
      }
    }

    /** 右上角提示 4 秒后自动收起，避免遮挡操作。 */
    useEffect(() => {
      if (!execNotice) return
      const timer = window.setTimeout(() => setExecNotice(null), 4000)
      return () => { window.clearTimeout(timer) }
    }, [execNotice])

    /** 复制本次执行的失败信息，便于贴到缺陷或对话里。 */
    const copyExecError = async (): Promise<void> => {
      const failed = (execResult?.assertions ?? [])
        .filter((entry) => !entry.passed)
        .map((entry) => `断言 ${entry.name ?? entry.type ?? ''}：期望 ${String(entry.expected ?? '—')}，实际 ${String(entry.actual ?? '—')}${entry.message ? `（${entry.message}）` : ''}`)
      const text =
        [execResult?.error, requestError, ...failed].filter((line): line is string => Boolean(line && String(line).trim())).join('\n') ||
        '本次执行没有可复制的错误信息。'
      try {
        await navigator.clipboard.writeText(text)
        setExecCopied(true)
        setExecNotice('已复制错误信息')
        window.setTimeout(() => setExecCopied(false), 2000)
      } catch {
        setExecNotice('浏览器未允许写入剪贴板，请手动选择错误文本复制。')
      }
    }

    /** 把调试区当前请求体保存为接口定义，供批量运行与节点流执行复用。 */
    const saveInterfaceBody = async (): Promise<void> => {
      const bodyInvalid = validateBodyText(bodyText)
      if (bodyInvalid) {
        setBodyError(bodyInvalid)
        setActionError(null)
        return
      }
      setSavingBody(true)
      setActionError(null)
      try {
        await call(`/qa/api/interfaces/${props.apiId}`, { method: 'PATCH', body: JSON.stringify({ body: bodyText.trim() }) })
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
      } finally {
        setSavingBody(false)
      }
    }

    /** 从 JSON 响应体提取叶子字段（最多 24 项），供一键生成断言或变量提取规则。 */
    const extractJsonLeaves = (raw: string | undefined): Array<{ path: string; varName: string; value: unknown; display: string }> => {
      if (!raw || !raw.trim()) return []
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        return []
      }
      const out: Array<{ path: string; varName: string; value: unknown; display: string }> = []
      const walk = (node: unknown, path: string, keyHint: string, depth: number): void => {
        if (out.length >= 24 || depth > 5) return
        if (node === null || typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
          if (path === '$') return
          const safeVar = keyHint.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'val'
          const display = typeof node === 'string' ? `"${node.length > 48 ? `${node.slice(0, 48)}…` : node}"` : String(node)
          out.push({ path, varName: safeVar, value: node, display })
          return
        }
        if (Array.isArray(node)) {
          if (node.length > 0) walk(node[0], `${path}[0]`, `${keyHint || 'item'}_0`, depth + 1)
          return
        }
        if (typeof node === 'object') {
          for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
            if (out.length >= 24) break
            const seg = /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? `.${k}` : `["${k}"]`
            walk(v, `${path}${seg}`, k, depth + 1)
          }
        }
      }
      walk(parsed, '$', '', 0)
      return out
    }

    const [adoptNotice, setAdoptNotice] = useState<string | null>(null)
    const [adoptingKey, setAdoptingKey] = useState<string | null>(null)

    const adoptAssertionFromResponse = async (path: string, value: unknown): Promise<void> => {
      if (!item) return
      const key = `assert:${path}`
      setAdoptingKey(key)
      setAdoptNotice(null)
      try {
        const nextAssertions = [
          ...(item.assertions ?? []),
          { type: 'jsonpath' as const, path, expected: value },
        ]
        await call(`/qa/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ assertions: nextAssertions }),
        })
        setAdoptNotice(`已添加断言：${path} == ${JSON.stringify(value)}`)
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
      } finally {
        setAdoptingKey(null)
      }
    }

    const adoptExtractFromResponse = async (path: string, varName: string): Promise<void> => {
      if (!item) return
      const key = `extract:${path}`
      setAdoptingKey(key)
      setAdoptNotice(null)
      try {
        const existingNames = new Set((item.extracts ?? []).map((e) => e.name))
        let finalName = varName
        let suffix = 2
        while (existingNames.has(finalName)) {
          finalName = `${varName}_${suffix}`
          suffix += 1
        }
        const nextExtracts = [
          ...(item.extracts ?? []),
          { name: finalName, from: 'jsonpath' as const, expr: path },
        ]
        await call(`/qa/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ extracts: nextExtracts }),
        })
        setAdoptNotice(`已添加变量提取：{{${finalName}}} ← ${path}`)
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
      } finally {
        setAdoptingKey(null)
      }
    }

    /** 校验并保存断言与变量提取：写入接口定义，调试、批量执行与节点流执行共用。 */
    const saveRules = async (): Promise<void> => {
      const validation = validateRules({ assertions: assertionDrafts, extracts: extractDrafts })
      setRulesErrors(validation.errors)
      setRulesMessage(null)
      if (!validation.ok) return
      setRulesSaving(true)
      setActionError(null)
      try {
        await call(`/qa/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ assertions: validation.values.assertions, extracts: validation.values.extracts }),
        })
        setRulesMessage('断言与变量提取已保存')
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
      } finally {
        setRulesSaving(false)
      }
    }

    /** 把文档标签的请求头文本保存为接口定义，供批量运行与节点流执行复用。 */
    const saveHeaders = async (): Promise<void> => {
      setHeadersError(null)
      setHeadersMessage(null)
      let headers: Record<string, string> | undefined
      try {
        headers = parseOverrideObject(headersText, '请求头')
      } catch (err) {
        setHeadersError(err instanceof Error ? err.message : String(err))
        return
      }
      if (!headers) {
        setHeadersError('请求头不能为空；如需清空请填写 {}。')
        return
      }
      setHeadersSaving(true)
      setActionError(null)
      try {
        await call(`/qa/api/interfaces/${props.apiId}`, { method: 'PATCH', body: JSON.stringify({ headers }) })
        setHeadersMessage('请求头已保存')
        detail.reload()
        props.onChanged()
      } catch (err) {
        setHeadersError(err instanceof Error ? err.message : String(err))
      } finally {
        setHeadersSaving(false)
      }
    }

    /** 复制接口路径到剪贴板，供联调或粘贴到其他工具。 */
    const copyPath = async (): Promise<void> => {
      if (!item) return
      setMoreOpen(false)
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(item.path)
        } else {
          const helper = document.createElement('textarea')
          helper.value = item.path
          helper.style.position = 'fixed'
          helper.style.opacity = '0'
          document.body.appendChild(helper)
          helper.select()
          const copied = document.execCommand('copy')
          helper.remove()
          if (!copied) throw new Error('浏览器未授权剪贴板写入')
        }
        setActionMessage('已复制接口路径')
        setActionError(null)
      } catch (err) {
        setActionMessage(null)
        setActionError(`复制失败：${err instanceof Error ? err.message : String(err)}`)
      }
    }

    const removeInterface = async (): Promise<void> => {
      if (!item) return
      setMoreOpen(false)
      const confirmed = await qaConfirm(`删除接口「${item.name}」？删除后其请求定义与错误码一并移除，已生成的用例与节点流不会被级联删除；若仍有用例或节点流引用它，会提示你先处理。`, {
        title: '删除接口',
        confirmLabel: '删除接口',
        danger: true,
      })
      if (!confirmed) return
      setActionError(null)
      try {
        await call(`/qa/api/interfaces/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        props.onDeleted?.(item)
        props.onClose()
      } catch (err) {
        setActionError(`删除失败：${err instanceof Error ? err.message : String(err)}`)
      }
    }

    /** 按场景生成用例：仅有一个关联节点流时直接打开生成弹窗，多个时先让用户选择。 */
    const openScenarioGenerate = (): void => {
      setMoreOpen(false)
      setActionError(null)
      if (scenarios.loading) {
        setActionError('正在加载节点流，请稍后再试。')
        return
      }
      if (relatedScenarios.length === 0) {
        setActionError('该接口还没有被任何节点流引用；先在「业务流程」页把接口编排为节点流，再按场景生成用例。')
        return
      }
      if (relatedScenarios.length === 1) {
        setGenerateScenario({ id: relatedScenarios[0].id, name: relatedScenarios[0].name })
      } else {
        setScenarioPickerOpen(true)
      }
    }

    const confirmButton = isDraft
      ? h('button', { className: 'qa-btn qa-btn-primary', disabled: confirming, onClick: confirmItem }, confirming ? '确认中…' : '确认')
      : null
    const assertions = item?.assertions ?? []
    const extracts = item?.extracts ?? []
    const bodyFields = topLevelBodyFields(item?.params)
    const bodyWarnings = bodyFieldWarnings(bodyText, item?.params)
    const requestParams = (item?.params ?? []).filter((param) => param.in !== 'body')
    const responseExamples = item?.responseExamples ?? []
    const responseFields = item?.responseFields ?? []
    type ErrorCodeEntry = { code?: string | number; status?: number; description?: string; message?: string; reason?: string }
    const errorCodes = ((item as (ApiItem & { errorCodes?: ErrorCodeEntry[] }) | null)?.errorCodes ?? []).slice(0, 20)

    return h(
      React.Fragment,
      null,
      h(
      Drawer,
      {
        title: item ? `${item.id} 接口详情` : '接口详情',
        subtitle: item ? `${item.method} ${item.path}` : props.apiId,
        wide: true,
        headerExtra: h(React.Fragment, null, item ? h(Badge, { status: item.status }) : null, confirmButton),
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: detail.error ?? actionError }),
      item
        ? h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h(
                'nav',
                {
                  'aria-label': '面包屑',
                  style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--dsw-alias-label-secondary,#70696b)', flexWrap: 'wrap' },
                },
                h(
                  'button',
                  { type: 'button', style: { border: 0, background: 'transparent', padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer' }, onClick: props.onClose },
                  '接口管理',
                ),
                h('span', { 'aria-hidden': 'true' }, '/'),
                h('span', null, item.module || '默认'),
                h('span', { 'aria-hidden': 'true' }, '/'),
                h('span', { className: 'qa-mono', style: { color: 'var(--dsw-alias-label-primary,#161616)' } }, `${item.method} ${item.path}`),
              ),
              h(QaButton, { size: 'sm', onClick: props.onClose }, '← 返回接口列表'),
            ),
            execNotice ? h('div', { className: 'qa-toast qa-toast-error qa-toast-right', role: 'alert' }, execNotice) : null,
            h(
              'div',
              { className: 'qa-panel', style: { padding: '12px 14px', marginTop: 4 } },
              h(
                'div',
                { className: 'qa-row', style: { alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
                h('span', { className: `qa-method qa-method-${methodClass(item.method)}` }, item.method),
                h('span', { className: 'qa-mono', style: { fontSize: 14, fontWeight: 600, wordBreak: 'break-all' } }, item.path),
                h('span', { style: { fontSize: 14, fontWeight: 600 } }, item.name),
              ),
              h(
                'div',
                { className: 'qa-row', style: { alignItems: 'center', gap: 12, marginTop: 6, flexWrap: 'wrap' } },
                h('span', { className: 'qa-hint', style: { margin: 0 } }, `所属模块：${item.module || '默认'}`),
                h('span', { className: 'qa-hint', style: { margin: 0 } }, `来源：${item.source ? SOURCE_LABEL[item.source] ?? item.source : '—'}`),
                h('span', { className: 'qa-hint', style: { margin: 0 } }, `更新时间：${nowText(item.updatedAt)}`),
                h(Badge, { status: item.status }),
              ),
              h(
                'div',
                { className: 'qa-row', style: { alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10, flexWrap: 'wrap' } },
                h(
                  'div',
                  { className: 'qa-row', style: { gap: 8, flexWrap: 'wrap' } },
                  h(QaButton, { variant: 'primary', onClick: () => setGenerateInterfaceOpen(true) }, '生成用例'),
                  h(QaButton, { onClick: openScenarioGenerate }, '按场景生成用例'),
                  props.onEdit ? h(QaButton, { onClick: () => props.onEdit?.(item) }, '编辑接口') : null,
                  h(
                    'div',
                    { ref: moreRef, style: { position: 'relative' } },
                    h(QaButton, { onClick: () => setMoreOpen((open) => !open), title: '更多操作' }, '更多 ▾'),
                    moreOpen
                      ? h(
                          'div',
                          {
                            role: 'menu',
                            style: {
                              position: 'absolute',
                              top: 'calc(100% + 4px)',
                              left: 0,
                              zIndex: 30,
                              minWidth: 168,
                              padding: 4,
                              borderRadius: 10,
                              background: 'var(--dsw-alias-bg-overlay,#fff)',
                              border: '.5px solid var(--dsw-alias-border-l1,#e9e9e9)',
                              boxShadow: '0 8px 24px rgba(0,0,0,.12)',
                            },
                          },
                          h('button', { type: 'button', role: 'menuitem', style: MENU_ITEM_STYLE, onClick: () => { void copyPath() } }, '复制接口路径'),
                          h('button', { type: 'button', role: 'menuitem', style: { ...MENU_ITEM_STYLE, color: 'var(--dsw-alias-label-danger,#c62828)' }, onClick: () => { void removeInterface() } }, '删除接口'),
                        )
                      : null,
                  ),
                ),
                h(
                  'div',
                  { className: 'qa-row', style: { alignItems: 'center', gap: 8 }, ref: envRowRef },
                  h('span', { className: 'qa-hint', style: { margin: 0 } }, '运行环境'),
                  h(
                    QaSelect,
                    { className: 'qa-select', value: environmentId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { setEnvironmentId(event.target.value); if (execFieldError?.field === 'env') setExecFieldError(null) }, 'aria-label': '运行环境' },
                    h('option', { value: '' }, '不使用环境'),
                    (envs.data?.items ?? []).map((env) => h('option', { key: env.id, value: env.id }, `${env.id} ${env.name}`)),
                  ),
                ),
                execFieldError?.field === 'env' ? h('div', { className: 'qa-field-err', style: { marginTop: 6 } }, execFieldError.message) : null,
              ),
              actionMessage ? h('div', { className: 'qa-hint', style: { marginTop: 8 } }, actionMessage) : null,
            ),
            h(
              'div',
              { className: 'qa-tabs', role: 'tablist', 'aria-label': '接口详情视图' },
              h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'doc', className: `qa-seg-item${tab === 'doc' ? ' qa-seg-item-active' : ''}`, onClick: () => setTab('doc') }, '文档'),
              h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'debug', className: `qa-seg-item${tab === 'debug' ? ' qa-seg-item-active' : ''}`, onClick: () => setTab('debug') }, '调试'),
              h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'cases', className: `qa-seg-item${tab === 'cases' ? ' qa-seg-item-active' : ''}`, onClick: () => setTab('cases') }, `用例（${linkedCases.length}）`),
            ),
            h(
              'div',
              { style: { display: tab === 'doc' ? undefined : 'none' } },
              h(
                DrawerSection,
                { title: '基本信息' },
              h(
                'dl',
                { className: 'qa-kv' },
                h(Kv, { label: '编号' }, h('span', { className: 'qa-mono' }, item.id)),
                h(Kv, { label: '名称' }, item.name),
                h(Kv, { label: '方法 / 路径' }, h('span', { className: 'qa-mono' }, `${item.method} ${item.path}`)),
                h(Kv, { label: '模块' }, item.module || '—'),
                h(Kv, { label: '来源' }, item.source ? (SOURCE_LABEL[item.source] ?? item.source) : '—'),
                h(Kv, { label: '状态' }, h(Badge, { status: item.status })),
                h(Kv, { label: '说明' }, item.summary || '—'),
                h(Kv, { label: '更新时间' }, nowText(item.updatedAt)),
              ),
            ),
            h(
              DrawerSection,
              { title: '请求定义' },
              h(
                Field,
                { label: '请求头（JSON 对象）' },
                h('textarea', {
                  value: headersText,
                  rows: 3,
                  className: headersError ? 'qa-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                    setHeadersText(event.target.value)
                    setHeadersError(null)
                    setHeadersMessage(null)
                  },
                  placeholder: '{"Authorization":"Bearer {{token}}"}',
                }),
                headersError ? h('div', { className: 'qa-field-err' }, headersError) : null,
                h(
                  'div',
                  { className: 'qa-row', style: { gap: 8, marginTop: 6, alignItems: 'center' } },
                  h('button', { type: 'button', className: 'qa-btn qa-btn-sm', disabled: headersSaving, onClick: () => { void saveHeaders() } }, headersSaving ? '保存中…' : '保存请求头'),
                  h('span', { className: 'qa-hint' }, '支持 {{变量}}，如 Authorization: Bearer {{token}}。'),
                  headersMessage ? h('span', { className: 'qa-success' }, headersMessage) : null,
                ),
              ),
              h('div', { className: 'qa-hint', style: { marginTop: 6 } }, '请求体'),
              h(
                'dl',
                { className: 'qa-kv', style: { marginTop: 4 } },
                h(Kv, { label: '内容类型' }, h('span', { className: 'qa-mono' }, item.contentType ?? 'application/json')),
              ),
              (item.formData ?? []).length > 0
                ? h(
                    'div',
                    { style: { marginTop: 6 } },
                    h('div', { className: 'qa-hint' }, '表单字段'),
                    h(
                      'ul',
                      { style: { margin: '4px 0 0 18px', padding: 0 } },
                      (item.formData ?? []).slice(0, 30).map((field) =>
                        h(
                          'li',
                          { key: field.name },
                          h('span', { className: 'qa-mono' }, field.name),
                          field.type === 'file' ? '（文件）' : '（文本）',
                          field.required ? '必填' : '可选',
                        ),
                      ),
                    ),
                  )
                : null,
              item.body && item.body.trim()
                ? h('pre', { className: 'qa-code' }, item.body)
                : h('div', { className: 'qa-hint' }, '该接口未配置请求体；可在「调试」标签编辑后保存为接口请求体，节点流执行时会自动发送。'),
              (item.contentType ?? '').includes('multipart/form-data')
                ? h('div', { className: 'qa-hint', style: { marginTop: 6 } }, '文件字段的值在调试请求体中填写本机绝对路径（单个文件不超过 5MB），例如 {"file":"/tmp/avatar.png"}；执行时按 multipart/form-data 上传，路径不会入库。')
                : null,
              (item.contentType ?? '').includes('x-www-form-urlencoded')
                ? h('div', { className: 'qa-hint', style: { marginTop: 6 } }, '表单字段在调试请求体中按 JSON 对象填写，例如 {"username":"demo","password":"pass"}，执行时按 application/x-www-form-urlencoded 发送。')
                : null,
              h(
                'div',
                { style: { marginTop: 14 } },
                rulesEditor.renderRules({
                  drafts: { assertions: assertionDrafts, extracts: extractDrafts },
                  errors: rulesErrors,
                  onChange: (next) => {
                    setAssertionDrafts(next.assertions)
                    setExtractDrafts(next.extracts)
                    setRulesErrors(null)
                    setRulesMessage(null)
                  },
                }),
              ),
              h(
                'div',
                { className: 'qa-row', style: { marginTop: 10, alignItems: 'center' } },
                h('button', { type: 'button', className: 'qa-btn qa-btn-primary', disabled: rulesSaving, onClick: () => { void saveRules() } }, rulesSaving ? '保存中…' : '保存断言与提取'),
                rulesMessage ? h('span', { className: 'qa-success' }, rulesMessage) : null,
              ),
              h('div', { className: 'qa-hint', style: { marginTop: 6 } }, '保存后对接口调试、批量执行与节点流执行生效；节点流步骤未单独配置时沿用此处的断言与提取规则。'),
            ),
            ),
            h(
              'div',
              { style: { display: tab === 'doc' ? undefined : 'none' } },
              h(
                DrawerSection,
                { title: '响应说明' },
                item.docSource
                  ? h(
                      'dl',
                      { className: 'qa-kv' },
                      h(Kv, { label: '来源文档' }, item.docSource.title),
                      item.docSource.version ? h(Kv, { label: '文档版本' }, item.docSource.version) : null,
                      item.docSource.fileName ? h(Kv, { label: '文件名' }, h('span', { className: 'qa-mono' }, item.docSource.fileName)) : null,
                      (item.docSource as any).sourceId ? h(Kv, { label: '契约来源' }, h('span', { className: 'qa-mono' }, (item.docSource as any).sourceId)) : null,
                      (item.docSource as any).lastImportedAt ? h(Kv, { label: '上次同步' }, nowText((item.docSource as any).lastImportedAt)) : null,
                      (item.docSource as any).reviewRequired ? h(Kv, { label: '契约状态' }, h('span', { className: 'qa-badge qa-badge-draft' }, '契约已变更，相关用例待复核')) : null,
                    )
                  : h('div', { className: 'qa-hint' }, '手工登记的接口没有来源文档信息。'),
                h('div', { className: 'qa-hint', style: { marginTop: 10 } }, '请求参数（路径 / 查询 / 请求头）'),
                requestParams.length > 0
                  ? h(
                      'ul',
                      { style: { margin: '4px 0 0 18px', padding: 0 } },
                      requestParams.slice(0, 30).map((param) =>
                        h(
                          'li',
                          { key: `${param.in}:${param.name}` },
                          h('span', { className: 'qa-mono' }, param.name),
                          `（${param.in === 'path' ? '路径' : param.in === 'query' ? '查询' : '请求头'}）`,
                          param.required ? '必填' : '可选',
                          param.type ? `，类型 ${param.type}` : '',
                        ),
                      ),
                    )
                  : h('div', { className: 'qa-hint' }, item.source === 'manual' ? '手工接口未登记参数。' : '文档未解析到路径 / 查询 / 请求头参数。'),
                h('div', { className: 'qa-hint', style: { marginTop: 10 } }, '响应字段'),
                responseFields.length > 0
                  ? h('div', { className: 'qa-hint' }, responseFields.slice(0, 40).join('、') + (responseFields.length > 40 ? ' 等' : ''))
                  : h('div', { className: 'qa-hint' }, '文档未解析到响应字段。'),
                h('div', { className: 'qa-hint', style: { marginTop: 10 } }, '响应示例'),
                responseExamples.length > 0
                  ? responseExamples.map((example, index) =>
                      h(
                        'div',
                        { key: `example-${index}`, style: { marginTop: 6 } },
                        h('div', { className: 'qa-hint' }, `示例 ${index + 1}`),
                        h('pre', { className: 'qa-code' }, example),
                      ),
                    )
                  : h('div', { className: 'qa-hint' }, '文档未提供 2xx 响应示例；可切到「调试」查看真实响应。'),
                h('div', { className: 'qa-hint', style: { marginTop: 10 } }, '错误码'),
                errorCodes.length > 0
                  ? h(
                      'ul',
                      { style: { margin: '4px 0 0 18px', padding: 0 } },
                      errorCodes.map((entry, index) =>
                        h(
                          'li',
                          { key: `${entry.code ?? entry.status ?? index}` },
                          h('span', { className: 'qa-mono' }, entry.status && entry.code && String(entry.code) !== String(entry.status) ? `${entry.status} · ${entry.code}` : String(entry.status ?? entry.code ?? '—')),
                          entry.description || entry.message || entry.reason ? `：${entry.description ?? entry.message ?? entry.reason}` : '',
                        ),
                      ),
                    )
                  : h(
                      'div',
                      { className: 'qa-hint' },
                      item.source === 'manual'
                        ? '手工登记的接口暂未提供错误码定义；可在「调试」中执行异常用例后查看真实状态码。'
                        : '接口文档未解析到错误码定义；可参考响应示例与「调试」返回的状态码。',
                    ),
                h('div', { className: 'qa-hint', style: { marginTop: 10 } }, `当前配置：断言 ${assertions.length} 条，变量提取 ${extracts.length} 条。`),
                h('div', { className: 'qa-hint' }, '断言与变量提取在上方「请求定义」中配置并保存；运行详情会展示每条断言的预期值与实际值，以及本次提取到的变量。'),
              ),
            ),
            h(
              'div',
              { style: { display: tab === 'debug' ? undefined : 'none' } },
              h(
                DrawerSection,
                { title: '调试工作台' },
              h(
                'div',
                { className: 'qa-split-workbench' },
                h(
                  'div',
                  { className: 'qa-split-pane' },
              h(
                'div',
                { className: 'qa-row', style: { alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
                h(
                  'span',
                  { className: 'qa-hint', style: { margin: 0 } },
                  `运行环境：${environmentId ? (envs.data?.items ?? []).find((env) => env.id === environmentId)?.name ?? environmentId : '未选择（使用接口相对路径）'}`,
                ),
                h('button', { className: 'qa-btn qa-btn-primary', disabled: running || Boolean(bodyError), onClick: () => { void execute() } }, running ? '执行中…' : '执行'),
              ),
              execFieldError && execFieldError.field !== 'env' ? h('div', { className: 'qa-field-err' }, execFieldError.message) : null,
              running ? h('div', { className: 'qa-hint', style: { margin: 0 } }, '正在发送请求，完成后会自动定位到结果区…') : null,
              h('div', { className: 'qa-hint' }, '运行环境在详情顶部统一选择；切换后调试与数据驱动执行都会使用该环境。'),
              h('div', { className: 'qa-hint' }, '接口 path 拼到环境 baseUrl 后，变量以 {{name}} 替换；路径参数 {name} 可用同名变量填充；执行结果写入运行记录。'),
              h(
                Field,
                { label: '请求头（JSON，覆盖接口定义）' },
                h('textarea', {
                  value: headersText,
                  rows: 3,
                  ref: headersAreaRef,
                  className: execFieldError?.field === 'headers' ? 'qa-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => { setHeadersText(event.target.value); if (execFieldError?.field === 'headers') setExecFieldError(null) },
                  placeholder: '{"token":"demo"}',
                }),
                execFieldError?.field === 'headers' ? h('div', { className: 'qa-field-err' }, execFieldError.message) : null,
                h('div', { className: 'qa-hint', style: { marginTop: 4 } }, '请求头以本面板为准：留空或 {} 表示不携带接口默认请求头。'),
              ),
              h(
                Field,
                { label: '请求体（JSON / 文本，可空）' },
                h('textarea', {
                  value: bodyText,
                  rows: 4,
                  ref: bodyAreaRef,
                  className: bodyError ? 'qa-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                    setBodyText(event.target.value)
                    setBodyError(validateBodyText(event.target.value))
                  },
                  placeholder: '{"product_id":"P-1001","quantity":1}',
                }),
                bodyError ? h('div', { className: 'qa-field-err' }, bodyError) : null,
                bodyFields.length > 0
                  ? h(
                      'div',
                      { className: 'qa-hint' },
                      `接口字段：${bodyFields
                        .slice(0, 12)
                        .map((param) => `${param.name}${param.required ? '（必填）' : ''}${param.type ? `：${param.type}` : ''}`)
                        .join('、')}${bodyFields.length > 12 ? ' 等' : ''}`,
                    )
                  : null,
                bodyWarnings.length > 0 ? h('div', { className: 'qa-field-warn' }, bodyWarnings.join('；')) : null,
              ),
              h(
                Field,
                { label: '变量（JSON，可选）' },
                h('textarea', {
                  value: variablesText,
                  rows: 2,
                  ref: variablesAreaRef,
                  className: execFieldError?.field === 'variables' ? 'qa-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => { setVariablesText(event.target.value); if (execFieldError?.field === 'variables') setExecFieldError(null) },
                  placeholder: '{"username":"demo"}',
                }),
                execFieldError?.field === 'variables' ? h('div', { className: 'qa-field-err' }, execFieldError.message) : null,
              ),
              h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                h('span', { className: 'qa-hint' }, '调试请求体默认带出接口定义；修改后可保存回接口，批量运行与节点流执行都会复用。'),
                h(
                  'div',
                  { className: 'qa-row', style: { gap: 8 } },
                  h(
                    'button',
                    { type: 'button', className: 'qa-btn qa-btn-sm', disabled: !bodyText.trim(), onClick: formatBodyText },
                    '格式化 JSON',
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'qa-btn qa-btn-sm', disabled: savingBody || Boolean(bodyError), onClick: () => { void saveInterfaceBody() } },
                    savingBody ? '保存中…' : '保存为接口请求体',
                  ),
                ),
              ),
              requestError ? h('div', { className: 'qa-error' }, requestError) : null,
              h('div', { className: 'qa-hint' }, '请求体按原始文本发送（JSON 建议格式化）；请求头 / 变量为空时沿用接口定义与环境变量。'),
              (item?.contentType ?? '').includes('multipart/form-data')
                ? h('div', { className: 'qa-hint' }, '当前接口为 multipart/form-data：请求体填 JSON 对象，文件字段值为本机绝对路径（≤5MB），例如 {"file":"/tmp/a.png","note":"hello"}。')
                : null,
              (item?.contentType ?? '').includes('x-www-form-urlencoded')
                ? h('div', { className: 'qa-hint' }, '当前接口为 x-www-form-urlencoded：请求体填 JSON 对象，执行时按表单字段发送。')
                : null,
              h('div', { className: 'qa-hint' }, '数据驱动：每行对象的键名作为 {{变量}} 值，逐行执行同一接口，每行各记一条运行记录。'),
              h(
                Field,
                { label: '数据行（JSON 数组，可导入 CSV）' },
                h(
                  'div',
                  { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                  h('span', { className: 'qa-hint' }, 'CSV 第一行是表头，每行生成一组 {{变量}}；导入后可继续手工编辑 JSON。'),
                  h(CsvImportButton, {
                    disabled: dataBusy,
                    onRows: (rows: Array<Record<string, string>>) => setDataRowsText(JSON.stringify(rows, null, 2)),
                    onError: setActionError,
                  }),
                ),
                h('textarea', {
                  value: dataRowsText,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDataRowsText(event.target.value),
                  placeholder: '[{"username":"demo","password":"demo123"},{"username":"bad","password":"x"}]',
                }),
              ),
              h(
                'div',
                { className: 'qa-row', style: { gap: 8, flexWrap: 'wrap' } },
                h(
                  'button',
                  { type: 'button', className: 'qa-btn', disabled: dataBusy || environmentId === '', onClick: () => { void executeDataDriven() } },
                  dataBusy ? '异步执行中…' : '数据驱动执行',
                ),
                dataBusy && dataRunId
                  ? h(
                      'button',
                      { type: 'button', className: 'qa-btn qa-btn-danger', onClick: () => setDataConfirmStop(true) },
                      '停止',
                    )
                  : null,
              ),
              dataConfirmStop
                ? h(
                    QaModal,
                    {
                      title: '停止数据驱动执行',
                      description: '将在当前行完成后终止后续行，已执行的结果会保留。',
                      onClose: () => setDataConfirmStop(false),
                      footer: h(
                        React.Fragment,
                        null,
                        h('button', { type: 'button', className: 'qa-btn', onClick: () => setDataConfirmStop(false) }, '继续执行'),
                        h('button', { type: 'button', className: 'qa-btn qa-btn-danger', onClick: () => { void stopDataDriven() } }, '确认停止'),
                      ),
                    },
                  )
                : null,
              dataResult
                ? h(
                    'div',
                    { className: 'qa-exec-box' },
                    h(
                      'div',
                      { className: 'qa-hint' },
                      `进度 ${dataResult.rows.length}/${dataResult.summary.total} 行 · 通过 ${dataResult.summary.passed} · 失败 ${dataResult.summary.failed}${dataResult.summary.skipped ? ` · 跳过 ${dataResult.summary.skipped}` : ''}`,
                    ),
                    h(
                      'div',
                      { className: 'qa-table-scroll' },
                      h(
                        'table',
                        { className: 'qa-table' },
                        h('thead', null, h('tr', null, h('th', null, '行'), h('th', null, '数据'), h('th', null, '状态'), h('th', null, '状态码'), h('th', null, '耗时'), h('th', null, '步骤'))),
                        h(
                          'tbody',
                          null,
                          dataResult.rows.map((row) =>
                            h(
                              'tr',
                              { key: row.runId },
                              h('td', null, String(row.index)),
                              h('td', null, row.name),
                              h('td', null, h(Badge, { status: row.status })),
                              h('td', { className: 'qa-mono' }, row.statusCode === null ? '—' : String(row.statusCode)),
                              h('td', { className: 'qa-mono' }, `${row.ms}ms`),
                              h('td', { className: 'qa-mono' }, row.runId),
                            ),
                          ),
                        ),
                      ),
                    ),
                  )
                : null,
                ),
                h(
                  'div',
                  { className: 'qa-split-pane qa-split-pane-resp' },
              running
                ? h('div', { className: 'qa-exec-box qa-exec-running', ref: resultAnchorRef }, h('span', { className: 'qa-hint', style: { margin: 0 } }, '正在执行请求…'))
                : null,
              requestError
                ? h(
                    'div',
                    { className: `qa-exec-box qa-exec-failed${execFlash ? ' qa-exec-flash' : ''}`, ref: resultAnchorRef },
                    h(
                      'div',
                      { className: 'qa-row', style: { alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
                      h('span', null, '执行失败'),
                      h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => { void copyExecError() } }, execCopied ? '已复制' : '复制错误'),
                    ),
                    h('div', { className: 'qa-error' }, requestError),
                    h('div', { className: 'qa-hint' }, '可先确认运行环境地址与请求头 / 变量是否符合接口要求，再重新执行。'),
                  )
                : null,
              !running && execResult
                ? (() => {
                    const leaves = extractJsonLeaves(execResult.response?.bodyPreview)
                    return h(
                      'div',
                      { className: `qa-exec-box${execResult.status === 'passed' ? ' qa-exec-passed' : ' qa-exec-failed'}${execFlash ? ' qa-exec-flash' : ''}`, ref: resultAnchorRef },
                      h(
                        'div',
                        { className: 'qa-row', style: { alignItems: 'center', gap: 8, justifyContent: 'space-between' } },
                        h(
                          'div',
                          { className: 'qa-row', style: { alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                          h('span', { className: 'qa-mono' }, `${execResult.request.method} ${execResult.request.url}`),
                          h('span', { className: 'qa-mono' }, `${execResult.response?.status ?? '—'} · ${execResult.response?.ms ?? 0}ms`),
                          h(Badge, { status: execResult.status }),
                        ),
                        execResult.status === 'passed'
                          ? null
                          : h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => { void copyExecError() } }, execCopied ? '已复制' : '复制错误'),
                      ),
                      execResult.error ? h('div', { className: 'qa-error' }, execResult.error) : null,
                      adoptNotice ? h('div', { className: 'qa-hint', style: { color: 'var(--dsw-alias-state-success-primary, #16a34a)' } }, adoptNotice) : null,
                      h(AssertionsTable, { items: execResult.assertions ?? [] }),
                      h(
                        'div',
                        { className: 'qa-hint' },
                        `提取变量：${Object.keys(execResult.extracted ?? {}).length > 0 ? Object.entries(execResult.extracted ?? {}).map(([key, value]) => `${key}=${value}`).join('，') : '无'}`,
                      ),
                      leaves.length > 0
                        ? h(
                            'div',
                            { className: 'qa-resp-picks' },
                            h(
                              'div',
                              { className: 'qa-resp-picks-head' },
                              h('span', null, `响应字段速采（${leaves.length}）`),
                              h('span', { className: 'qa-hint', style: { margin: 0, fontSize: 11 } }, '一键写入接口断言或变量提取'),
                            ),
                            h(
                              'div',
                              { className: 'qa-resp-picks-list' },
                              leaves.map((leaf) =>
                                h(
                                  'div',
                                  { key: leaf.path, className: 'qa-resp-pick-row' },
                                  h(
                                    'div',
                                    { className: 'qa-resp-pick-meta', title: `${leaf.path} = ${leaf.display}` },
                                    h('span', { className: 'qa-resp-pick-path' }, leaf.path),
                                    h('span', { className: 'qa-resp-pick-val' }, leaf.display),
                                  ),
                                  h(
                                    'div',
                                    { className: 'qa-resp-pick-actions' },
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'qa-btn qa-btn-sm',
                                        disabled: adoptingKey !== null,
                                        title: `添加断言 ${leaf.path} == ${leaf.display}`,
                                        onClick: () => { void adoptAssertionFromResponse(leaf.path, leaf.value) },
                                      },
                                      adoptingKey === `assert:${leaf.path}` ? '保存…' : '+ 断言',
                                    ),
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'qa-btn qa-btn-sm',
                                        disabled: adoptingKey !== null,
                                        title: `提取为变量 {{${leaf.varName}}}`,
                                        onClick: () => { void adoptExtractFromResponse(leaf.path, leaf.varName) },
                                      },
                                      adoptingKey === `extract:${leaf.path}` ? '保存…' : '+ 提取',
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          )
                        : null,
                      h('pre', { className: 'qa-code' }, execResult.response?.bodyPreview ? execResult.response.bodyPreview.slice(0, 4000) : '（空响应体）'),
                    )
                  })()
                : null,
              !running && !execResult && !requestError
                ? h('div', { className: 'qa-exec-box', ref: resultAnchorRef }, h('div', { className: 'qa-hint', style: { margin: 0 } }, '在左侧配置请求并点击「执行」，响应体、断言结果与一键字段采纳会实时显示在这里。'))
                : null,
                ),
              ),
              ),
            ),
            h(
              'div',
              { style: { display: tab === 'cases' ? undefined : 'none' } },
              h(
                DrawerSection,
                { title: `关联用例（${linkedCases.length}）` },
                h(
                  'div',
                  { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' } },
                  h('span', { className: 'qa-hint', style: { margin: 0 } }, '用例由 AI 生成或手工新建后与本接口关联，可在「测试用例」页统一维护。'),
                  h(
                    'div',
                    { className: 'qa-row', style: { gap: 8 } },
                    h(QaButton, { size: 'sm', variant: 'primary', onClick: () => setGenerateInterfaceOpen(true) }, '生成用例'),
                    h(
                      QaButton,
                      {
                        size: 'sm',
                        onClick: () => {
                          props.onClose()
                          navigateWorkbench('testsuite', 'cases')
                        },
                      },
                      '在测试用例页查看',
                    ),
                  ),
                ),
                linkedCases.length === 0
                  ? h(Empty, {
                      text: '还没有关联用例，回接口列表点「生成用例」，或在「测试用例」页手工新建后关联本接口。',
                      action: h(QaButton, { size: 'sm', variant: 'primary', onClick: () => setGenerateInterfaceOpen(true) }, '生成用例'),
                    })
                  : h(
                      'table',
                      { className: 'qa-table' },
                      h('thead', null, h('tr', null, h('th', null, '用例编号'), h('th', null, '标题'), h('th', null, '优先级'), h('th', null, '状态'), h('th', null, '操作'))),
                      h(
                        'tbody',
                        null,
                        linkedCases.map((entry) =>
                          h(
                            'tr',
                            { key: entry.id },
                            h('td', { className: 'qa-mono' }, entry.id),
                            h('td', null, entry.title),
                            h('td', { className: 'qa-mono' }, entry.priority),
                            h('td', null, h(Badge, { status: entry.status })),
                            h(
                              'td',
                              null,
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'qa-btn qa-btn-sm',
                                  onClick: () => {
                                    props.onClose()
                                    navigateWorkbench('testsuite', 'cases')
                                  },
                                },
                                '查看',
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
              ),
            ),
          )
        : h(Empty, { text: detail.loading ? '加载中…' : '加载不到接口详情。' }),
      ),
      generateInterfaceOpen && item
        ? h(GenerateCasesDrawer, {
            target: 'interface',
            targetId: item.id,
            targetName: item.name,
            onClose: () => {
              setGenerateInterfaceOpen(false)
              detail.reload()
              props.onChanged()
            },
          })
        : null,
      generateScenario
        ? h(GenerateCasesDrawer, {
            target: 'scenario',
            targetId: generateScenario.id,
            targetName: generateScenario.name,
            onClose: () => setGenerateScenario(null),
          })
        : null,
      scenarioPickerOpen
        ? h(
            QaModal,
            {
              title: '选择生成用例的节点流',
              description: `${item ? `${item.method} ${item.path}` : props.apiId} 被以下节点流引用，选择后进入生成用例流程。`,
              onClose: () => setScenarioPickerOpen(false),
              footer: h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'flex-end' } },
                h(QaButton, { onClick: () => setScenarioPickerOpen(false) }, '取消'),
              ),
            },
            relatedScenarios.length === 0
              ? h(Empty, { text: '没有引用本接口的节点流。' })
              : h(
                  'div',
                  { className: 'qa-stack', style: { gap: 8 } },
                  relatedScenarios.map((entry) =>
                    h(
                      'button',
                      {
                        key: entry.id,
                        type: 'button',
                        className: 'qa-card',
                        style: { textAlign: 'left', cursor: 'pointer', padding: '10px 12px' },
                        onClick: () => {
                          setScenarioPickerOpen(false)
                          setGenerateScenario({ id: entry.id, name: entry.name })
                        },
                      },
                      h('div', { style: { fontWeight: 600 } }, entry.name),
                      h('div', { className: 'qa-hint' }, entry.id),
                    ),
                  ),
                ),
          )
        : null,
    )
  }

  return { InterfaceDrawer }
}
