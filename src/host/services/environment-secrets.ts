/** 环境密钥服务：明文仅保存在 DSH credentials，存储域只存引用与配置状态。 */

import type { Environment } from '../../shared/entities.js'
import { HttpError } from '../core/http.js'
import { CREDENTIAL_PREFIX, credentialRef, type CredentialFacility } from '../core/storage.js'

export interface EnvironmentSecretsService {
  credentialName: (environmentId: string, key: string) => string
  describeEnvironment: (env: Environment) => Promise<Environment>
  resolveEnvironment: (env: Environment) => Promise<Environment>
}

/** 兼容旧的 secret 布尔字段与新的 type=secret 变量类型。 */
export const isSecretEnvironmentVariable = (variable: { secret?: boolean; type?: string }): boolean =>
  Boolean(variable.secret || variable.type === 'secret')

export function createEnvironmentSecretsService(deps: { credentials?: CredentialFacility }): EnvironmentSecretsService {
  const credentialName = (environmentId: string, key: string): string =>
    credentialRef(CREDENTIAL_PREFIX, environmentId, key)

  const describeEnvironment = async (env: Environment): Promise<Environment> => {
    if (!env.variables.some((item) => isSecretEnvironmentVariable(item))) return env
    const variables: Environment['variables'] = []
    for (const item of env.variables) {
      if (!isSecretEnvironmentVariable(item)) {
        variables.push(item)
        continue
      }
      // 只回传「是否已配置」这一个事实，绝不透出凭据内容（含 DSH 返回的 masked 前缀）。
      let configured: boolean
      try {
        const info = await deps.credentials?.describe(credentialName(env.id, item.key))
        configured = Boolean(info?.configured)
      } catch {
        configured = false
      }
      variables.push({
        ...item,
        value: '',
        ...(configured ? { masked: '已配置' } : {}),
      } as Environment['variables'][number])
    }
    return { ...env, variables }
  }

  const resolveEnvironment = async (env: Environment): Promise<Environment> => {
    if (!env.variables.some((item) => isSecretEnvironmentVariable(item))) return env
    if (!deps.credentials) throw new HttpError(503, '当前宿主未提供 credentials 服务，无法解析环境密钥')
    const variables: Environment['variables'] = []
    for (const item of env.variables) {
      if (!isSecretEnvironmentVariable(item)) {
        variables.push(item)
        continue
      }
      const resolved = await deps.credentials.resolve(credentialName(env.id, item.key))
      if (!resolved || !resolved.value) {
        throw new HttpError(422, `环境变量 ${item.key} 的密钥未配置（环境 ${env.id}）`)
      }
      variables.push({ ...item, value: resolved.value })
    }
    return { ...env, variables }
  }

  return { credentialName, describeEnvironment, resolveEnvironment }
}
