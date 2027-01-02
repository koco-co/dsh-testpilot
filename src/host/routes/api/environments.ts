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

type EnvAccount = NonNullable<Environment['accounts']>[number]
type EnvVariable = Environment['variables'][number]

const isSecretVariable = (variable: { secret?: boolean; type?: string }): boolean =>
  Boolean(variable.secret || variable.type === 'secret')

/** 统一密钥语义：type=secret 与旧 secret=true 等价，并清理互斥的标记。 */
const normalizeVariables = (variables: EnvVariable[]): EnvVariable[] => {
  const seen = new Set<string>()
  return variables.map((variable) => {
    if (seen.has(variable.key)) throw new HttpError(422, `环境变量名重复：${variable.key}`)
    seen.add(variable.key)
    const secret = isSecretVariable(variable)
    const type = secret ? 'secret' : variable.type
    if (type === 'number' && (variable.value.trim() === '' || !Number.isFinite(Number(variable.value)))) {
      throw new HttpError(422, `数字变量 ${variable.key} 的值必须为有效数字`)
    }
    if (type === 'boolean' && variable.value.trim() !== 'true' && variable.value.trim() !== 'false') {
      throw new HttpError(422, `布尔变量 ${variable.key} 的值仅支持 true / false`)
    }
    return {
      ...variable,
      secret,
      ...(type ? { type } : {}),
    }
  })
}

const normalizeAccounts = (accounts: EnvAccount[], variables: EnvVariable[]): NonNullable<Environment['accounts']> => {
  const byKey = new Map(variables.map((variable) => [variable.key, variable]))
  return accounts.map((account, index) => {
    for (const field of ['passwordVariable', 'tokenVariable'] as const) {
      const key = account[field]
      if (!key) continue
      const variable = byKey.get(key)
      if (!variable) throw new HttpError(422, `账号「${account.role}」引用的变量 ${key} 不存在`)
      if (!isSecretVariable(variable)) {
        throw new HttpError(
          422,
          `账号「${account.role}」的 ${field === 'passwordVariable' ? '密码' : '令牌'}变量 ${key} 必须为密钥类型`,
        )
      }
    }
    return { ...account, id: `EA-${index + 1}` }
  })
}

const validateConnectionConfigs = async (
  rc: RouteContext,
  input: Pick<Environment, 'websocket' | 'mqtt'>,
): Promise<void> => {
  const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
  const url = input.websocket?.url?.trim()
  if (url) {
    const parsed = URL.parse(url)
    if (!parsed || (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:')) {
      throw new HttpError(422, 'WebSocket 地址仅支持 ws/wss 协议')
    }
    const check = await checkNetworkTargetUrlStrict(url, wsSec.allowlist)
    if (!check.ok) throw new HttpError(422, check.message, check.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
  }
  const brokerUrl = input.mqtt?.brokerUrl?.trim()
  if (brokerUrl) {
    const parsed = URL.parse(brokerUrl)
    if (!parsed || !['mqtt:', 'mqtts:', 'ws:', 'wss:'].includes(parsed.protocol)) {
      throw new HttpError(422, 'MQTT Broker 地址仅支持 mqtt/mqtts/ws/wss 协议')
    }
    const check = await checkNetworkTargetUrlStrict(brokerUrl, wsSec.allowlist)
    if (!check.ok) throw new HttpError(422, check.message, check.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
  }
}

const clearOtherDefaults = async (
  rc: RouteContext,
  scope: Environment['scope'],
  targetId: string,
  at: string,
): Promise<void> => {
  for (const env of await collect(rc.tables.environments)) {
    if (env.id === targetId || (env.scope ?? 'api') !== scope || !env.isDefault) continue
    await rc.tables.environments.put(env.id, {
      ...env,
      isDefault: false,
      updatedAt: at,
      version: nextVersion(env),
    })
  }
}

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
        const secret = isSecretVariable(item)
        if (secret) {
          await credentials.set(rc.services.credentialName(env.id, item.key), item.value)
          const existing = variables.find((v) => v.key === item.key)
          if (existing) {
            existing.secret = true
            existing.type = 'secret'
            existing.value = ''
          } else variables.push({ key: item.key, value: '', secret: true, type: 'secret' })
        } else {
          const existing = variables.find((v) => v.key === item.key)
          if (existing) {
            existing.value = item.value
            existing.secret = false
            if (existing.type === 'secret') existing.type = item.type ?? 'text'
            else if (item.type) existing.type = item.type
          } else {
            variables.push({
              key: item.key,
              value: item.value,
              secret: false,
              ...(item.type ? { type: item.type === 'secret' ? 'text' : item.type } : {}),
            })
          }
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
      if (!variable || !isSecretVariable(variable)) throw new HttpError(422, `环境变量 ${body.key} 不是密钥变量`)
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
      const normalizedVariables = normalizeVariables(body.variables ?? [])
      const accounts = body.accounts ? normalizeAccounts(body.accounts, normalizedVariables) : undefined
      await validateConnectionConfigs(rc, {
        websocket: body.websocket,
        mqtt: body.mqtt,
      })
      const variables: Environment['variables'] = []
      for (const variable of normalizedVariables) {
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
        ...(accounts !== undefined ? { accounts } : {}),
        ...(body.websocket !== undefined ? { websocket: body.websocket } : {}),
        ...(body.mqtt !== undefined ? { mqtt: body.mqtt } : {}),
        ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {}),
        ...(body.authConfig !== undefined ? { authConfig: body.authConfig } : {}),
        ...(body.defaultDbConnectionId !== undefined ? { defaultDbConnectionId: body.defaultDbConnectionId } : {}),
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(rc.req),
      }
      if (body.isDefault) await clearOtherDefaults(rc, scope, id, at)
      await rc.tables.environments.put(id, item)
      send(rc.res, 201, { ok: true, item: await rc.services.describeEnvironment(item) })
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
      const variablesInput = rawBody.variables !== undefined && input.data.variables
      const candidateVariables = variablesInput ? normalizeVariables(input.data.variables!) : existing.variables
      if (input.data.accounts !== undefined) {
        input.data.accounts = normalizeAccounts(input.data.accounts, candidateVariables)
      } else if (variablesInput && existing.accounts?.length) {
        normalizeAccounts(existing.accounts, candidateVariables)
      }
      if (input.data.websocket !== undefined || input.data.mqtt !== undefined) {
        await validateConnectionConfigs(rc, {
          websocket: input.data.websocket ?? existing.websocket,
          mqtt: input.data.mqtt ?? existing.mqtt,
        })
      }
      const item: Environment = {
        ...existing,
        ...input.data,
        ...(variablesInput ? { variables: candidateVariables } : {}),
        updatedAt: nowIso(),
        version: nextVersion(existing),
      }
      if (input.data.isDefault) await clearOtherDefaults(rc, existing.scope ?? 'api', params.id, item.updatedAt)
      if (rawBody.variables !== undefined && input.data.variables) {
        if (candidateVariables.some((variable) => variable.secret) && !rc.ctx.credentials) {
          throw new HttpError(503, '当前宿主未提供 credentials 服务，无法保存环境密钥')
        }
        const keptSecretKeys = new Set(
          candidateVariables.filter((variable) => variable.secret).map((variable) => variable.key),
        )
        for (const oldVariable of existing.variables) {
          if (isSecretVariable(oldVariable) && !keptSecretKeys.has(oldVariable.key)) {
            await rc.ctx.credentials?.unset(rc.services.credentialName(params.id, oldVariable.key))
          }
        }
        const variables: Environment['variables'] = []
        for (const variable of candidateVariables) {
          if (!variable.secret) {
            variables.push(variable)
            continue
          }
          if (variable.value)
            await rc.ctx.credentials!.set(rc.services.credentialName(params.id, variable.key), variable.value)
          else if (
            !existing.variables.some((oldVariable) => isSecretVariable(oldVariable) && oldVariable.key === variable.key)
          ) {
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
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除测试环境',
    handler: async ({ rc, params }) => {
      const existing = await rc.tables.environments.get(params.id)
      if (!existing) throw new HttpError(404, `环境不存在：${params.id}`)
      if (existing.isDefault) throw new HttpError(422, `默认环境不可删除：${existing.id}，请先将其他环境设为默认`)
      for (const variable of existing.variables) {
        if (isSecretVariable(variable)) {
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
