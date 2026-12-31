/** Host 路由子模块：单接口调试、CSV 数据驱动执行、脚本试跑与契约回滚（声明式路由，P1-1） */

import {
  dataDrivenRequest,
  executeRequest,
  isHttpMethod,
  type ContractImportSession,
  type ContractSource,
  type Run,
} from '../../../shared/entities.js'
import { DEFAULT_PROJECT_ID, HttpError, nowIso, readJson, send } from '../../core/http.js'
import { createRouter, defineRoute } from '../../core/router.js'
import type { RouteContext } from '../../core/route-context.js'
import { emitRunEvent } from '../../core/run-events.js'
import { RUN_WORKER_ID, putRunIfNotTerminal, startRunHeartbeat } from '../../core/run-lifecycle.js'
import { collect, nextEntityId } from '../../core/storage.js'
import { describeHostError } from '../../errors.js'
import { redactText, sanitizeRun } from '../../redact.js'
import { runScenarioScript } from '../../scenario.js'

const apiExecutionRouter = createRouter([
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/execute',
    guard: 'write',
    handler: async ({ rc }) => {
      const input = executeRequest.safeParse(await readJson(rc.req))
      if (!input.success) {
        const issue = input.error.issues[0]
        if (issue?.path.join('.') === 'url') {
          throw new HttpError(422, '请求地址格式不正确，请检查协议（http/https）与主机名', undefined, 'Invalid URL')
        }
        throw new HttpError(422, issue?.message ?? '参数不合法')
      }
      const data = input.data
      const iface = data.interfaceId ? ((await rc.tables.interfaces.get(data.interfaceId)) ?? null) : null
      if (data.interfaceId && !iface) throw new HttpError(404, `接口不存在：${data.interfaceId}`)
      const rawEnv = data.environmentId ? ((await rc.tables.environments.get(data.environmentId)) ?? null) : null
      if (data.environmentId && !rawEnv) throw new HttpError(404, `环境不存在：${data.environmentId}`)
      const env = rawEnv ? await rc.services.resolveEnvironment(rawEnv) : null
      const { run, outcome } = await rc.services.runInterfaceAttempt({
        iface,
        env,
        variables: data.variables,
        method: data.method,
        url: data.url,
        headers: data.headers,
        replaceHeaders: true,
        body: data.body,
        contentType: data.contentType,
        formData: data.formData,
        assertions: data.assertions,
        extracts: data.extracts,
        timeoutMs: data.timeoutMs,
        protocolAction: data.protocolAction,
        protocolWaitMessage: data.protocolWaitMessage,
        protocolQos: data.protocolQos,
        protocolRetain: data.protocolRetain,
      })
      send(rc.res, 200, { ok: true, run: sanitizeRun(run), result: outcome })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/execute/data-driven',
    guard: 'write',
    schema: dataDrivenRequest,
    handler: async ({ rc, body: data }) => {
      const iface = (await rc.tables.interfaces.get(data.interfaceId)) ?? null
      if (!iface) throw new HttpError(404, `接口不存在：${data.interfaceId}`)
      const rawEnv = (await rc.tables.environments.get(data.environmentId)) ?? null
      if (!rawEnv) throw new HttpError(404, `环境不存在：${data.environmentId}`)
      const env = await rc.services.resolveEnvironment(rawEnv)
      if (rc.activeRuns.size >= rc.maxActiveRuns) {
        throw new HttpError(429, `当前并发执行已达上限（${rc.maxActiveRuns}），请等待或取消后再试`)
      }
      if (!isHttpMethod(iface.method)) {
        throw new HttpError(422, `接口 ${iface.id} 为 ${iface.method} 协议资产，暂不支持 HTTP 数据驱动执行`)
      }
      const runId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'run')
      const createdAt = nowIso()
      const controller = new AbortController()
      const totalRows = data.dataRows.length
      const overallTimeoutMs = Math.min(totalRows * (data.timeoutMs ?? 15_000) + 15_000, 10 * 60_000)
      const stub: Run = {
        id: runId,
        projectId: rc.activeProjectId,
        kind: 'interface',
        artifactsDir: null,
        interfaceId: iface.id,
        environmentId: env.id,
        dataRow: { name: `数据驱动（共 ${totalRows} 行）`, index: 1 },
        request: {
          method: iface.method,
          url: `${env.baseUrl.replace(/\/$/, '')}${iface.path}`,
          headers: {},
          body: null,
        },
        response: null,
        assertions: [],
        extracted: {},
        steps: [],
        artifacts: [],
        defectId: null,
        analysis: null,
        status: 'queued',
        error: null,
        heartbeatAt: createdAt,
        workerId: RUN_WORKER_ID,
        startedAt: createdAt,
        finishedAt: createdAt,
        createdAt,
        updatedAt: createdAt,
        createdBy: 'human',
      }
      await rc.tables.runs.put(runId, stub)
      rc.activeRuns.set(runId, controller)
      send(rc.res, 202, { ok: true, runId, run: stub, totalRows, async: true })

      void (async () => {
        const startedAt = nowIso()
        const startedMs = Date.now()
        const stopHeartbeat = startRunHeartbeat(rc.tables.runs, runId, rc.activeRuns)
        const steps: Run['steps'] = []
        const envSecrets = (env.variables ?? []).filter((v) => v.secret && v.value.length >= 4).map((v) => v.value)
        try {
          const runningRun: Run = {
            ...stub,
            status: 'running',
            heartbeatAt: startedAt,
            workerId: RUN_WORKER_ID,
            startedAt,
            updatedAt: startedAt,
          }
          await putRunIfNotTerminal(rc.tables.runs, runningRun)
          emitRunEvent(runId, { type: 'snapshot', run: runningRun, at: startedAt })
          for (let index = 0; index < totalRows; index += 1) {
            const row = data.dataRows[index]
            const rowName = row.name ?? `第 ${index + 1} 行`
            if (controller.signal.aborted || Date.now() - startedMs > overallTimeoutMs) {
              for (let rest = index; rest < totalRows; rest += 1) {
                steps.push({
                  index: rest,
                  nodeId: `ROW-${rest + 1}`,
                  name: data.dataRows[rest].name ?? `第 ${rest + 1} 行`,
                  kind: 'request',
                  status: 'canceled',
                  statusCode: null,
                  ms: 0,
                  assertions: [],
                  extracted: {},
                  error: controller.signal.aborted ? '已取消跳过' : '整体超时跳过',
                })
              }
              break
            }
            const attempt = await rc.services.runInterfaceAttempt({
              iface,
              env,
              variables: row.variables,
              replaceHeaders: true,
              timeoutMs: data.timeoutMs,
              dataRow: { name: rowName, index: index + 1 },
            })
            const rowRun = attempt.run
            const step: Run['steps'][number] = {
              index,
              nodeId: `ROW-${index + 1}`,
              name: rowName,
              kind: 'request',
              status: rowRun.status === 'passed' ? 'passed' : rowRun.status === 'error' ? 'error' : 'failed',
              statusCode: rowRun.response?.status ?? null,
              ms: attempt.outcome.ms,
              assertions: rowRun.assertions,
              extracted: rowRun.extracted,
              error: redactText(rowRun.error, envSecrets),
              ...(rowRun.errorDetail ? { errorDetail: redactText(rowRun.errorDetail, envSecrets) } : {}),
            }
            steps.push(step)
            const stepAt = nowIso()
            await putRunIfNotTerminal(rc.tables.runs, {
              ...runningRun,
              steps: [...steps],
              heartbeatAt: stepAt,
              updatedAt: stepAt,
            })
            emitRunEvent(runId, { type: 'step', runId, step, totalSteps: totalRows, at: stepAt })
          }
          const finishedAt = nowIso()
          const timedOut = !controller.signal.aborted && Date.now() - startedMs > overallTimeoutMs
          const finalStatus: Run['status'] = controller.signal.aborted
            ? 'canceled'
            : timedOut
              ? 'error'
              : steps.some((s) => s.status === 'failed' || s.status === 'error')
                ? 'failed'
                : 'passed'
          const persisted = await putRunIfNotTerminal(rc.tables.runs, {
            ...stub,
            status: finalStatus,
            error: controller.signal.aborted
              ? '执行已取消'
              : timedOut
                ? `数据驱动整体超时（${overallTimeoutMs}ms）`
                : null,
            steps,
            heartbeatAt: finishedAt,
            workerId: RUN_WORKER_ID,
            startedAt,
            finishedAt,
            updatedAt: finishedAt,
          })
          emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
        } catch (error) {
          const finishedAt = nowIso()
          const described = controller.signal.aborted
            ? { message: '执行已取消', detail: null }
            : describeHostError(error, { fallback: '数据驱动执行异常' })
          const persisted = await putRunIfNotTerminal(rc.tables.runs, {
            ...stub,
            status: controller.signal.aborted ? 'canceled' : 'error',
            error: redactText(described.message, envSecrets),
            errorDetail: redactText(described.detail, envSecrets),
            steps,
            heartbeatAt: finishedAt,
            workerId: RUN_WORKER_ID,
            startedAt,
            finishedAt,
            updatedAt: finishedAt,
          })
          emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
        } finally {
          stopHeartbeat()
          rc.activeRuns.delete(runId)
        }
      })()
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/scenarios/test-script',
    guard: 'write',
    handler: async ({ rc }) => {
      const raw = (await readJson(rc.req)) as Record<string, unknown>
      const phase = raw?.phase === 'post' ? 'post' : 'pre'
      const script = typeof raw?.script === 'string' ? raw.script : ''
      if (!script.trim()) throw new HttpError(422, '脚本内容不能为空')
      if (Buffer.byteLength(script, 'utf8') > 20 * 1024) throw new HttpError(422, '脚本文本超过 20 KB 上限')
      const reqObj = raw?.request && typeof raw.request === 'object' ? (raw.request as Record<string, unknown>) : null
      const respObj =
        raw?.response && typeof raw.response === 'object' ? (raw.response as Record<string, unknown>) : null
      const result = await runScenarioScript({
        phase,
        script,
        variables: (raw?.variables && typeof raw.variables === 'object' ? raw.variables : {}) as Record<string, string>,
        environment: (raw?.environment && typeof raw.environment === 'object' ? raw.environment : {}) as Record<
          string,
          string
        >,
        request: {
          method: typeof reqObj?.method === 'string' ? reqObj.method : 'GET',
          url: typeof reqObj?.url === 'string' ? reqObj.url : 'http://127.0.0.1:4173/health',
          headers: (reqObj?.headers && typeof reqObj.headers === 'object' ? reqObj.headers : {}) as Record<
            string,
            string
          >,
          body: typeof reqObj?.body === 'string' ? reqObj.body : null,
        },
        response: respObj
          ? {
              status: typeof respObj.status === 'number' ? respObj.status : null,
              body: typeof respObj.body === 'string' ? respObj.body : '',
            }
          : undefined,
      })
      send(rc.res, 200, { ok: true, result })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/contracts/sources',
    guard: 'read',
    handler: async ({ rc }) => {
      const items = (await collect(rc.tableOf<ContractSource>('contractsources'))).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      )
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/contracts/imports',
    guard: 'read',
    handler: async ({ rc }) => {
      const items = (await collect(rc.tableOf<ContractImportSession>('contractimportsessions'))).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      )
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/contracts/imports/:id/rollback',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const sessionsTable = rc.tableOf<ContractImportSession>('contractimportsessions')
      const session = await sessionsTable.get(params.id)
      if (!session) throw new HttpError(404, `契约导入会话不存在：${params.id}`)
      if (session.rolledBack) throw new HttpError(409, '该契约导入会话已回滚')
      const conflicts: string[] = []
      for (const ch of session.changes) {
        const cur = await rc.tables.interfaces.get(ch.interfaceId)
        if (!cur) continue
        if (JSON.stringify((cur as Record<string, unknown>)[ch.field]) !== JSON.stringify(ch.after)) {
          conflicts.push(`${ch.interfaceId}.${ch.field}`)
        }
      }
      if (conflicts.length > 0)
        throw new HttpError(409, `以下字段在导入后已被人工修改，无法安全回滚：${conflicts.join('、')}`)
      const at = nowIso()
      for (const ch of session.changes) {
        const cur = await rc.tables.interfaces.get(ch.interfaceId)
        if (!cur) continue
        await rc.tables.interfaces.put(ch.interfaceId, { ...cur, [ch.field]: ch.before, updatedAt: at })
      }
      await sessionsTable.put(params.id, { ...session, rolledBack: true })
      send(rc.res, 200, { ok: true, id: params.id, revertedCount: session.changes.length })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/smoke',
    guard: 'write',
    handler: async ({ rc }) => {
      const body = (await readJson(rc.req)) as { note?: unknown }
      const id = `SMOKE-${Date.now()}`
      await rc.tables.smoke.put(id, {
        id,
        at: nowIso(),
        note: typeof body.note === 'string' ? body.note.slice(0, 200) : 'm2 smoke',
      })
      send(rc.res, 200, { ok: true, total: rc.tables.smoke.size })
    },
  }),
])

export async function handleApiExecutionRoutes(rc: RouteContext): Promise<boolean> {
  return apiExecutionRouter(rc)
}
