/**
 * 节点流执行器：按步骤执行 Scenario.steps（含 request / wait / script / condition / loop / db_assert）。
 *
 * 语义：
 * - 步骤按顺序执行；request 步骤调用 executeApi（受工作区白名单与 DNS 重绑定校验约束）；
 * - 变量从环境带出，某步骤 extracted 的变量自动注入后续步骤（{{name}} 替换）；
 * - 默认遇失败/错误步骤即停止，支持 continueOnError、disabled、stopAfterStep 与夹具 afterSteps 清理；
 * - 整体状态：全部通过 passed；断言失败 failed；网络/执行错误 error；
 * - 本执行器只负责计算，Run 记录由调用方落库。
 */

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import type { Environment, ExtractRule, Interface, RunStep, Scenario, ScenarioStep } from '../shared/entities.js'
import type { AllowlistRuleInput } from '../shared/target-url.js'
import { executeWithRetry, type ExecOutcome } from './executor.js'
import type { RunStepAttempt } from '../shared/entities.js'
import { buildProtocolTargetUrl, executeProtocol, type ProtocolAction, type ProtocolKind } from './protocol-executor.js'
import { isHttpMethod } from '../shared/entities.js'
import { joinUrl, substitutePathParams, substituteVars } from './http-util.js'
import { redactText } from '../shared/redact.js'
import { toErrorMessage } from '../shared/utils.js'
import { HttpError } from './core/http.js'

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
      finish({
        ok: false,
        variables: input.variables,
        request: input.request,
        logs: [],
        error: '脚本执行超时（> 2000ms）',
      })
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
        // 子进程 stdout 非合法 JSON（如崩溃或输出截断）时，落入下方按 stderr 返回失败
      }
      const stderr = Buffer.concat(errBuf).toString('utf8').trim()
      finish({
        ok: false,
        variables: input.variables,
        request: input.request,
        logs: [],
        error: stderr || '脚本子进程异常退出',
      })
    })
    child.stdin.end(JSON.stringify(input))
  })
}

export interface ScenarioOutcome {
  steps: RunStep[]
  status: 'passed' | 'failed' | 'error' | 'canceled'
  error: string | null
  /** 主文案为中文兜底时保留的原始底层错误，供运行详情折叠查看（#133）。 */
  errorDetail: string | null
  /** 执行后的完整变量表（环境变量 + 步骤提取），便于排障。 */
  extracted: Record<string, string>
  ms: number
}

/** 将测试环境的统一鉴权（Bearer / API-Key）注入请求头（不覆盖显式已设定的同名头）。 */
export function applyEnvironmentAuth(
  environment: Environment | null | undefined,
  headers: Record<string, string>,
  variables: Record<string, string>,
): Record<string, string> {
  const auth = environment?.authConfig
  if (!auth || auth.type === 'none' || auth.type === 'login_fixture') return headers
  const hasHeader = (name: string): boolean => Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase())
  const rawRef = (auth.tokenRef ?? '').trim()
  if (!rawRef) return headers
  const resolved =
    rawRef.includes('{{') || rawRef.includes('${') ? substituteVars(rawRef, variables) : (variables[rawRef] ?? rawRef)
  if (!resolved) return headers
  if (auth.type === 'bearer') {
    if (!hasHeader('Authorization')) {
      headers['Authorization'] = resolved.startsWith('Bearer ') ? resolved : `Bearer ${resolved}`
    }
  } else if (auth.type === 'api_key') {
    const headerName = (auth.headerName ?? '').trim() || 'X-API-Key'
    if (!hasHeader(headerName)) {
      headers[headerName] = resolved
    }
  }
  return headers
}

/** 安全求值条件分支表达式（零 eval，支持 && / || / ! / == / != / === / !== / >= / <= / > / < / contains 与 {{var}} / ${var}）。 */
export function evaluateConditionExpr(expr: string, variables: Record<string, string>): boolean {
  const substituted = expr.replace(
    /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}|\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g,
    (_m, braced: string | undefined, dollar: string | undefined) => variables[(braced ?? dollar) as string] ?? '',
  )
  const trimmed = substituted.trim()
  if (!trimmed || trimmed === 'true' || trimmed === '1') return true
  if (trimmed === 'false' || trimmed === '0') return false

  if (trimmed.includes('||')) {
    return trimmed.split('||').some((part) => evaluateConditionExpr(part, variables))
  }
  if (trimmed.includes('&&')) {
    return trimmed.split('&&').every((part) => evaluateConditionExpr(part, variables))
  }
  if (trimmed.startsWith('!')) {
    return !evaluateConditionExpr(trimmed.slice(1), variables)
  }

  const stripQuotes = (s: string): string => {
    const t = s.trim()
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
      return t.slice(1, -1)
    }
    return t
  }

  const ops = ['===', '!==', '==', '!=', '>=', '<=', '>', '<', ' contains '] as const
  for (const op of ops) {
    const idx = trimmed.indexOf(op)
    if (idx === -1) continue
    const leftRaw = stripQuotes(trimmed.slice(0, idx))
    const rightRaw = stripQuotes(trimmed.slice(idx + op.length))
    const leftNum = Number(leftRaw)
    const rightNum = Number(rightRaw)
    const bothNum = leftRaw !== '' && rightRaw !== '' && Number.isFinite(leftNum) && Number.isFinite(rightNum)
    switch (op) {
      case '===':
      case '==':
        return bothNum ? leftNum === rightNum : leftRaw === rightRaw
      case '!==':
      case '!=':
        return bothNum ? leftNum !== rightNum : leftRaw !== rightRaw
      case '>=':
        return bothNum ? leftNum >= rightNum : leftRaw >= rightRaw
      case '<=':
        return bothNum ? leftNum <= rightNum : leftRaw <= rightRaw
      case '>':
        return bothNum ? leftNum > rightNum : leftRaw > rightRaw
      case '<':
        return bothNum ? leftNum < rightNum : leftRaw < rightRaw
      case ' contains ':
        return leftRaw.includes(rightRaw)
    }
  }
  return Boolean(stripQuotes(trimmed))
}

export interface DbAssertRequest {
  dbConnectionId: string
  sqlSnippetId?: string | null
  inlineSql?: string | null
  expectedRowCount?: number
  variables: Record<string, string>
}

export interface DbAssertOutcome {
  ok: boolean
  rowCount: number
  ms: number
  message: string
}

export interface ScenarioExecRequest {
  scenario: Scenario
  environment: Environment
  lookupInterface: (id: string) => Promise<Interface | null>
  /** 只读数据库断言执行器（P1-2，复用 db.ts 只读查询与安全上限）。 */
  runDbAssert?: (req: DbAssertRequest) => Promise<DbAssertOutcome>
  variables?: Record<string, string>
  timeoutMs?: number
  /** 可选后置清理步骤（来自测试夹具 afterSteps），无论主流程是否失败均在 finally 中执行。 */
  teardownSteps?: ScenarioStep[]
  /** 单步/断点调试：仅执行到第 stopAfterStep 步（0-based，含该步）。 */
  stopAfterStep?: number
  /** 每完成一步即回调（供 SSE 实时推送步骤进度）。 */
  onStep?: (step: RunStep, totalSteps: number) => void
  /** 工作区出站目标白名单（#151）：透传给每步 HTTP 执行器。 */
  allowlist?: AllowlistRuleInput[]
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

type RunnableScenarioStep = Omit<ScenarioStep, 'kind'> & {
  kind: Exclude<ScenarioStep['kind'], 'fixture_ref'>
}

function executableStepsOf(steps: readonly ScenarioStep[] | undefined, label: string): RunnableScenarioStep[] {
  const list = steps ?? []
  for (let index = 0; index < list.length; index += 1) {
    if (list[index].kind === 'fixture_ref') {
      throw new HttpError(422, `${label}第 ${index + 1} 步为夹具引用，执行前必须由夹具展开器解析`)
    }
  }
  return list as RunnableScenarioStep[]
}

export async function executeScenario(spec: ScenarioExecRequest, signal?: AbortSignal): Promise<ScenarioOutcome> {
  const { scenario, environment, lookupInterface } = spec
  const scenarioSteps = executableStepsOf(scenario.steps, '节点流')
  const teardownSteps = executableStepsOf(spec.teardownSteps, '夹具清理')
  const variables: Record<string, string> = {}
  for (const item of environment.variables) variables[item.key] = item.value
  Object.assign(variables, spec.variables ?? {})

  const steps: RunStep[] = []
  let status: ScenarioOutcome['status'] = 'passed'
  let error: string | null = null
  let totalMs = 0

  const scenarioTimeoutMs =
    typeof scenario.timeoutMs === 'number' && scenario.timeoutMs >= 1000 ? scenario.timeoutMs : null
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
      ? Math.min(scenarioSteps.length, spec.stopAfterStep + 1)
      : scenarioSteps.length

  const runSingleStep = async (
    step: RunnableScenarioStep,
    index: number,
    isTeardown: boolean,
  ): Promise<{ ok: boolean; stepStatus: RunStep['status']; errMsg: string | null; aborted: boolean }> => {
    if (!isTeardown && effectiveSignal.aborted) {
      const msg = scenarioTimedOut ? `场景超时（${scenarioTimeoutMs}ms）` : '执行已取消'
      return { ok: false, stepStatus: 'error', errMsg: msg, aborted: true }
    }
    if (step.disabled) {
      const rec: RunStep = {
        index,
        nodeId: step.nodeId,
        name: `${step.name}（已禁用跳过）`,
        kind: step.kind,
        status: 'passed',
        skipped: true,
        statusCode: null,
        ms: 0,
        assertions: [],
        extracted: {},
        error: null,
      }
      steps.push(rec)
      spec.onStep?.(rec, mainLimit + (spec.teardownSteps?.length ?? 0))
      return { ok: true, stepStatus: 'passed', errMsg: null, aborted: false }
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
    if (step.kind === 'db_assert') {
      const dbConnId = step.dbConnectionId || environment.defaultDbConnectionId || ''
      if (!dbConnId) {
        const errMsg = `第 ${index + 1} 步「${step.name}」失败：未配置只读数据库连接（请在步骤或测试环境默认连接中绑定）`
        const rec: RunStep = {
          index,
          nodeId: step.nodeId,
          name: step.name,
          kind: 'db_assert',
          status: 'error',
          statusCode: null,
          ms: 0,
          assertions: [],
          extracted: {},
          error: errMsg,
        }
        steps.push(rec)
        spec.onStep?.(rec, mainLimit + (spec.teardownSteps?.length ?? 0))
        return { ok: false, stepStatus: 'error', errMsg, aborted: false }
      }
      if (!spec.runDbAssert) {
        const errMsg = `第 ${index + 1} 步「${step.name}」失败：宿主未注入只读数据库断言执行器`
        const rec: RunStep = {
          index,
          nodeId: step.nodeId,
          name: step.name,
          kind: 'db_assert',
          status: 'error',
          statusCode: null,
          ms: 0,
          assertions: [],
          extracted: {},
          error: errMsg,
        }
        steps.push(rec)
        spec.onStep?.(rec, mainLimit + (spec.teardownSteps?.length ?? 0))
        return { ok: false, stepStatus: 'error', errMsg, aborted: false }
      }
      try {
        const dbOutcome = await spec.runDbAssert({
          dbConnectionId: dbConnId,
          sqlSnippetId: step.sqlSnippetId ?? null,
          inlineSql: step.body ?? null,
          expectedRowCount: step.expectedRowCount,
          variables,
        })
        totalMs += dbOutcome.ms
        const expectedDesc = step.expectedRowCount !== undefined ? step.expectedRowCount : '> 0'
        const rec: RunStep = {
          index,
          nodeId: step.nodeId,
          name: step.name,
          kind: 'db_assert',
          status: dbOutcome.ok ? 'passed' : 'failed',
          statusCode: null,
          ms: dbOutcome.ms,
          assertions: [
            {
              type: 'exists',
              ok: dbOutcome.ok,
              expected: expectedDesc,
              actual: dbOutcome.rowCount,
              message: dbOutcome.message,
            },
          ],
          extracted: { __dbRowCount: String(dbOutcome.rowCount) },
          error: dbOutcome.ok ? null : dbOutcome.message,
        }
        variables.__dbRowCount = String(dbOutcome.rowCount)
        steps.push(rec)
        spec.onStep?.(rec, mainLimit + (spec.teardownSteps?.length ?? 0))
        if (!dbOutcome.ok) {
          return {
            ok: false,
            stepStatus: 'failed',
            errMsg: `第 ${index + 1} 步「${step.name}」失败：${dbOutcome.message}`,
            aborted: false,
          }
        }
        return { ok: true, stepStatus: 'passed', errMsg: null, aborted: false }
      } catch (err) {
        const errMsg = `第 ${index + 1} 步「${step.name}」失败：${toErrorMessage(err)}`
        const rec: RunStep = {
          index,
          nodeId: step.nodeId,
          name: step.name,
          kind: 'db_assert',
          status: 'error',
          statusCode: null,
          ms: 0,
          assertions: [],
          extracted: {},
          error: errMsg,
        }
        steps.push(rec)
        spec.onStep?.(rec, mainLimit + (spec.teardownSteps?.length ?? 0))
        return { ok: false, stepStatus: 'error', errMsg, aborted: false }
      }
    }
    if (step.kind === 'condition' || step.kind === 'loop') {
      const rec: RunStep = {
        index,
        nodeId: step.nodeId,
        name: step.name,
        kind: step.kind,
        status: 'passed',
        statusCode: null,
        ms: 0,
        assertions: [],
        extracted: {},
        error: null,
      }
      steps.push(rec)
      spec.onStep?.(rec, mainLimit + (spec.teardownSteps?.length ?? 0))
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

    const ifaceProtocol: ProtocolKind | 'http' =
      iface.protocol === 'websocket' || iface.protocol === 'mqtt'
        ? iface.protocol
        : !isHttpMethod(iface.method)
          ? iface.method === 'WS'
            ? 'websocket'
            : 'mqtt'
          : 'http'
    const isProtocolStep = ifaceProtocol !== 'http'
    let protocolTopic = ''
    let urlText: string
    let headers: Record<string, string>
    let body: string | null
    try {
      if (isProtocolStep) {
        protocolTopic = substitutePathParams(substituteVars(iface.path ?? '', variables), variables)
        urlText =
          ifaceProtocol === 'websocket'
            ? buildProtocolTargetUrl(environment.baseUrl, protocolTopic, 'websocket')
            : environment.baseUrl
      } else {
        urlText = substitutePathParams(substituteVars(joinUrl(environment.baseUrl, iface.path), variables), variables)
      }
      if (!isProtocolStep && Array.isArray(iface.params) && iface.params.length > 0) {
        try {
          const parsedUrl = new URL(urlText)
          let changed = false
          for (const param of iface.params) {
            if (param.in !== 'query' || !param.name) continue
            if (parsedUrl.searchParams.has(param.name)) continue
            const val = variables[param.name]
            if (val !== undefined && val !== '') {
              parsedUrl.searchParams.set(param.name, String(val))
              changed = true
            }
          }
          if (changed) urlText = parsedUrl.toString()
        } catch {
          // URL 解析失败时保持原样，交由下游校验报错
        }
      }
      headers = { ...iface.headers, ...(step.headers ?? {}) }
      for (const key of Object.keys(headers)) headers[key] = substituteVars(headers[key], variables)
      applyEnvironmentAuth(environment, headers, variables)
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
    let outcome: ExecOutcome
    let attempts: RunStepAttempt[]
    if (isProtocolStep) {
      const defaultAction: ProtocolAction =
        ifaceProtocol === 'websocket' ? 'connect' : iface.method === 'SUBSCRIBE' ? 'subscribe' : 'publish'
      const rawAction = step.protocolAction ?? defaultAction
      const allowedActions: ProtocolAction[] =
        ifaceProtocol === 'websocket' ? ['connect', 'send', 'receive'] : ['publish', 'subscribe', 'receive']
      const action: ProtocolAction = allowedActions.includes(rawAction) ? rawAction : defaultAction
      outcome = await executeProtocol({
        protocol: ifaceProtocol,
        action,
        url: ifaceProtocol === 'mqtt' ? environment.baseUrl : stepRequest.url,
        topic: protocolTopic,
        headers: stepRequest.headers,
        body: stepRequest.body,
        timeoutMs: spec.timeoutMs ?? 5000,
        waitMessage: step.protocolWaitMessage,
        qos: step.protocolQos,
        retain: step.protocolRetain,
        variables,
        assertions: step.assertions.length > 0 ? step.assertions : iface.assertions,
        extracts: mergeExtracts(iface.extracts, step.extracts),
        allowlist: spec.allowlist,
      })
      attempts = []
    } else {
      const executed = await executeWithRetry(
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
          allowlist: spec.allowlist,
        },
        retryPolicy,
        isTeardown ? undefined : effectiveSignal,
      )
      outcome = executed.outcome
      attempts = executed.attempts
    }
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
        ...(outcome.protocolLogs ? { protocolLogs: outcome.protocolLogs } : {}),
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

    const stepStatus: RunStep['status'] = stepOk ? 'passed' : outcome.status === null ? 'error' : 'failed'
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
      ...(outcome.protocolLogs ? { protocolLogs: outcome.protocolLogs } : {}),
      ...(outcome.errorDetail ? { errorDetail: outcome.errorDetail } : {}),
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
      const step = scenarioSteps[index]
      if (step.kind === 'condition') {
        const expr = step.conditionExpr ?? 'true'
        const matched = evaluateConditionExpr(expr, variables)
        variables.__conditionResult = String(matched)
        const condStep: RunStep = {
          index,
          nodeId: step.nodeId,
          name: `${step.name}（条件 ${expr} → ${matched ? '命中' : '未命中'}）`,
          kind: 'condition',
          status: 'passed',
          statusCode: null,
          ms: 0,
          assertions: [],
          extracted: { __conditionResult: String(matched) },
          error: null,
        }
        steps.push(condStep)
        spec.onStep?.(condStep, mainLimit + (spec.teardownSteps?.length ?? 0))
        if (!matched && index + 1 < mainLimit) {
          const skipped = scenarioSteps[index + 1]
          const skipStep: RunStep = {
            index: index + 1,
            nodeId: skipped.nodeId,
            name: `${skipped.name}（条件未命中跳过）`,
            kind: skipped.kind,
            status: 'passed',
            statusCode: null,
            ms: 0,
            assertions: [],
            extracted: {},
            error: null,
          }
          steps.push(skipStep)
          spec.onStep?.(skipStep, mainLimit + (spec.teardownSteps?.length ?? 0))
          index += 1
        }
        continue
      }
      if (step.kind === 'loop') {
        const loopCount = Math.min(Math.max(step.loopCount ?? 1, 1), 100)
        if (index + 1 < mainLimit) {
          const targetStep = scenarioSteps[index + 1]
          let passedIter = 0
          let loopFailedRes: {
            ok: boolean
            stepStatus: RunStep['status']
            errMsg: string | null
            aborted: boolean
          } | null = null
          for (let iter = 0; iter < loopCount; iter += 1) {
            variables.__loopIndex = String(iter)
            variables.__loopIteration = String(iter + 1)
            const iterRes = await runSingleStep(
              { ...targetStep, name: `${targetStep.name}[#${iter + 1}/${loopCount}]` },
              index + 1,
              false,
            )
            if (iterRes.aborted) {
              loopFailedRes = iterRes
              break
            }
            if (iterRes.ok) {
              passedIter += 1
            } else {
              loopFailedRes = iterRes
              if (!targetStep.continueOnError) break
            }
          }
          const loopSummary: RunStep = {
            index,
            nodeId: step.nodeId,
            name: `${step.name}（循环 ${loopCount} 次，通过 ${passedIter}/${loopCount}）`,
            kind: 'loop',
            status: loopFailedRes ? (loopFailedRes.stepStatus === 'error' ? 'error' : 'failed') : 'passed',
            statusCode: null,
            ms: 0,
            assertions: [],
            extracted: { __loopPassed: String(passedIter), __loopTotal: String(loopCount) },
            error: loopFailedRes?.errMsg ?? null,
          }
          steps.push(loopSummary)
          spec.onStep?.(loopSummary, mainLimit + (spec.teardownSteps?.length ?? 0))
          index += 1
          if (loopFailedRes?.aborted) {
            status = scenarioTimedOut ? 'error' : 'canceled'
            error = scenarioTimedOut ? `场景超时（${scenarioTimeoutMs}ms）` : '执行已取消'
            break
          }
          if (loopFailedRes && !targetStep.continueOnError) {
            status = loopFailedRes.stepStatus === 'error' ? 'error' : 'failed'
            error = loopFailedRes.errMsg
            break
          }
          continue
        }
      }
      const nextStep = scenarioSteps[index + 1]
      if (
        step.parallel_with_next &&
        index + 1 < mainLimit &&
        nextStep &&
        nextStep.kind !== 'condition' &&
        nextStep.kind !== 'loop'
      ) {
        const before = steps.length
        const [firstRes, secondRes] = await Promise.all([
          runSingleStep(step, index, false),
          runSingleStep(nextStep, index + 1, false),
        ])
        const added = steps.splice(before).sort((a, b) => a.index - b.index)
        steps.push(...added)
        index += 1
        const pairs = [
          { res: firstRes, step },
          { res: secondRes, step: nextStep },
        ]
        const abortedPair = pairs.find((pair) => pair.res.aborted)
        if (abortedPair) {
          status = scenarioTimedOut ? 'error' : 'canceled'
          error = scenarioTimedOut ? `场景超时（${scenarioTimeoutMs}ms）` : '执行已取消'
          break
        }
        const failedPairs = pairs.filter((pair) => !pair.res.ok)
        if (failedPairs.length > 0) {
          const firstFailed = failedPairs[0]
          status = firstFailed.res.stepStatus === 'error' ? 'error' : 'failed'
          error = firstFailed.res.errMsg
          if (failedPairs.some((pair) => !pair.step.continueOnError)) break
        }
        continue
      }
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
    for (let i = 0; i < teardownSteps.length; i += 1) {
      const step = teardownSteps[i]
      await runSingleStep(step, steps.length, true)
    }
  }

  if (scenarioSteps.length === 0 && status === 'passed') {
    status = 'failed'
    error = '节点流没有可执行步骤'
  }

  // 顶层 error 是面向用户的中文步骤摘要；原始详情从失败的步骤记录中取出，避免重复保存。
  const errorDetail = steps.find((step) => step.errorDetail)?.errorDetail ?? null
  return { steps, status, error, errorDetail, extracted: variables, ms: totalMs }
}
