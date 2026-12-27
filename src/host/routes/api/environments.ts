/** Host 路由子模块：测试环境、凭据轮换与 AI 对话 */
import {
  
  
  environmentCreate,
  environmentPatch,
  
  
  
  
  
  
  
  
  
  environmentImportRequest,
  rotateSecretRequest,
  
  
  
  type Environment,
  
  
  
  
} from "../../../shared/entities.js"
import { DEFAULT_PROJECT_ID, HttpError, assertVersionMatch, checkTargetUrlStrict, createdByOf, formatZodIssue, getWorkspaceSecurityConfig, nextVersion, nowIso, optionalPaginateItems,  readJson, send } from "../../core/http.js"

import { collect, nextEntityId } from "../../core/storage.js"
import type { RouteContext } from "../../core/route-context.js"
import {   randomUUID } from "node:crypto"

import {   redactText } from "../../redact.js"

import { toErrorMessage } from "../../../shared/utils.js"

export async function handleApiEnvironmentRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, activeProjectId, domain, ctx, idMatch, tableOf } = rc
  const {
      environments,
        
  } = rc.tables
  const {
    credentialName, describeEnvironment,  formatLlmFailure,  
        writeAudit,
     
  } = rc.services

  if (method === 'POST' && path === '/tp/api/environments/import') {
    const input = environmentImportRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const credentials = ctx.credentials
    if (!credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法保存密钥环境变量')
    const env = await tableOf<Environment>('environments').get(input.data.environmentId)
    if (!env) throw new HttpError(404, `环境不存在：${input.data.environmentId}`)
    const variables = [...env.variables]
    for (const item of input.data.variables) {
      if (item.secret) {
        await credentials.set(credentialName(env.id, item.key), item.value)
        const existing = variables.find((v) => v.key === item.key)
        if (existing) {
          existing.secret = true
          existing.value = ''
        } else {
          variables.push({ key: item.key, value: '', secret: true })
        }
      } else {
        const existing = variables.find((v) => v.key === item.key)
        if (existing) {
          existing.value = item.value
          existing.secret = false
        } else {
          variables.push({ key: item.key, value: item.value, secret: false })
        }
      }
    }
    const updated: Environment = { ...env, variables, updatedAt: nowIso() }
    await tableOf<Environment>('environments').put(env.id, updated)
    await writeAudit('env.import', env.id, `导入变量 ${input.data.variables.length} 个`)
    send(res, 200, { ok: true, item: await describeEnvironment(updated) })
    return true
  }

  const rotateMatch = /^\/tp\/api\/environments\/([^/]+)\/rotate-secret$/.exec(path)
  if (method === 'POST' && rotateMatch) {
    const id = decodeURIComponent(rotateMatch[1] as string)
    const credentials = ctx.credentials
    if (!credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法轮换密钥')
    const input = rotateSecretRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const env = await tableOf<Environment>('environments').get(id)
    if (!env) throw new HttpError(404, `环境不存在：${id}`)
    const variable = env.variables.find((item) => item.key === input.data.key)
    if (!variable || !variable.secret) throw new HttpError(422, `环境变量 ${input.data.key} 不是密钥变量`)
    await credentials.set(credentialName(env.id, variable.key), input.data.value)
    await writeAudit('env.rotate_secret', env.id, `轮换密钥变量 ${variable.key}`)
    send(res, 200, { ok: true, key: variable.key })
    return true
  }

  if (method === 'POST' && path === '/tp/api/ai/chat') {
    if (!ctx.llm || !ctx.agentDefaultModel) {
      throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法执行 AI 对话')
    }
    const selection = ctx.agentDefaultModel.currentSelection()
    if (!selection) throw new HttpError(503, '未配置默认模型，请在宿主设置中选择模型后再试')
    const body = (await readJson(req)) as { prompt?: unknown; context?: unknown }
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (!prompt) throw new HttpError(422, '请输入问题')
    if (prompt.length > 4000) throw new HttpError(422, '问题不能超过 4000 字符')
    const context = typeof body.context === 'string' ? body.context.slice(0, 4000) : ''
    const system = [
      '你是 TestPilot 测试平台的内嵌助手，面向软件测试工程师。',
      '只依据用户提供的问题与上下文回答；需要事实时先说明不知道，不要编造接口字段、编号或执行结果。',
      '回答用中文，简洁、可执行；涉及写操作时提示用户到对应页面操作（本助手不直接改数据）。',
    ].join('\n')
    const messages = [{ role: 'user' as const, content: [{ type: 'text' as const, text: context ? `上下文：\n${context}\n\n问题：\n${prompt}` : prompt }] }]
    let text = ''
    let failure: string | null = null
    const sessionId = `tp-${randomUUID()}`
    try {
      for await (const chunk of ctx.llm.stream({ ...selection, system, messages, temperature: 0.3, sessionId })) {
        if (chunk.type === 'text-delta') text += chunk.text
        if (chunk.type === 'finish') {
          const reason = chunk.reason as { kind?: string; failure?: { message?: string } } | undefined
          if (reason && reason.kind !== 'stop' && reason.kind !== 'tool-calls') {
            const raw = reason.failure?.message ?? reason.kind ?? '未知原因'
            console.warn('[dsh-testpilot] ai chat finish failure:', redactText(raw) ?? raw)
            failure = formatLlmFailure(raw)
          }
        }
      }
    } catch (error) {
      const raw = toErrorMessage(error)
      console.warn('[dsh-testpilot] ai chat stream error:', redactText(raw) ?? raw)
      throw new HttpError(502, formatLlmFailure(raw))
    }
    if (failure) throw new HttpError(502, failure)
    send(res, 200, { ok: true, text, model: `${selection.provider}/${selection.model}` })
    return true
  }

  /* ---------- M2：环境 ---------- */

  if (method === 'GET' && path === '/tp/api/environments') {
    const scopeFilter = url.searchParams.get('scope')?.trim()
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const items = (await collect(environments))
      .filter((item) => (!scopeFilter || (item.scope ?? 'api') === scopeFilter) && (!q || `${item.id} ${item.name} ${item.baseUrl}`.toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const paged = optionalPaginateItems(items, url.searchParams)
    send(res, 200, { ok: true, ...paged, items: await Promise.all(paged.items.map((item) => describeEnvironment(item))) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/environments') {
    const input = environmentCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const baseUrlCheck = await checkTargetUrlStrict(input.data.baseUrl, wsSec.allowlist)
    if (!baseUrlCheck.ok) {
      throw new HttpError(422, baseUrlCheck.message, baseUrlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
    }
    const scope = input.data.scope ?? 'api'
    const trimmedName = input.data.name.trim()
    if ((await collect(environments)).some((env) => (env.scope ?? 'api') === scope && env.name.trim() === trimmedName)) {
      throw new HttpError(422, `已存在同名测试环境：${trimmedName}`)
    }
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'env')
    const variables: Environment['variables'] = []
    for (const variable of input.data.variables ?? []) {
      if (!variable.secret) {
        variables.push(variable)
        continue
      }
      if (!ctx.credentials) throw new HttpError(503, '当前宿主未提供 credentials 服务，无法保存环境密钥')
      if (!variable.value) throw new HttpError(422, `密钥变量 ${variable.key} 需要提供值`)
      await ctx.credentials.set(credentialName(id, variable.key), variable.value)
      variables.push({ ...variable, value: '' })
    }
    const item: Environment = {
      id,
      projectId: activeProjectId,
      scope,
      name: input.data.name,
      baseUrl: input.data.baseUrl,
      variables,
      ...(input.data.authConfig !== undefined ? { authConfig: input.data.authConfig } : {}),
      ...(input.data.defaultDbConnectionId !== undefined ? { defaultDbConnectionId: input.data.defaultDbConnectionId } : {}),
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await environments.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/environments')) {
    const id = idMatch('/tp/api/environments') as string
    const existing = await environments.get(id)
    if (!existing) throw new HttpError(404, `环境不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
    const input = environmentPatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    if (input.data.baseUrl !== undefined) {
      const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
      const baseUrlCheck = await checkTargetUrlStrict(input.data.baseUrl, wsSec.allowlist)
      if (!baseUrlCheck.ok) {
        throw new HttpError(422, baseUrlCheck.message, baseUrlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
      }
    }
    if (input.data.name !== undefined) {
      const trimmedName = input.data.name.trim()
      if ((await collect(environments)).some((env) => env.id !== id && env.name.trim() === trimmedName)) {
        throw new HttpError(422, `已存在同名测试环境：${trimmedName}`)
      }
    }
    const item: Environment = {
      ...existing,
      ...input.data,
      variables: rawBody.variables !== undefined && input.data.variables ? input.data.variables : existing.variables,
      updatedAt: nowIso(),
      version: nextVersion(existing),
    }
    if (rawBody.variables !== undefined && input.data.variables) {
      if (input.data.variables.some((variable) => variable.secret) && !ctx.credentials) {
        throw new HttpError(503, '当前宿主未提供 credentials 服务，无法保存环境密钥')
      }
      const keptSecretKeys = new Set(input.data.variables.filter((variable) => variable.secret).map((variable) => variable.key))
      for (const oldVariable of existing.variables) {
        if (oldVariable.secret && !keptSecretKeys.has(oldVariable.key)) {
          await ctx.credentials?.unset(credentialName(id, oldVariable.key))
        }
      }
      const variables: Environment['variables'] = []
      for (const variable of input.data.variables) {
        if (!variable.secret) {
          variables.push(variable)
          continue
        }
        if (variable.value) {
          await ctx.credentials!.set(credentialName(id, variable.key), variable.value)
        } else if (!existing.variables.some((oldVariable) => oldVariable.secret && oldVariable.key === variable.key)) {
          throw new HttpError(422, `密钥变量 ${variable.key} 需要提供值`)
        }
        variables.push({ ...variable, value: '' })
      }
      item.variables = variables
    }
    await environments.put(id, item)
    send(res, 200, { ok: true, item: await describeEnvironment(item) })
    return true
  }

  if (method === 'DELETE' && idMatch('/tp/api/environments')) {
    const id = idMatch('/tp/api/environments') as string
    const existing = await environments.get(id)
    if (!existing) throw new HttpError(404, `环境不存在：${id}`)
    for (const variable of existing.variables) {
      if (variable.secret) {
        await ctx.credentials?.unset(credentialName(id, variable.key)).catch(() => { /* 关联凭据可能未写入，删除失败不阻断环境删除 */ })
      }
    }
    await environments.delete?.(id)
    send(res, 200, { ok: true })
    return true
  }

  return false
}
