/** 审计日志旁路写入与源码/工作区配置助手。 */

import { randomBytes } from 'node:crypto'
import { sourceConfig, type AuditLogRecord } from '../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  nowIso,
  readWorkspaceDirectory,
  repoDir,
  type WorkspaceRegistryLike,
} from '../core/http.js'
import {
  SOURCE_CONFIG_KEY,
  createScopedDomain,
  type Domain,
  type SettingsRow,
  type SourceConfig,
} from '../core/storage.js'

export function createAuditWriter(getDomain: () => Domain | null) {
  return async (
    action: string,
    target: string,
    detail = '',
    workspaceId: string = DEFAULT_PROJECT_ID,
    meta?: { actor?: 'ai' | 'human'; batchId?: string | null; credentialId?: string | null },
  ): Promise<void> => {
    const domain = getDomain()
    if (!domain) return
    try {
      const at = nowIso()
      const id = `AUD-${Date.now()}-${randomBytes(3).toString('hex')}`
      await createScopedDomain(domain, workspaceId)
        .table<AuditLogRecord>('auditlogs')
        .put(id, {
          id,
          at,
          actor: meta?.actor ?? 'human',
          batchId: meta?.batchId ?? null,
          credentialId: meta?.credentialId ?? null,
          action,
          target,
          detail,
        })
    } catch {
      /* 审计是旁路，失败不阻断业务动作 */
    }
  }
}

export function createSourceConfigService(deps: {
  getDomain: () => Domain | null
  workspaceRegistry?: WorkspaceRegistryLike
}) {
  const readSourceConfig = async (): Promise<SourceConfig> => {
    const domain = deps.getDomain()
    if (!domain) return { sourceDir: '', sourceBaseline: '', sourceBaselineAt: '' }
    const row = await domain.table<SettingsRow>('settings').get(SOURCE_CONFIG_KEY)
    const parsed = sourceConfig.safeParse(row?.value ?? {})
    return parsed.success ? parsed.data : { sourceDir: '', sourceBaseline: '', sourceBaselineAt: '' }
  }

  const saveSourceConfig = async (next: SourceConfig): Promise<SourceConfig> => {
    const domain = deps.getDomain()
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    await domain.table<SettingsRow>('settings').put(SOURCE_CONFIG_KEY, { key: SOURCE_CONFIG_KEY, value: next })
    return next
  }

  const resolveSourceDir = async (workspaceId: string): Promise<string> => {
    const config = await readSourceConfig()
    if (config.sourceDir) return config.sourceDir
    if (workspaceId !== DEFAULT_PROJECT_ID && deps.workspaceRegistry?.get) {
      try {
        const workspace = await deps.workspaceRegistry.get(workspaceId)
        const dir = readWorkspaceDirectory(deps.workspaceRegistry, workspace)
        if (dir) return dir
      } catch {
        /* 工作区已移除时回退到插件仓库 */
      }
    }
    return repoDir()
  }

  return { readSourceConfig, saveSourceConfig, resolveSourceDir }
}
