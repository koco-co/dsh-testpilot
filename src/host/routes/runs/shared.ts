/** Host 路由共享辅助：套件脚本确认校验与 APP 串行套件执行桥接。 */
import type { AppScript, Run, Scenario, Suite, WebScript } from '../../../shared/entities.js'
import { HttpError } from '../../core/http.js'
import type { RouteContext } from '../../core/route-context.js'

export async function assertConfirmedSuiteScripts(
  tableOf: RouteContext['tableOf'],
  kind: Suite['kind'],
  ids: { scenarioIds: string[]; webScriptIds: string[]; appScriptIds: string[] },
  requireExists = false,
): Promise<void> {
  if (kind === 'app') {
    for (const scriptId of ids.appScriptIds) {
      const script = await tableOf<AppScript>('appscripts').get(scriptId)
      if (!script) {
        if (requireExists) throw new HttpError(404, `APP 脚本不存在：${scriptId}`)
        continue
      }
      if ((script.status ?? 'confirmed') !== 'confirmed') {
        throw new HttpError(
          422,
          `套件仅允许纳入已确认（confirmed）APP 脚本，${scriptId} 当前状态为 ${script.status}`,
          'SCRIPT_NOT_CONFIRMED',
        )
      }
    }
    return
  }
  if (kind === 'web') {
    for (const scriptId of ids.webScriptIds) {
      const script = await tableOf<WebScript>('webscripts').get(scriptId)
      if (!script) {
        if (requireExists) throw new HttpError(404, `Web 脚本不存在：${scriptId}`)
        continue
      }
      if ((script.status ?? 'confirmed') !== 'confirmed') {
        throw new HttpError(
          422,
          `套件仅允许纳入已确认（confirmed）Web 脚本，${scriptId} 当前状态为 ${script.status}`,
          'SCRIPT_NOT_CONFIRMED',
        )
      }
    }
    return
  }
  for (const scenarioId of ids.scenarioIds) {
    const scn = await tableOf<Scenario>('scenarios').get(scenarioId)
    if (!scn) {
      if (requireExists) throw new HttpError(404, `节点流不存在：${scenarioId}`)
      continue
    }
    if (scn.status !== 'confirmed') {
      throw new HttpError(
        422,
        `套件仅允许纳入已确认（confirmed）节点流，${scenarioId} 当前状态为 ${scn.status ?? 'draft'}`,
        'SCRIPT_NOT_CONFIRMED',
      )
    }
  }
}

export function createRunAppSuiteScripts(rc: RouteContext) {
  const { req, token } = rc
  return async (
    suite: Suite,
    opts: {
      deviceId?: string
      appiumUrl?: string
      appProfileId?: string
      credentialId?: string
      variables?: Record<string, string>
      timeoutMs?: number
    },
  ): Promise<Array<{ scriptId: string; runId: string; status: string; error: string | null }>> => {
    const baseOrigin = req.headers.host ? `http://${req.headers.host}` : ''
    if (!baseOrigin) throw new HttpError(503, '宿主服务地址尚未就绪，稍后重试')
    const results: Array<{ scriptId: string; runId: string; status: string; error: string | null }> = []
    for (const scriptId of suite.appScriptIds) {
      const response = await fetch(`${baseOrigin}/tp/api/appscripts/${encodeURIComponent(scriptId)}/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-tp-token': token,
          ...(suite.projectId ? { 'x-tp-workspace': suite.projectId } : {}),
        },
        body: JSON.stringify({
          deviceId: opts.deviceId,
          appiumUrl: opts.appiumUrl,
          appProfileId: opts.appProfileId,
          credentialId: opts.credentialId,
          variables: opts.variables,
          timeoutMs: opts.timeoutMs,
        }),
        signal: AbortSignal.timeout(Math.max(30_000, (opts.timeoutMs ?? 120_000) + 30_000)),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; run?: Run }
      if (!response.ok || !data.run) {
        throw new HttpError(response.status >= 400 ? response.status : 502, data.error ?? 'APP 用例执行失败')
      }
      results.push({ scriptId, runId: data.run.id, status: data.run.status, error: data.run.error ?? null })
    }
    return results
  }
}
