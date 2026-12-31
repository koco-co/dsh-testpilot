/** Host 路由子模块：测试环境、凭据轮换与 AI 对话（声明式路由，P1-1） */

import { randomUUID } from 'node:crypto'
import {
  environmentCreate,
  environmentImportRequest,
  environmentPatch,
  rotateSecretRequest,
  type Environment,
} from '../../../shared/entities.js'
import { toErrorMessage } from '../../../shared/utils.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertVersionMatch,
  checkNetworkTargetUrlStrict,
  createdByOf,
  formatZodIssue,
  getWorkspaceSecurityConfig,
  nextVersion,
  nowIso,
  optionalPaginateItems,
  readJson,
  send,
} from '../../core/http.js'
import { createRouter, defineRoute } from '../../core/router.js'
import type { RouteContext } from '../../core/route-context.js'
import { collect, nextEntityId } from '../../core/storage.js'
import { redactText } from '../../redact.js'

const apiEnvironmentRouter = createRouter([
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/environments/import',
    guard: 'write',
    schema: environmentImportRequest,
    handler: async ({ rc, body }) => {
      const credentials = rc.ctx.credentials
      if (!credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法保存密钥环境变量')
      const env = await rc.tableOf<Environment>('environments').get(body.environmentId)
      if (!env) throw new HttpError(404, `环境不存在：${body.environmentId}`)
      const variables = [...env.variables]
      for (const item of body.variables) {
        if (item.secret) {
          await credentials.set(rc.services.credentialName(env.id, item.key), item.value)
          const existing = variables.find((v) => v.key === item.key)
          if (existing) {
            existing.secret = true
            existing.value = ''
          } else variables.push({ key: item.key, value: '', secret: true })
        } else {
          const existing = variables.find((v) => v.key === item.key)
          if (existing) {
            existing.value = item.value
            existing.secret = false
          } else variables.push({ key: item.key, value: item.value, secret: false })
        }
      }
      const updated: Environment = { ...env, variables, updatedAt: nowIso() }
      await rc.tableOf<Environment>('environments').put(env.id, updated)
      await rc.services.writeAudit('env.import', env.id, `导入变量 ${body.variables.length} 个`)
      send(rc.res, 200, { ok: true, item: await rc.services.describeEnvironment(updated) })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/environments/:id/rotate-secret',
    guard: 'write',
    schema: rotateSecretRequest,
    handler: async ({ rc, params, body }) => {
      const credentials = rc.ctx.credentials
      if (!credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法轮换密钥')
      const env = await rc.tableOf<Environment>('environments').get(params.id)
      if (!env) throw new HttpError(404, `环境不存在：${params.id}`)
      const variable = env.variables.find((item) => item.key === body.key)
      if (!variable || !variable.secret) throw new HttpError(422, `环境变量 ${body.key} 不是密钥变量`)
      await credentials.set(rc.services.credentialName(env.id, variable.key), body.value)
      await rc.services.writeAudit('env.rotate_secret', env.id, `轮换密钥变量 ${variable.key}`)
      send(rc.res, 200, { ok: true, key: variable.key })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/ai/chat',
    guard: 'write',
    handler: async ({ rc }) => {
      if (!rc.ctx.llm || !rc.ctx.agentDefaultModel) {
        throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法执行 AI 对话')
      }
      const selection = rc.ctx.agentDefaultModel.currentSelection()
      if (!selection) throw new HttpError(503, '未配置默认模型，请在宿主设置中选择模型后再试')
      const body = (await readJson(rc.req)) as { prompt?: unknown; context?: unknown }
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
      if (!prompt) throw new HttpError(422, '请输入问题')
      if (prompt.length > 4000) throw new HttpError(422, '问题不能超过 4000 字符')
      const context = typeof body.context === 'string' ? body.context.slice(0, 4000) : ''
      const system = [
        '你是 TestPilot 测试平台的内嵌助手，面向软件测试工程师。',
        '只依据用户提供的问题与上下文回答；需要事实时先说明不知道，不要编造接口字段、编号或执行结果。',
        '回答用中文，简洁、可执行；涉及写操作时提示用户到对应页面操作（本助手不直接改数据）。',
      ].join('\n')
      const messages = [
        {
          role: 'user' as const,
          content: [{ type: 'text' as const, text: context ? `上下文：\n${context}\n\n问题：\n${prompt}` : prompt }],
        },
      ]
      let text = ''
      let failure: string | null = null
      const sessionId = `tp-${randomUUID()}`
      try {
        for await (const chunk of rc.ctx.llm.stream({ ...selection, system, messages, temperature: 0.3, sessionId })) {
          if (chunk.type === 'text-delta') text += chunk.text
          if (chunk.type === 'finish') {
            const reason = chunk.reason as { kind?: string; failure?: { message?: string } } | undefined
            if (reason && reason.kind !== 'stop' && reason.kind !== 'tool-calls') {
              const raw = reason.failure?.message ?? reason.kind ?? '未知原因'
              console.warn('[dsh-testpilot] ai chat finish failure:', redactText(raw) ?? raw)
              failure = rc.services.formatLlmFailure(raw)
            }
          }
        }
      } catch (error) {
        const raw = toErrorMessage(error)
        console.warn('[dsh-testpilot] ai chat stream error:', redactText(raw) ?? raw)
        throw new HttpError(502, rc.services.formatLlmFailure(raw))
      }
      if (failure) throw new HttpError(502, failure)
      send(rc.res, 200, { ok: true, text, model: `${selection.provider}/${selection.model}` })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/environments',
    guard: 'read',
    handler: async ({ rc }) => {
      const scopeFilter = rc.url.searchParams.get('scope')?.trim()
      const q = (rc.url.searchParams.get('q') ?? '').trim().toLowerCase()
      const items = (await collect(rc.tables.environments))
        .filter(
          (item) =>
            (!scopeFilter || (item.scope ?? 'api') === scopeFilter) &&
            (!q || `${item.id} ${item.name} ${item.baseUrl}`.toLowerCase().includes(q)),
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      const paged = optionalPaginateItems(items, rc.url.searchParams)
      send(rc.res, 200, {
        ok: true,
        ...paged,
        items: await Promise.all(paged.items.map((item) => rc.services.describeEnvironment(item))),
      })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/environments',
    guard: 'write',
    schema: environmentCreate,
    handler: async ({ rc, body }) => {
      const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const baseUrlCheck = await checkNetworkTargetUrlStrict(body.baseUrl, wsSec.allowlist)
      if (!baseUrlCheck.ok) {
        throw new HttpError(422, baseUrlCheck.message, baseUrlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
      }
      const scope = body.scope ?? 'api'
      const trimmedName = body.name.trim()
      if (
        (await collect(rc.tables.environments)).some(
          (env) => (env.scope ?? 'api') === scope && env.name.trim() === trimmedName,
        )
      ) {
        throw new HttpError(422, `已存在同名测试环境：${trimmedName}`)
      }
      const at = nowIso()
      const id = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'env')
      const variables: Environment['variables'] = []
      for (const variable of body.variables ?? []) {
        if (!variable.secret) {
          variables.push(variable)
          continue
        }
        if (!rc.ctx.credentials) throw new HttpError(503, '当前宿主未提供 credentials 服务，无法保存环境密钥')
        if (!variable.value) throw new HttpError(422, `密钥变量 ${variable.key} 需要提供值`)
        await rc.ctx.credentials.set(rc.services.credentialName(id, variable.key), variable.value)
        variables.push({ ...variable, value: '' })
      }
      const item: Environment = {
        id,
        projectId: rc.activeProjectId,
        scope,
        name: body.name,
        baseUrl: body.baseUrl,
        variables,
        ...(body.authConfig !== undefined ? { authConfig: body.authConfig } : {}),
        ...(body.defaultDbConnectionId !== undefined ? { defaultDbConnectionId: body.defaultDbConnectionId } : {}),
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(rc.req),
      }
      await rc.tables.environments.put(id, item)
      send(rc.res, 201, { ok: true, item })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/environments/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const existing = await rc.tables.environments.get(params.id)
      if (!existing) throw new HttpError(404, `环境不存在：${params.id}`)
      const rawBody = (await readJson(rc.req)) as Record<string, unknown>
      assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
      const input = environmentPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      if (input.data.baseUrl !== undefined) {
        const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
        const baseUrlCheck = await checkNetworkTargetUrlStrict(input.data.baseUrl, wsSec.allowlist)
        if (!baseUrlCheck.ok) {
          throw new HttpError(
            422,
            baseUrlCheck.message,
            baseUrlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined,
          )
        }
      }
      if (input.data.name !== undefined) {
        const trimmedName = input.data.name.trim()
        if (
          (await collect(rc.tables.environments)).some((env) => env.id !== params.id && env.name.trim() === trimmedName)
        ) {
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
        if (input.data.variables.some((variable) => variable.secret) && !rc.ctx.credentials) {
          throw new HttpError(503, '当前宿主未提供 credentials 服务，无法保存环境密钥')
        }
        const keptSecretKeys = new Set(
          input.data.variables.filter((variable) => variable.secret).map((variable) => variable.key),
        )
        for (const oldVariable of existing.variables) {
          if (oldVariable.secret && !keptSecretKeys.has(oldVariable.key)) {
            await rc.ctx.credentials?.unset(rc.services.credentialName(params.id, oldVariable.key))
          }
        }
        const variables: Environment['variables'] = []
        for (const variable of input.data.variables) {
          if (!variable.secret) {
            variables.push(variable)
            continue
          }
          if (variable.value)
            await rc.ctx.credentials!.set(rc.services.credentialName(params.id, variable.key), variable.value)
          else if (!existing.variables.some((oldVariable) => oldVariable.secret && oldVariable.key === variable.key)) {
            throw new HttpError(422, `密钥变量 ${variable.key} 需要提供值`)
          }
          variables.push({ ...variable, value: '' })
        }
        item.variables = variables
      }
      await rc.tables.environments.put(params.id, item)
      send(rc.res, 200, { ok: true, item: await rc.services.describeEnvironment(item) })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/environments/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const existing = await rc.tables.environments.get(params.id)
      if (!existing) throw new HttpError(404, `环境不存在：${params.id}`)
      for (const variable of existing.variables) {
        if (variable.secret) {
          const credKey = rc.services.credentialName(params.id, variable.key)
          await rc.ctx.credentials?.unset(credKey).catch((err) => {
            const msg = toErrorMessage(err)
            console.warn(`[dsh-testpilot] 删除环境凭据失败（${params.id}/${variable.key}）:`, redactText(msg) ?? msg)
          })
        }
      }
      await rc.tables.environments.delete?.(params.id)
      send(rc.res, 200, { ok: true })
    },
  }),
])

export async function handleApiEnvironmentRoutes(rc: RouteContext): Promise<boolean> {
  return apiEnvironmentRouter(rc)
}
