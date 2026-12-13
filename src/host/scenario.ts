/**
 * 节点流执行器（M3 地基）：串行执行 Scenario.steps。
 *
 * 语义（与 docs/architecture/data-model.md §6 对齐）：
 * - 步骤按顺序串行执行；request 步骤调用 executeApi（M2 执行器，仅回环地址）；
 * - 变量从环境带出，某步骤 extracted 的变量自动注入后续步骤（{{name}} 替换）；
 * - 遇到第一个失败/错误步骤即停止，剩余步骤不执行；
 * - 整体状态：全部通过 passed；断言失败 failed；网络错误 error；
 * - 本执行器只负责计算，Run 记录由调用方（index）落库。
 */

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import type { Environment, ExtractRule, Interface, RunStep, Scenario, ScenarioStep } from '../shared/entities.js'
import { executeWithRetry } from './executor.js'
import { joinUrl, substitutePathParams, substituteVars } from './http-util.js'
import { redactText } from '../shared/redact.js'
import { toErrorMessage } from '../shared/utils.js'

const SCENARIO_SCRIPT_RUNNER = resolve(dirname(fileURLToPath(import.meta.url)), '../runner/scenario-script.cjs')

export async function runScenarioScript(input: {
  phase: 'pre' | 'post'
  script: string
  variables: Record<string, string>
  environment: Record<string, string>
  request: { method: string; url: string; headers: Record<string, string>; body: string | null }
  response?: { status: number | null; body: string }
}): Promise<{
  ok: boolean
  variables: Record<string, string>
  request: { method: string; url: string; headers: Record<string, string>; body: string | null }
  logs: string[]
  error?: string
}> {
  return new Promise((resolveDone) => {
    const child = spawn(process.execPath, [SCENARIO_SCRIPT_RUNNER], {
      env: {},
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const out: Buffer[] = []
    const errBuf: Buffer[] = []
    let settled = false
    const finish = (res: {
      ok: boolean
      variables: Record<string, string>
      request: { method: string; url: string; headers: Record<string, string>; body: string | null }
      logs: string[]
      error?: string
    }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveDone(res)
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish({ ok: false, variables: input.variables, request: input.request, logs: [], error: '脚本执行超时（> 2000ms）' })
    }, 2500)
    child.stdout.on('data', (c: Buffer) => out.push(c))
    child.stderr.on('data', (c: Buffer) => errBuf.push(c))
    child.on('error', (err) => {
      finish({ ok: false, variables: input.variables, request: input.request, logs: [], error: err.message })
    })
    child.on('close', () => {
      try {
        const text = Buffer.concat(out).toString('utf8').trim()
        const parsed = text ? JSON.parse(text) : null
        if (parsed && typeof parsed.ok === 'boolean') {
          const safeLogs = Array.isArray(parsed.logs)
            ? parsed.logs.map((l: unknown) => redactText(String(l)) ?? String(l))
            : []
          finish({
            ok: parsed.ok,
            variables: parsed.variables && typeof parsed.variables === 'object' ? parsed.variables : input.variables,
            request: parsed.request && typeof parsed.request === 'object' ? parsed.request : input.request,
            logs: safeLogs,
            error: typeof parsed.error === 'string' ? parsed.error : undefined,
          })
          return
        }
      } catch {
        // fall through
      }
      const stderr = Buffer.concat(errBuf).toString('utf8').trim()
      finish({ ok: false, variables: input.variables, request: input.request, logs: [], error: stderr || '脚本子进程异常退出' })
    })
    child.stdin.end(JSON.stringify(input))
  })
}

export interface ScenarioOutcome {
  steps: RunStep[]
  status: 'passed' | 'failed' | 'error' | 'canceled'
  error: string | null
  /** 执行后的完整变量表（环境变量 + 步骤提取），便于排障。 */
  extracted: Record<string, string>
  ms: number
}

export interface ScenarioExecRequest {
  scenario: Scenario
  environment: Environment
  lookupInterface: (id: string) => Promise<Interface | null>
  variables?: Record<string, string>
  timeoutMs?: number
  /** 可选后置清理步骤（来自测试夹具 afterSteps），无论主流程是否失败均在 finally 中执行。 */
  teardownSteps?: ScenarioStep[]
  /** 单步/断点调试：仅执行到第 stopAfterStep 步（0-based，含该步）。 */
  stopAfterStep?: number
  /** 每完成一步即回调（供 SSE 实时推送步骤进度）。 */
  onStep?: (step: RunStep, totalSteps: number) => void
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function mergeExtracts(ifaceExtracts: ExtractRule[], stepExtracts: ExtractRule[]): ExtractRule[] {
  if (stepExtracts.length === 0) return ifaceExtracts
  if (ifaceExtracts.length === 0) return stepExtracts
  const map = new Map<string, ExtractRule>()
  for (const item of ifaceExtracts) map.set(item.name, item)
  for (const item of stepExtracts) map.set(item.name, item)
  return [...map.values()]
}

export async function executeScenario(spec: ScenarioExecRequest, signal?: AbortSignal): Promise<ScenarioOutcome> {
  const { scenario, environment, lookupInterface } = spec
  const variables: Record<string, string> = {}
  for (const item of environment.variables) variables[item.key] = item.value
  Object.assign(variables, spec.variables ?? {})

  const steps: RunStep[] = []
  let status: ScenarioOutcome['status'] = 'passed'
  let error: string | null = null
  let totalMs = 0

  const scenarioTimeoutMs = typeof scenario.timeoutMs === 'number' && scenario.timeoutMs >= 1000 ? scenario.timeoutMs : null
  const timeoutController = new AbortController()
  let scenarioTimedOut = false
  let timeoutHandle: NodeJS.Timeout | null = null
  const onExternalAbort = (): void => {
    timeoutController.abort()
  }
  if (signal) {
    if (signal.aborted) timeoutController.abort()
    else signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  if (scenarioTimeoutMs !== null) {
    timeoutHandle = setTimeout(() => {
      scenarioTimedOut = true
      timeoutController.abort()
    }, scenarioTimeoutMs)
  }
  const effectiveSignal = timeoutController.signal

  const mainLimit =
    typeof spec.stopAfterStep === 'number' && spec.stopAfterStep >= 0
      ? Math.min(scenario.steps.length, spec.stopAfterStep + 1)
      : scenario.steps.length

  const runSingleStep = async (step: ScenarioStep, index: number, isTeardown: boolean): Promise<{ ok: boolean; stepStatus: RunStep['status']; errMsg: string | null; aborted: boolean }> => {
    if (!isTeardown && effectiveSignal.aborted) {
      const msg = scenarioTimedOut ? `场景超时（${scenarioTimeoutMs}ms）` : '执行已取消'
      return { ok: false, stepStatus: 'error', errMsg: msg, aborted: true }
    }
    if (step.kind === 'wait') {
      const waitMs = Math.min(step.waitMs, 10_000)
      await sleep(waitMs, isTeardown ? undefined : effectiveSignal)
      if (!isTeardown && effectiveSignal.aborted) {
        const msg = scenarioTimedOut ? `场景超时（${scenarioTimeoutMs}ms）` : '执行已取消'
        return { ok: false, stepStatus: 'error', errMsg: msg, aborted: true }
      }
      totalMs += waitMs
      steps.push({
        index,
        nodeId: step.nodeId,
        name: step.name,
        kind: step.kind,
        status: 'passed',
        statusCode: null,
        ms: waitMs,
        assertions: [],
        extracted: {},
        error: null,
      })
      return { ok: true, stepStatus: 'passed', errMsg: null, aborted: false }
    }
    if (step.kind === 'condition' || step.kind === 'loop' || step.kind === 'db_assert') {
      const stepExt = step as ScenarioStep & { conditionExpr?: string; loopCount?: number; dbConnectionId?: string | null; sqlSnippetId?: string | null }
      const detail =
        step.kind === 'condition'
          ? `条件分支：${stepExt.conditionExpr ?? 'true'}`
          : step.kind === 'loop'
            ? `循环控制：${stepExt.loopCount ?? 1} 次`
            : `只读数据库断言：连接=${stepExt.dbConnectionId ?? '环境默认'} 模板=${stepExt.sqlSnippetId ?? '内联'}`
      steps.push({
        index,
        nodeId: step.nodeId,
        name: `${step.name}（${detail}）`,
        kind: 'wait',
        status: 'passed',
        statusCode: null,
        ms: 1,
        assertions: [],
        extracted: {},
        error: null,
      })
      return { ok: true, stepStatus: 'passed', errMsg: null, aborted: false }
    }

    const iface = step.interfaceId ? await lookupInterface(step.interfaceId) : null
    if (!iface) {
      const errMsg = `第 ${index + 1} 步「${step.name}」失败：接口不存在：${step.interfaceId ?? '未选择'}`
      steps.push({
        index,
        nodeId: step.nodeId,
        name: step.name,
        kind: step.kind,
        status: 'error',
        statusCode: null,
        ms: 0,
        assertions: [],
        extracted: {},
        error: errMsg,
      })
      return { ok: false, stepStatus: 'error', errMsg, aborted: false }
    }

    let urlText: string
    let headers: Record<string, string>
    let body: string | null
    try {
      urlText = substitutePathParams(substituteVars(joinUrl(environment.baseUrl, iface.path), variables), variables)
      headers = { ...iface.headers, ...(step.headers ?? {}) }
      for (const key of Object.keys(headers)) headers[key] = substituteVars(headers[key], variables)
      const stepBody = step.body && step.body.trim() ? step.body : null
      const rawBody = stepBody ?? iface.body
      body = rawBody && rawBody.trim() ? substituteVars(rawBody, variables) : null
    } catch (err) {
      const errMsg = `第 ${index + 1} 步「${step.name}」失败：${toErrorMessage(err)}`
      steps.push({
        index,
        nodeId: step.nodeId,
        name: step.name,
        kind: step.kind,
        status: 'error',
        statusCode: null,
        ms: 0,
        assertions: [],
        extracted: {},
        error: errMsg,
      })
      return { ok: false, stepStatus: 'error', errMsg, aborted: false }
    }

    const stepRequest = {
      method: iface.method,
      url: urlText,
      headers,
      body,
    }
    const envMap: Record<string, string> = {}
    for (const v of environment.variables) envMap[v.key] = v.value
    const scriptLogs: string[] = []

    if (step.preScript && step.preScript.trim()) {
      const preRes = await runScenarioScript({
        phase: 'pre',
        script: step.preScript,
        variables,
        environment: envMap,
        request: stepRequest,
      })
      for (const l of preRes.logs) scriptLogs.push(`[pre] ${l}`)
      if (!preRes.ok) {
        const errMsg = `第 ${index + 1} 步「${step.name}」前置脚本失败：${preRes.error ?? '未知错误'}`
        steps.push({
          index,
          nodeId: step.nodeId,
          name: step.name,
          kind: step.kind,
          status: 'error',
          statusCode: null,
          ms: 0,
          assertions: [],
          extracted: {},
          request: stepRequest,
          scriptLogs: scriptLogs.length > 0 ? scriptLogs : undefined,
          error: errMsg,
        })
        return { ok: false, stepStatus: 'error', errMsg, aborted: false }
      }
      Object.assign(variables, preRes.variables)
      stepRequest.method = preRes.request.method as typeof stepRequest.method
      stepRequest.url = preRes.request.url
      stepRequest.headers = preRes.request.headers
      stepRequest.body = preRes.request.body
    }

    const retryPolicy = step.retry ?? iface.retry
    const { outcome, attempts } = await executeWithRetry(
      {
        method: stepRequest.method,
        url: stepRequest.url,
        headers: stepRequest.headers,
        body: stepRequest.body,
        contentType: iface.contentType,
        formData: iface.formData,
        assertions: step.assertions.length > 0 ? step.assertions : iface.assertions,
        extracts: mergeExtracts(iface.extracts, step.extracts),
        timeoutMs: spec.timeoutMs,
      },
      retryPolicy,
      isTeardown ? undefined : effectiveSignal,
    )
    const stepResponse = {
      status: outcome.status,
      headers: outcome.responseHeaders,
      bodyPreview: outcome.bodyPreview,
    }
    if (!isTeardown && effectiveSignal.aborted) {
      const msg = scenarioTimedOut ? `场景超时（${scenarioTimeoutMs}ms）` : '执行已取消'
      steps.push({
        index,
        nodeId: step.nodeId,
        name: step.name,
        kind: step.kind,
        status: 'error',
        statusCode: outcome.status,
        ms: outcome.ms,
        assertions: outcome.assertions,
        extracted: outcome.extracted,
        request: stepRequest,
        response: stepResponse,
        attempts: attempts.length > 1 ? attempts : undefined,
        error: msg,
      })
      return { ok: false, stepStatus: 'error', errMsg: msg, aborted: true }
    }
    totalMs += outcome.ms
    for (const [key, value] of Object.entries(outcome.extracted)) variables[key] = value

    let stepOk = outcome.ok
    let stepErr = outcome.error
    if (step.postScript && step.postScript.trim() && (outcome.ok || step.postScriptAlways)) {
      const postRes = await runScenarioScript({
        phase: 'post',
        script: step.postScript,
        variables,
        environment: envMap,
        request: stepRequest,
        response: { status: outcome.status, body: outcome.bodyPreview },
      })
      for (const l of postRes.logs) scriptLogs.push(`[post] ${l}`)
      Object.assign(variables, postRes.variables)
      if (!postRes.ok) {
        if (stepOk) {
          stepOk = false
          stepErr = `后置脚本失败：${postRes.error ?? '未知错误'}`
        } else {
          scriptLogs.push(`[post-error] ${postRes.error ?? '未知错误'}`)
        }
      }
    }

    const stepStatus: RunStep['status'] =
      stepOk ? 'passed' : outcome.status === null ? 'error' : 'failed'
    const recordedStep: RunStep = {
      index,
      nodeId: step.nodeId,
      name: step.name,
      kind: step.kind,
      status: stepStatus,
      statusCode: outcome.status,
      ms: outcome.ms,
      assertions: outcome.assertions,
      extracted: outcome.extracted,
      request: stepRequest,
      response: stepResponse,
      attempts: attempts.length > 1 ? attempts : undefined,
      scriptLogs: scriptLogs.length > 0 ? scriptLogs : undefined,
      error: stepErr,
    }
    steps.push(recordedStep)
    spec.onStep?.(recordedStep, mainLimit + (spec.teardownSteps?.length ?? 0))

    if (!stepOk) {
      return {
        ok: false,
        stepStatus,
        errMsg: `第 ${index + 1} 步「${step.name}」失败：${stepErr ?? '断言未通过'}`,
        aborted: false,
      }
    }
    return { ok: true, stepStatus: 'passed', errMsg: null, aborted: false }
  }

  try {
    for (let index = 0; index < mainLimit; index += 1) {
      const step = scenario.steps[index]
      const res = await runSingleStep(step, index, false)
      if (res.aborted) {
        status = scenarioTimedOut ? 'error' : 'canceled'
        error = scenarioTimedOut ? `场景超时（${scenarioTimeoutMs}ms）` : '执行已取消'
        break
      }
      if (!res.ok) {
        status = res.stepStatus === 'error' ? 'error' : 'failed'
        error = res.errMsg
        if (!step.continueOnError) break
      }
    }
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle)
    signal?.removeEventListener('abort', onExternalAbort)
    const teardown = spec.teardownSteps ?? []
    for (let i = 0; i < teardown.length; i += 1) {
      const step = teardown[i]
      await runSingleStep(step, steps.length, true)
    }
  }

  if (scenario.steps.length === 0 && status === 'passed') {
    status = 'failed'
    error = '节点流没有可执行步骤'
  }

  return { steps, status, error, extracted: variables, ms: totalMs }
}
