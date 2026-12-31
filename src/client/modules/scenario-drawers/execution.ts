/** 节点流执行结果视图、历史对比与执行抽屉（#466）。 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import {
  type ScenarioRecord,
  type ScenarioResultData,
  type ScenarioRunRecord,
  type ScenarioRunStep,
} from '../scenario.js'
import { formatBodyPreview, mergeExtracted, runToResultData, runsOfScenario } from '../scenario-shared.js'
import type { EnvItem } from '../api/types.js'
import { copyText as copyToClipboard } from '../../ui/clipboard.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { buildCurlCommand } from '../../../shared/curl.js'

export function createScenarioExecutionDrawers(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    navigateWorkbench,

    confirmDialog,
    nowText,
    Badge,
    Select,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Kv,
    Empty,
    Field,
    AssertionsTable,
    CsvImportButton,
    TableFrame,
  } = kit

  const STEP_KIND_LABEL: Record<string, string> = {
    request: '调用接口',
    wait: '等待',
    condition: '条件分支',
    loop: '循环控制',
    db_assert: '只读 DB 断言',
  }

  function MethodPill({ method }: { method: string }): JSX.Element {
    const upper = String(method || 'GET').toUpperCase()
    const key =
      upper === 'FIX' ||
      upper === 'WAIT' ||
      upper === 'GET' ||
      upper === 'POST' ||
      upper === 'PUT' ||
      upper === 'PATCH' ||
      upper === 'DELETE'
        ? upper.toLowerCase()
        : 'wait'
    return h('span', { className: `tp-method-pill tp-method-${key}` }, upper)
  }

  /** 执行结果：总状态 + 逐节点进度流水（点击单步展开断言、原始请求头/请求体与响应体 JSON）。 */
  function ScenarioResultView(props: { data: ScenarioResultData; envName: string }): JSX.Element {
    const data = props.data
    const [expanded, setExpanded] = useState<Record<string, boolean>>({})
    const [stepTab, setStepTab] = useState<Record<string, 'assert' | 'request' | 'response' | 'logs'>>({})
    const [copiedKey, setCopiedKey] = useState<string | null>(null)
    const extracted = mergeExtracted(data.steps)
    const isOpen = (step: ScenarioRunStep, index: number): boolean => {
      const key = `${step.nodeId}-${index}`
      const saved = expanded[key]
      return typeof saved === 'boolean' ? saved : step.status !== 'passed'
    }
    const toggleStep = (step: ScenarioRunStep, index: number): void => {
      const key = `${step.nodeId}-${index}`
      setExpanded((prev) => {
        const current = typeof prev[key] === 'boolean' ? prev[key] : step.status !== 'passed'
        return { ...prev, [key]: !current }
      })
    }
    const copyText = (key: string, text: string): void => {
      if (!text) return
      void copyToClipboard(text).then((ok) => {
        if (!ok) return
        setCopiedKey(key)
        setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500)
      })
    }
    const renderHeadersTable = (headers: Record<string, string> | undefined, emptyText: string): JSX.Element => {
      const entries = Object.entries(headers ?? {})
      if (entries.length === 0) return h('div', { className: 'tp-hint' }, emptyText)
      return h(
        TableFrame,
        {
          className: 'tp-table tp-step-kv-table',
          tableId: 'scenario-step-headers',
          narrowMode: 'table',
          columns: [
            { label: 'Header', width: '36%', align: 'left' },
            { label: '值', width: '64%', align: 'left' },
          ],
        },
        h(
          'tbody',
          null,
          entries.map(([k, v]) =>
            h('tr', { key: k }, h('td', { className: 'tp-mono' }, k), h('td', { className: 'tp-mono tp-break' }, v)),
          ),
        ),
      )
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(
        'div',
        { className: 'tp-run-summary' },
        h(Badge, { status: data.status }),
        h('span', { className: 'tp-hint' }, '总耗时 ', h('span', { className: 'tp-run-total' }, `${data.ms}ms`)),
        h('span', { className: 'tp-hint' }, '执行环境 ', h('span', { className: 'tp-mono' }, props.envName || '—')),
        h('span', { className: 'tp-hint' }, '运行编号 ', h('span', { className: 'tp-mono' }, data.runId)),
      ),
      data.error ? h('div', { className: 'tp-error' }, data.error) : null,
      data.steps.length === 0
        ? h(Empty, { text: '本次执行没有产生节点结果。' })
        : h(
            'div',
            { className: 'tp-flow' },
            data.steps.map((step, index) => {
              const key = `${step.nodeId}-${index}`
              const open = isOpen(step, index)
              const hasHttpDetail = Boolean(step.request || step.response)
              const savedTab = stepTab[key] ?? 'assert'
              const activeTab = step.kind === 'request' ? savedTab : savedTab === 'logs' ? 'logs' : 'assert'
              const reqBody = formatBodyPreview(step.request?.body)
              const curlCommand = step.request
                ? buildCurlCommand({
                    method: step.request.method,
                    url: step.request.url,
                    headers: step.request.headers,
                    body: step.request.body ?? undefined,
                  })
                : ''
              const hasLogs =
                Boolean(step.errorDetail) || (step.scriptLogs?.length ?? 0) > 0 || (step.protocolLogs?.length ?? 0) > 0
              const resBody = formatBodyPreview(step.response?.bodyPreview)
              return h(
                'div',
                { key, className: 'tp-flow-item' },
                h(
                  'div',
                  { className: 'tp-flow-rail' },
                  h(
                    'span',
                    {
                      className: `tp-flow-node${step.status === 'passed' ? ' tp-flow-node-pass' : ' tp-flow-node-fail'}`,
                    },
                    step.nodeId,
                  ),
                  index === data.steps.length - 1 ? null : h('span', { className: 'tp-flow-connector' }),
                ),
                h(
                  'div',
                  { className: 'tp-flow-body' },
                  h(
                    'div',
                    {
                      className: 'tp-flow-line tp-flow-line-clickable',
                      role: 'button',
                      tabIndex: 0,
                      onClick: () => toggleStep(step, index),
                      onKeyDown: (e: React.KeyboardEvent) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          toggleStep(step, index)
                        }
                      },
                    },
                    h('span', { className: 'tp-mono tp-hint' }, `#${index + 1}`),
                    step.request?.method ? h(MethodPill, { method: step.request.method }) : null,
                    h('span', { className: 'tp-flow-title' }, step.name || step.nodeId),
                    h('span', { className: 'tp-hint' }, STEP_KIND_LABEL[step.kind] ?? step.kind),
                    h(Badge, { status: step.status }),
                    h(
                      'span',
                      { className: 'tp-flow-meta' },
                      '状态码 ',
                      h('span', { className: 'tp-mono' }, step.statusCode == null ? '—' : String(step.statusCode)),
                    ),
                    h(
                      'span',
                      { className: 'tp-flow-meta' },
                      '耗时 ',
                      h('span', { className: 'tp-mono' }, `${Math.round(step.ms)}ms`),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-flow-toggle',
                        onClick: (e: React.MouseEvent) => {
                          e.stopPropagation()
                          toggleStep(step, index)
                        },
                      },
                      open ? '收起' : '查看明细',
                    ),
                  ),
                  open
                    ? h(
                        'div',
                        { className: 'tp-flow-detail' },
                        h(
                          'div',
                          { className: 'tp-step-detail-tabs' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: `tp-step-detail-tab${activeTab === 'assert' ? ' tp-step-detail-tab-active' : ''}`,
                              onClick: () => setStepTab((prev) => ({ ...prev, [key]: 'assert' })),
                            },
                            `断言与变量${step.assertions.length > 0 ? ` (${step.assertions.length})` : ''}`,
                          ),
                          step.kind === 'request'
                            ? h(
                                'button',
                                {
                                  type: 'button',
                                  className: `tp-step-detail-tab${activeTab === 'request' ? ' tp-step-detail-tab-active' : ''}`,
                                  onClick: () => setStepTab((prev) => ({ ...prev, [key]: 'request' })),
                                },
                                '请求详情',
                              )
                            : null,
                          step.kind === 'request'
                            ? h(
                                'button',
                                {
                                  type: 'button',
                                  className: `tp-step-detail-tab${activeTab === 'response' ? ' tp-step-detail-tab-active' : ''}`,
                                  onClick: () => setStepTab((prev) => ({ ...prev, [key]: 'response' })),
                                },
                                '响应详情',
                              )
                            : null,
                          h(
                            'button',
                            {
                              type: 'button',
                              className: `tp-step-detail-tab${activeTab === 'logs' ? ' tp-step-detail-tab-active' : ''}`,
                              onClick: () => setStepTab((prev) => ({ ...prev, [key]: 'logs' })),
                            },
                            '执行日志',
                          ),
                        ),
                        activeTab === 'assert'
                          ? h(
                              React.Fragment,
                              null,
                              step.error ? h('div', { className: 'tp-error' }, step.error) : null,
                              step.assertions.length > 0
                                ? h(
                                    React.Fragment,
                                    null,
                                    h('div', { className: 'tp-hint' }, `断言（${step.assertions.length}）`),
                                    h(AssertionsTable, { items: step.assertions }),
                                  )
                                : h('div', { className: 'tp-hint' }, '本次节点没有断言。'),
                              Object.keys(step.extracted ?? {}).length > 0
                                ? h(
                                    React.Fragment,
                                    null,
                                    h('div', { className: 'tp-hint' }, '提取变量'),
                                    h(
                                      'dl',
                                      { className: 'tp-kv' },
                                      Object.entries(step.extracted ?? {}).map(([k, v]) =>
                                        h(Kv, { key: k, label: k }, h('span', { className: 'tp-mono' }, String(v))),
                                      ),
                                    ),
                                  )
                                : null,
                              step.protocolLogs && step.protocolLogs.length > 0
                                ? h(
                                    React.Fragment,
                                    null,
                                    h('div', { className: 'tp-step-subhead' }, '协议交互日志'),
                                    h('pre', { className: 'tp-code tp-step-pre' }, step.protocolLogs.join('\n')),
                                  )
                                : null,
                            )
                          : activeTab === 'request'
                            ? !hasHttpDetail || !step.request
                              ? h(
                                  'div',
                                  { className: 'tp-hint' },
                                  '该历史执行记录未采集原始请求明细，重新执行节点流后即可查看。',
                                )
                              : h(
                                  'div',
                                  { className: 'tp-step-http-panel' },
                                  h(
                                    'div',
                                    { className: 'tp-step-url-bar' },
                                    h(MethodPill, { method: step.request.method }),
                                    h('span', { className: 'tp-mono tp-break' }, step.request.url),
                                    curlCommand
                                      ? h(
                                          'button',
                                          {
                                            type: 'button',
                                            className: 'tp-btn tp-btn-sm',
                                            onClick: () => copyText(`curl-${key}`, curlCommand),
                                          },
                                          copiedKey === `curl-${key}` ? '已复制 cURL' : '复制 cURL',
                                        )
                                      : null,
                                  ),
                                  h('div', { className: 'tp-step-subhead' }, '请求头（Headers）'),
                                  renderHeadersTable(step.request.headers, '无自定义请求头。'),
                                  h(
                                    'div',
                                    { className: 'tp-step-subhead-row' },
                                    h(
                                      'span',
                                      { className: 'tp-step-subhead' },
                                      `请求体${reqBody.isJson ? '（JSON）' : ''}`,
                                    ),
                                    reqBody.text
                                      ? h(
                                          'button',
                                          {
                                            type: 'button',
                                            className: 'tp-btn tp-btn-sm',
                                            onClick: () => copyText(`req-${key}`, reqBody.text),
                                          },
                                          copiedKey === `req-${key}` ? '已复制' : '复制',
                                        )
                                      : null,
                                  ),
                                  reqBody.text
                                    ? h('pre', { className: 'tp-code tp-step-pre' }, reqBody.text)
                                    : h('div', { className: 'tp-hint' }, '（无请求体）'),
                                )
                            : activeTab === 'response' && (!hasHttpDetail || !step.response)
                              ? h(
                                  'div',
                                  { className: 'tp-hint' },
                                  '该历史执行记录未采集原始响应明细，重新执行节点流后即可查看。',
                                )
                              : activeTab === 'logs'
                                ? h(
                                    'div',
                                    { className: 'tp-step-http-panel' },
                                    step.errorDetail
                                      ? h(
                                          React.Fragment,
                                          null,
                                          h('div', { className: 'tp-step-subhead' }, '原始错误'),
                                          h('pre', { className: 'tp-code tp-step-pre' }, step.errorDetail),
                                        )
                                      : null,
                                    step.scriptLogs && step.scriptLogs.length > 0
                                      ? h(
                                          React.Fragment,
                                          null,
                                          h('div', { className: 'tp-step-subhead' }, '前置/后置脚本日志'),
                                          h('pre', { className: 'tp-code tp-step-pre' }, step.scriptLogs.join('\n')),
                                        )
                                      : null,
                                    step.protocolLogs && step.protocolLogs.length > 0
                                      ? h(
                                          React.Fragment,
                                          null,
                                          h('div', { className: 'tp-step-subhead' }, '协议交互日志'),
                                          h('pre', { className: 'tp-code tp-step-pre' }, step.protocolLogs.join('\n')),
                                        )
                                      : null,
                                    hasLogs ? null : h('div', { className: 'tp-hint' }, '本次节点没有执行日志。'),
                                  )
                                : h(
                                    'div',
                                    { className: 'tp-step-http-panel' },
                                    h(
                                      'div',
                                      { className: 'tp-step-url-bar' },
                                      h('span', { className: 'tp-hint' }, 'HTTP 状态码'),
                                      h(
                                        'span',
                                        { className: 'tp-mono' },
                                        step.response?.status == null ? '—' : String(step.response.status),
                                      ),
                                      h('span', { className: 'tp-hint' }, '耗时'),
                                      h('span', { className: 'tp-mono' }, `${Math.round(step.ms)}ms`),
                                    ),
                                    step.protocolLogs && step.protocolLogs.length > 0
                                      ? h(
                                          React.Fragment,
                                          null,
                                          h('div', { className: 'tp-step-subhead' }, '协议交互日志'),
                                          h('pre', { className: 'tp-code tp-step-pre' }, step.protocolLogs.join('\n')),
                                        )
                                      : null,
                                    h('div', { className: 'tp-step-subhead' }, '响应头（Headers）'),
                                    renderHeadersTable(step.response?.headers, '无响应头记录。'),
                                    h(
                                      'div',
                                      { className: 'tp-step-subhead-row' },
                                      h(
                                        'span',
                                        { className: 'tp-step-subhead' },
                                        `响应体${resBody.isJson ? '（JSON）' : ''}`,
                                      ),
                                      resBody.text
                                        ? h(
                                            'button',
                                            {
                                              type: 'button',
                                              className: 'tp-btn tp-btn-sm',
                                              onClick: () => copyText(`res-${key}`, resBody.text),
                                            },
                                            copiedKey === `res-${key}`
                                              ? '已复制'
                                              : resBody.isJson
                                                ? '复制 JSON'
                                                : '复制',
                                          )
                                        : null,
                                    ),
                                    resBody.text
                                      ? h('pre', { className: 'tp-code tp-step-pre' }, resBody.text)
                                      : h('div', { className: 'tp-hint' }, '（空响应体）'),
                                  ),
                      )
                    : null,
                ),
              )
            }),
          ),
      extracted.length > 0
        ? h(
            'div',
            null,
            h('div', { className: 'tp-hint' }, '提取变量'),
            h(
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'scenario-extracted-vars',
                narrowMode: 'table',
                columns: [
                  { label: '变量', width: '36%', align: 'left' },
                  { label: '值', width: '64%', align: 'left' },
                ],
              },
              h(
                'tbody',
                null,
                extracted.map(([key, value]) =>
                  h(
                    'tr',
                    { key },
                    h('td', { className: 'tp-mono' }, key),
                    h('td', { className: 'tp-mono tp-break' }, value),
                  ),
                ),
              ),
            ),
          )
        : null,
    )
  }

  /** 历史执行：最近 5 条记录，点击展开对应执行结果。 */
  function ScenarioHistory(props: {
    scenarioId: string
    runs: ScenarioRunRecord[]
    envName: (environmentId: string | null) => string
  }): JSX.Element {
    const [openId, setOpenId] = useState<string | null>(null)
    const items = runsOfScenario(props.runs, props.scenarioId).slice(0, 5)
    const openRun = items.find((run) => run.id === openId) ?? null
    return h(
      'div',
      { className: 'tp-stack' },
      items.length === 0
        ? h('div', { className: 'tp-hint' }, '还没有执行记录。')
        : h(
            TableFrame,
            {
              className: 'tp-table',
              tableId: 'scenario-history-runs',
              columns: [
                { label: '节点流', width: '20%', align: 'left', compact: true, narrow: 'secondary' },
                { label: '运行', width: '20%', align: 'left', compact: true, narrow: 'primary' },
                { label: '状态', width: '16%', align: 'center', compact: true, narrow: 'badge' },
                { label: '时间', width: '26%', align: 'right', optional: true, compact: true, narrow: 'hidden' },
                { label: '操作', width: '18%', align: 'center' },
              ],
            },
            h(
              'tbody',
              null,
              items.map((run) =>
                h(
                  'tr',
                  { key: run.id },
                  h('td', { className: 'tp-mono' }, props.scenarioId),
                  h('td', { className: 'tp-mono' }, run.id),
                  h('td', null, h(Badge, { status: run.status })),
                  h('td', { className: 'tp-hint' }, nowText(run.startedAt)),
                  h(
                    'td',
                    null,
                    h(
                      'button',
                      { className: 'tp-btn', onClick: () => setOpenId(openId === run.id ? null : run.id) },
                      openId === run.id ? '收起' : '查看',
                    ),
                  ),
                ),
              ),
            ),
          ),
      openRun
        ? h(ScenarioResultView, {
            data: runToResultData(openRun),
            envName: props.envName(openRun.environmentId ?? null),
          })
        : null,
    )
  }

  /** 列表「执行」：选环境执行节点流，展示逐节点执行进度。 */
  function ScenarioExecuteDrawer(props: {
    scenario: ScenarioRecord
    onClose: () => void
    onChanged: () => void
    /** 后台执行 202 返回后把新 run 交给页面运行列表并关闭抽屉。 */
    onAsyncStarted: (run: ScenarioRunRecord) => void
  }): JSX.Element {
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments'), [])
    const [environmentId, setEnvironmentId] = useState('')
    const [background, setBackground] = useState(false)
    const [stopAfterStep, setStopAfterStep] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [outcome, setOutcome] = useState<ScenarioRunRecord | null>(null)
    const [dataRowsText, setDataRowsText] = useState('')
    const [rowOutcome, setRowOutcome] = useState<{
      summary: { total: number; passed: number; failed: number }
      rows: Array<Record<string, any>>
    } | null>(null)
    const [batchOutcome, setBatchOutcome] = useState<{
      id: string
      status: string
      counts: { total: number; passed: number; failed: number }
      childRunIds: string[]
    } | null>(null)

    useEffect(() => {
      if (!batchOutcome || (batchOutcome.status !== 'running' && batchOutcome.status !== 'queued')) return undefined
      let stopped = false
      const timer = window.setInterval(() => {
        void call('/tp/api/batch-runs')
          .then((res: { items?: Array<typeof batchOutcome> }) => {
            if (stopped) return
            const hit = (res?.items ?? []).find((b) => b && b.id === batchOutcome.id)
            if (hit) {
              setBatchOutcome(hit)
              if (hit.status !== 'running' && hit.status !== 'queued') {
                props.onChanged()
              }
            }
          })
          .catch(() => undefined)
      }, 1200)
      return () => {
        stopped = true
        window.clearInterval(timer)
      }
    }, [batchOutcome?.id, batchOutcome?.status])
    const parseDataRows = (): Array<{ name?: string; variables: Record<string, string> }> | null => {
      if (!dataRowsText.trim()) return null
      let parsed: unknown
      try {
        parsed = JSON.parse(dataRowsText)
      } catch {
        throw new Error('数据行不是合法 JSON')
      }
      if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('数据行必须是至少一行的 JSON 数组')
      return parsed.map((row, index) => {
        const record = row as Record<string, unknown>
        if (!record || typeof record.variables !== 'object' || record.variables === null) {
          throw new Error(`第 ${index + 1} 行缺少 variables 对象`)
        }
        return {
          name: typeof record.name === 'string' ? record.name : undefined,
          variables: record.variables as Record<string, string>,
        }
      })
    }
    const envList = envs.data?.items ?? []
    const envName = (id: string | null): string => {
      if (!id) return '—'
      const env = envList.find((item) => item.id === id)
      return env ? env.name : id
    }
    const execute = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const dataRows = parseDataRows()
        let trialCred: { trialRun?: boolean; credentialId?: string } = {}
        if (props.scenario.status === 'draft') {
          const ok = await confirmDialog(
            `节点流 ${props.scenario.id} 当前为草稿，试跑将签发一次性 L2 凭证（不计入覆盖率与用例聚合统计），是否继续？`,
            { title: '草稿试跑（L2 确认）', confirmLabel: '确认试跑' },
          )
          if (!ok) return
          const cred = (await call('/tp/api/credentials/issue', {
            method: 'POST',
            body: JSON.stringify({ kind: 'l2_onetime', action: 'draft_trial_run', targetId: props.scenario.id }),
          })) as { credential?: { id: string } }
          trialCred = { trialRun: true, credentialId: cred.credential?.id }
        }
        const stopIdx = stopAfterStep === '' ? undefined : Number(stopAfterStep)
        const data = await call(`/tp/api/scenarios/${props.scenario.id}/execute${background ? '?async=1' : ''}`, {
          method: 'POST',
          body: JSON.stringify({
            environmentId,
            ...trialCred,
            ...(dataRows ? { dataRows } : {}),
            ...(typeof stopIdx === 'number' && Number.isInteger(stopIdx) && stopIdx >= 0
              ? { stopAfterStep: stopIdx }
              : {}),
          }),
        })
        if (data.batchRun && data.batchRun.id) {
          setBatchOutcome(data.batchRun)
          setOutcome(null)
          setRowOutcome(null)
          props.onChanged()
          return
        }
        if (data.summary && Array.isArray(data.rows)) {
          setRowOutcome(
            data as { summary: { total: number; passed: number; failed: number }; rows: Array<Record<string, any>> },
          )
          setOutcome(null)
          setBatchOutcome(null)
          props.onChanged()
          return
        }
        if (background) {
          // 202 立即返回 queued 运行：插入页面后台执行列表，轮询交给页面统一处理。
          props.onAsyncStarted(data.run as ScenarioRunRecord)
          props.onClose()
          return
        }
        setOutcome(data.run as ScenarioRunRecord)
        props.onChanged()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    return h(
      Drawer,
      {
        title: `${props.scenario.id} 执行`,
        subtitle: props.scenario.name,
        flow: true,
        headerExtra: h(Badge, { status: props.scenario.status }),
        onClose: props.onClose,
        footer: h(
          'div',
          { className: 'tp-drawer-foot-split' },
          h('span', { className: 'tp-hint' }, `共 ${props.scenario.steps.length} 个步骤`),
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '关闭'),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary',
                disabled: busy || !environmentId,
                onClick: () => {
                  void execute()
                },
              },
              busy
                ? background
                  ? '启动中…'
                  : '执行中…'
                : props.scenario.status === 'draft'
                  ? '试跑（L2 确认）'
                  : background
                    ? '后台执行'
                    : outcome
                      ? '再次执行'
                      : '执行',
            ),
          ),
        ),
      },
      h(ErrorBanner, { error: envs.error ?? error }),
      h(
        DrawerSection,
        { title: '执行' },
        envList.length === 0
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
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value),
                'aria-label': '执行环境',
              },
              h('option', { value: '' }, '选择执行环境…'),
              envList.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} ${env.name}`)),
            ),
          ),
          h(
            Field,
            { label: '执行范围（可选断点）' },
            h(
              Select,
              {
                value: stopAfterStep,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStopAfterStep(event.target.value),
                'aria-label': '执行范围',
              },
              h('option', { value: '' }, `全部步骤（共 ${props.scenario.steps.length} 步）`),
              props.scenario.steps.map((step, idx) =>
                h('option', { key: step.nodeId || idx, value: String(idx) }, `执行至第 ${idx + 1} 步：${step.name}`),
              ),
            ),
          ),
        ),
        h(
          'label',
          { className: 'tp-check' },
          h('input', {
            type: 'checkbox',
            checked: background,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setBackground(event.target.checked),
          }),
          '后台执行（可离开此页，数据行模式将自动创建父子批次）',
        ),
        h(
          Field,
          { label: '数据行（JSON 数组，可选；可导入 CSV）' },
          h(
            'div',
            { className: 'tp-row tp-flex-between' },
            h(
              'span',
              { className: 'tp-hint' },
              'CSV 第一行是表头，每行转成一组 variables；name 取同名列，没有则按行号命名。',
            ),
            h(CsvImportButton, {
              onRows: (rows: Array<Record<string, string>>) => {
                setDataRowsText(
                  JSON.stringify(
                    rows.map((row: Record<string, string>, index: number) => ({
                      name: row.name ?? row.username ?? '第 ' + String(index + 1) + ' 行',
                      variables: row,
                    })),
                    null,
                    2,
                  ),
                )
              },
              onError: setError,
            }),
          ),
          h('textarea', {
            rows: 4,
            value: dataRowsText,
            placeholder: '例如：[{"name":"普通用户","variables":{"username":"demo","password":"demo123"}}]',
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
              setDataRowsText(event.target.value)
            },
          }),
        ),
        h(
          'div',
          { className: 'tp-hint' },
          '填写数据行后逐行执行节点流（同一环境，变量在每行内覆盖）；勾选「后台执行」将创建 BatchRun 父批次并在下方实时轮询进度。',
        ),
        h(
          'div',
          { className: 'tp-hint' },
          `${props.scenario.steps.length} 个步骤按顺序执行，遇到失败停止；变量以 {{name}} 替换。`,
        ),
        background
          ? h(
              'div',
              { className: 'tp-hint' },
              '勾选后立即返回页面，运行在后台排队/执行；可在节点流页「后台执行」中查看状态或取消。',
            )
          : h('div', { className: 'tp-hint' }, '不勾选为同步执行：需要停留在此抽屉等待结果。'),
      ),
      outcome
        ? h(
            DrawerSection,
            { title: '执行结果' },
            h(ScenarioResultView, { data: runToResultData(outcome), envName: envName(outcome.environmentId) }),
          )
        : null,
      batchOutcome
        ? (() => {
            const done = (batchOutcome.counts?.passed ?? 0) + (batchOutcome.counts?.failed ?? 0)
            const total = Math.max(1, batchOutcome.counts?.total ?? 0)
            const pct = Math.min(100, Math.round((done / total) * 100))
            return h(
              DrawerSection,
              { title: `后台数据驱动批次 · ${batchOutcome.id}` },
              h(
                'div',
                { className: 'tp-stack tp-gap-2' },
                h(
                  'div',
                  { className: 'tp-row tp-flex-between tp-gap-2 tp-flex-wrap' },
                  h(
                    'div',
                    { className: 'tp-row tp-gap-2 tp-items-center' },
                    h(Badge, { status: batchOutcome.status }),
                    h(
                      'span',
                      { className: 'tp-mono' },
                      `已完成 ${done}/${batchOutcome.counts?.total ?? 0}（通过 ${batchOutcome.counts?.passed ?? 0} / 失败 ${batchOutcome.counts?.failed ?? 0}）`,
                    ),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      onClick: () => {
                        props.onClose()
                        navigateWorkbench('api', 'reports')
                      },
                    },
                    '前往测试报告查看汇总 →',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-progress' },
                  h('div', { className: 'tp-progress-fill', style: { width: `${pct}%` } }),
                ),
                batchOutcome.childRunIds && batchOutcome.childRunIds.length > 0
                  ? h(
                      'div',
                      { className: 'tp-hint tp-mono' },
                      `子运行（${batchOutcome.childRunIds.length}）：${batchOutcome.childRunIds.slice(0, 10).join('、')}${batchOutcome.childRunIds.length > 10 ? '…' : ''}`,
                    )
                  : h('div', { className: 'tp-hint' }, '正在后台排队/执行数据行，进度每秒自动刷新…'),
              ),
            )
          })()
        : null,
      rowOutcome
        ? h(
            DrawerSection,
            { title: `数据行执行结果（${rowOutcome.summary.passed}/${rowOutcome.summary.total} 通过）` },
            h(
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'scenario-data-row-outcome',
                columns: [
                  { label: '序号', width: '10%', align: 'right', compact: true, narrow: 'secondary' },
                  { label: '数据名', width: '32%', align: 'left', narrow: 'primary' },
                  { label: '运行', width: '24%', align: 'left', compact: true, narrow: 'secondary' },
                  { label: '状态', width: '18%', align: 'center', compact: true, narrow: 'badge' },
                  { label: '耗时', width: '16%', align: 'right', compact: true, narrow: 'hidden' },
                ],
              },
              h(
                'tbody',
                null,
                rowOutcome.rows.map((row) =>
                  h(
                    'tr',
                    { key: String(row.runId) },
                    h('td', null, String(row.index)),
                    h('td', null, String(row.name ?? '—')),
                    h('td', { className: 'tp-mono' }, String(row.runId)),
                    h('td', null, h(Badge, { status: String(row.status) })),
                    h('td', null, `${Number(row.ms ?? 0)}ms`),
                  ),
                ),
              ),
            ),
          )
        : null,
    )
  }

  /** 列表「查看结果」：最近一次执行结果 + 历史执行。 */
  function ScenarioResultDrawer(props: {
    scenario: ScenarioRecord
    runs: ScenarioRunRecord[]
    loading: boolean
    error: string | null
    envName: (environmentId: string | null) => string
    onClose: () => void
  }): JSX.Element {
    const latest = runsOfScenario(props.runs, props.scenario.id)[0]
    return h(
      Drawer,
      {
        title: `${props.scenario.id} 执行结果`,
        subtitle: props.scenario.name,
        flow: true,
        backdropDismiss: true,
        headerExtra: latest ? h(Badge, { status: latest.status }) : null,
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: props.error }),
      !latest
        ? h(Empty, { text: props.loading ? '加载中…' : '还没有执行记录，先执行一次。' })
        : h(
            React.Fragment,
            null,
            h(
              DrawerSection,
              { title: '执行结果' },
              h(ScenarioResultView, {
                data: runToResultData(latest),
                envName: props.envName(latest.environmentId ?? null),
              }),
            ),
            h(
              DrawerSection,
              { title: '历史执行' },
              h(ScenarioHistory, { scenarioId: props.scenario.id, runs: props.runs, envName: props.envName }),
            ),
          ),
    )
  }

  /** 节点流编排抽屉：基本信息 + 步骤编排 + 执行 + 执行结果 + 历史执行。 */

  return {
    MethodPill,
    ScenarioResultView,
    ScenarioHistory,
    ScenarioExecuteDrawer,
    ScenarioResultDrawer,
  }
}
