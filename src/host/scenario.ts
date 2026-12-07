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

import type { Environment, ExtractRule, Interface, RunStep, Scenario, ScenarioStep } from '../shared/entities.js'
import { executeWithRetry } from './executor.js'
import { joinUrl, substitutePathParams, substituteVars } from './http-util.js'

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
      const errMsg = `第 ${index + 1} 步「${step.name}」失败：${err instanceof Error ? err.message : String(err)}`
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

    const stepStatus: RunStep['status'] =
      outcome.ok ? 'passed' : outcome.status === null ? 'error' : 'failed'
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
      error: outcome.error,
    }
    steps.push(recordedStep)
    spec.onStep?.(recordedStep, mainLimit + (spec.teardownSteps?.length ?? 0))

    if (!outcome.ok) {
      return {
        ok: false,
        stepStatus,
        errMsg: `第 ${index + 1} 步「${step.name}」失败：${outcome.error ?? '断言未通过'}`,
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
