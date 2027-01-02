/** Host 路由子模块：数据备份、快照与原子恢复 */
import { type Run, REGISTERED_WORKSPACES_KEY, workspaceSecurityConfigSchema } from '../../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  nowIso,
  readJson,
  readWorkspaceDirectory,
  saveWorkspaceSecurityConfig,
  send,
  unwrapSettingValue,
} from '../../core/http.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { collect, createScopedDomain, ensureDefaultProject, resetCounterState } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { domainSpec } from '../../domain.js'
import {
  GLOBAL_BACKUP_TABLES,
  LOOSE_BACKUP_PREFIX_BY_TABLE,
  STRICT_BACKUP_PREFIX_BY_TABLE,
} from '../../core/entity-registry.js'
import { redactSessionId } from '../../../shared/redact.js'
import { sanitizeRun } from '../../redact.js'
import { artifactsRoot } from '../../web.js'
import { toErrorMessage } from '../../../shared/utils.js'

// smoke/projects/settings 为全局未分工作区表，由 entity-registry 派生。
const PROTECTED_SETTING_KEYS = new Set([
  'workspace-registry',
  'runs-config',
  'global-security-limits',
  'legacy-default-workspace-map',
])
const isExcludedSecuritySettingKey = (key: string): boolean =>
  key.startsWith('security:') ||
  key.startsWith('security-') ||
  key.startsWith('cred:') ||
  key.startsWith('cred-') || // 硬凭证记录（cred-<id>）：ID 等同短期授权，绝不随备份导出/恢复
  key.startsWith('app_profile:') ||
  key.startsWith('app_profile-') ||
  PROTECTED_SETTING_KEYS.has(key)

const computeBackupChecksum = (tables: Record<string, Record<string, unknown>>): string => {
  const sorted: Record<string, Record<string, unknown>> = {}
  for (const name of Object.keys(tables).sort()) {
    const inner: Record<string, unknown> = {}
    const rows = tables[name] ?? {}
    for (const k of Object.keys(rows).sort()) inner[k] = rows[k]
    sorted[name] = inner
  }
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex')
}

const dispatchBackupRoutes = createRouter([
  /* ---------------- 项目设置与数据（v1.3）：备份 / 恢复（#153 原子化、Zod 校验、恢复前快照） ---------------- */

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/backup',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, activeProjectId, store } = rc
      const tables: Record<string, Record<string, unknown>> = {}
      const counts: Record<string, number> = {}
      for (const name of Object.keys(domainSpec.tables)) {
        const rows: Record<string, unknown> = {}
        let count = 0
        if (name === 'runs') {
          for await (const [key, value] of store.table<Run>('runs').entries()) {
            rows[key] = sanitizeRun(value)
            count += 1
          }
        } else {
          const table = store.table<Record<string, unknown>>(name)
          for await (const [key, value] of table.entries()) {
            if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
            if (name === 'aiinvocations' && value && typeof value === 'object') {
              const rec = value as Record<string, unknown>
              rows[key] = { ...rec, sessionId: redactSessionId(typeof rec.sessionId === 'string' ? rec.sessionId : '') }
            } else {
              rows[key] = value
            }
            count += 1
          }
        }
        tables[name] = rows
        counts[name] = count
      }
      const checksum = computeBackupChecksum(tables)
      const payload = {
        ok: true,
        exportedAt: nowIso(),
        formatVersion: 1,
        workspaceId: activeProjectId,
        counts,
        checksum,
        tables,
      }
      const byteSize = Buffer.byteLength(JSON.stringify(payload), 'utf8')
      if (byteSize > 200 * 1024 * 1024) {
        throw new HttpError(422, '手动备份体积超过 200 MB 上限，请先清理历史大体积运行记录后再导出')
      }
      send(res, 200, payload)
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/backup/snapshots/:name',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const rawName = params.name
      if (!/^snapshot-[A-Za-z0-9_-]+\.json$/.test(rawName)) {
        throw new HttpError(422, '快照文件名不合法')
      }
      const snapshotFile = join(artifactsRoot(), 'backups', rawName)
      let text: string
      try {
        text = await readFile(snapshotFile, 'utf8')
      } catch {
        throw new HttpError(404, `快照不存在：${rawName}`)
      }
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${rawName}"`,
      })
      res.end(text)
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/backup/restore',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId, domain, store } = rc
      const { writeAudit } = rc.services
      const startedAtMs = Date.now()
      const body = (await readJson(req, 200 * 1024 * 1024)) as {
        backup?: unknown
        confirm?: unknown
        restoreGlobal?: unknown
        mode?: unknown
      }
      if (body.confirm !== 'RESTORE') throw new HttpError(400, '恢复备份需要输入 RESTORE 确认')
      const modeInput = body.mode === undefined ? 'overwrite' : body.mode
      if (modeInput !== 'overwrite' && modeInput !== 'new_workspace') {
        throw new HttpError(
          422,
          '不支持的恢复方式：仅支持 overwrite（覆盖当前工作区）或 new_workspace（导入到新建工作区）',
        )
      }
      const mode: 'overwrite' | 'new_workspace' = modeInput
      const backup = body.backup as
        { formatVersion?: unknown; checksum?: unknown; tables?: Record<string, unknown> } | undefined
      if (
        !backup ||
        typeof backup !== 'object' ||
        !backup.tables ||
        typeof backup.tables !== 'object' ||
        Array.isArray(backup.tables)
      ) {
        throw new HttpError(422, '备份数据格式不正确：缺少 tables')
      }
      if (backup.formatVersion !== undefined && backup.formatVersion !== 1) {
        throw new HttpError(422, `不支持的备份格式版本：${String(backup.formatVersion)}`)
      }
      const known = new Set(Object.keys(domainSpec.tables))
      for (const name of Object.keys(backup.tables)) {
        if (!known.has(name)) throw new HttpError(422, `备份包含未知数据表：${name}`)
      }

      // 1. 全量只读校验（Zod schema + 校验和），任何异常在写入前拒绝
      const normalizedTables: Record<string, Record<string, unknown>> = {}
      for (const name of Object.keys(domainSpec.tables)) {
        const rawRows = backup.tables[name]
        if (rawRows === undefined) continue
        if (!rawRows || typeof rawRows !== 'object' || Array.isArray(rawRows)) {
          throw new HttpError(422, `备份表 ${name} 格式不正确：应为键值对象`)
        }
        const rows = rawRows as Record<string, unknown>
        const tableSpec = (
          domainSpec.tables as Record<
            string,
            {
              valueSchema?: {
                safeParse: (v: unknown) => {
                  success: boolean
                  error?: { issues?: Array<{ message?: string; path?: Array<string | number> }> }
                }
              }
            }
          >
        )[name]
        const validatedRows: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(rows)) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new HttpError(422, `备份表 ${name} 的记录 ${key} 不是对象`)
          }
          if (tableSpec?.valueSchema) {
            const parsed = tableSpec.valueSchema.safeParse(value)
            if (!parsed.success) {
              const firstIssue = parsed.error?.issues?.[0]
              const fieldPath = firstIssue?.path?.length ? `(${firstIssue.path.join('.')}) ` : ''
              throw new HttpError(
                422,
                `备份表 ${name} 的记录 ${key} 校验失败：${fieldPath}${firstIssue?.message ?? 'schema 不匹配'}`,
              )
            }
          }
          validatedRows[key] = value
        }
        normalizedTables[name] = validatedRows
      }
      if (typeof backup.checksum === 'string' && backup.checksum) {
        const fullInputTables: Record<string, Record<string, unknown>> = {}
        for (const name of Object.keys(domainSpec.tables)) {
          fullInputTables[name] = normalizedTables[name] ?? {}
        }
        const actualChecksum = computeBackupChecksum(fullInputTables)
        if (actualChecksum !== backup.checksum) {
          // 兼容旧版本自动快照：旧快照的 checksum 仅按其内 43 张工作区表计算（缺全局表）。
          // 保留该历史格式的校验回退；手动备份始终包含全部表，两种算法结果一致。
          const providedChecksum = computeBackupChecksum(
            Object.fromEntries(Object.keys(normalizedTables).map((name) => [name, normalizedTables[name] ?? {}])),
          )
          if (providedChecksum !== backup.checksum) {
            throw new HttpError(422, '备份校验和（checksum）不匹配，文件可能已损坏或被篡改')
          }
        }
      }

      // 2. 确定恢复范围：默认仅恢复当前工作区实体表，全局表需显式 restoreGlobal === true。
      //    new_workspace 只导入实体数据到全新工作区，不复制 projects/settings/smoke 等全局表。
      const restoreGlobal = mode === 'overwrite' && body.restoreGlobal === true
      const targetTableNames = Object.keys(domainSpec.tables).filter(
        (name) => restoreGlobal || !GLOBAL_BACKUP_TABLES.has(name),
      )

      let newWorkspace: { workspaceId: string; title: string; path: string } | null = null
      let restoreProjectId = activeProjectId
      let targetStore = store
      if (mode === 'new_workspace') {
        const registry = rc.ctx.workspaceRegistry
        if (!registry || typeof registry.create !== 'function') {
          throw new HttpError(
            503,
            '当前宿主未提供工作区注册能力，无法自动新建工作区；请先手动创建一个空白 DSH 工作区，到该工作区后用「覆盖当前工作区」导入。',
          )
        }
        const dir = join(
          artifactsRoot(),
          'imported-workspaces',
          `imported-${Date.now()}-${randomBytes(3).toString('hex')}`,
        )
        await mkdir(dir, { recursive: true, mode: 0o700 })
        // 标题用于用户识别工作区，按宿主本地时间展示；UTC 会让东八区用户看到早 8 小时的时间。
        const createdNow = new Date()
        const localStamp = `${createdNow.getFullYear()}-${String(createdNow.getMonth() + 1).padStart(2, '0')}-${String(createdNow.getDate()).padStart(2, '0')} ${String(createdNow.getHours()).padStart(2, '0')}:${String(createdNow.getMinutes()).padStart(2, '0')}`
        const defaultTitle = `导入备份 · ${localStamp}`
        let created:
          { id?: string; title?: string; path?: string; name?: string; defaultEnvironmentId?: string } | undefined
        try {
          created = await registry.create(dir, defaultTitle)
        } catch (error) {
          await rm(dir, { recursive: true, force: true }).catch(() => undefined)
          throw new HttpError(500, `自动新建工作区失败：${toErrorMessage(error)}`)
        }
        const newId = typeof created?.id === 'string' ? created.id.trim() : ''
        if (!newId) {
          await rm(dir, { recursive: true, force: true }).catch(() => undefined)
          throw new HttpError(500, '自动新建工作区失败：宿主未返回工作区 ID，本次未导入任何数据')
        }
        if (newId === activeProjectId)
          throw new HttpError(500, '自动新建工作区失败：宿主返回了当前工作区 ID，本次未导入任何数据')
        // 宿主复用的工作区若已有业务数据则拒绝，避免把新工作区当覆盖目标。
        for (const name of targetTableNames) {
          for await (const [key, value] of domain.table<Record<string, unknown>>(name).entries()) {
            if (!value || typeof value !== 'object' || Array.isArray(value)) continue
            const rawPid = (value as { projectId?: unknown }).projectId
            const effectivePid = typeof rawPid === 'string' && rawPid.trim() ? rawPid.trim() : DEFAULT_PROJECT_ID
            if (effectivePid === newId)
              throw new HttpError(
                409,
                `导入中止：新建工作区 ${newId} 中已存在业务记录（${name}/${key}），未写入任何数据`,
              )
          }
        }
        const createdTitle =
          typeof created?.title === 'string' && created.title.trim()
            ? created.title.trim()
            : typeof created?.name === 'string' && created.name.trim()
              ? created.name.trim()
              : defaultTitle
        const createdPath = readWorkspaceDirectory(registry, created)
        newWorkspace = { workspaceId: newId, title: createdTitle, path: createdPath ?? dir }
        restoreProjectId = newId
        targetStore = createScopedDomain(domain, newId)
      } else if (!restoreGlobal) {
        // 2.5 跨工作区编号冲突预检（覆盖当前工作区）：实体主键在存储层全局共享，直接导入会把源工作区同编号记录改写归属。
        // 为避免静默覆盖其它工作区数据，恢复前发现任何归属不同的同键记录即整体拒绝、不写入任何数据。
        const crossWorkspaceConflicts: string[] = []
        for (const name of targetTableNames) {
          const rawTable = domain.table<Record<string, unknown>>(name)
          for (const key of Object.keys(normalizedTables[name] ?? {})) {
            const existing = await rawTable.get(key)
            if (!existing || typeof existing !== 'object' || Array.isArray(existing)) continue
            const rawPid = (existing as { projectId?: unknown }).projectId
            const existingPid = typeof rawPid === 'string' && rawPid.trim() ? rawPid.trim() : DEFAULT_PROJECT_ID
            if (existingPid !== activeProjectId) {
              crossWorkspaceConflicts.push(`${name}/${key}`)
              if (crossWorkspaceConflicts.length >= 3) break
            }
          }
          if (crossWorkspaceConflicts.length >= 3) break
        }
        if (crossWorkspaceConflicts.length > 0) {
          throw new HttpError(
            409,
            `恢复中止：备份中的编号与其它工作区已有记录冲突（${crossWorkspaceConflicts.join('、')} 等）。为避免覆盖其它工作区数据，本次未写入任何记录；请改选「导入到新建空白工作区」自动分配新编号，或改选「覆盖当前工作区」恢复本工作区自己的备份。`,
          )
        }
      }

      // 3. 覆盖恢复前自动生成当前数据快照（内存 + 落盘）；新建空白工作区无需快照。
      const snapshotTables: Record<string, Record<string, unknown>> = {}
      let snapshotName = ''
      let snapshotPath = ''
      if (mode === 'overwrite') {
        for (const name of targetTableNames) {
          const table = store.table<Record<string, unknown>>(name)
          const rows: Record<string, unknown> = {}
          for await (const [key, value] of table.entries()) rows[key] = value as Record<string, unknown>
          snapshotTables[name] = rows
        }
        snapshotName = `snapshot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
        const backupsDir = join(artifactsRoot(), 'backups')
        snapshotPath = join(backupsDir, snapshotName)
        await mkdir(backupsDir, { recursive: true, mode: 0o700 })
        // 快照与手动备份共用恢复入口：校验和必须覆盖 domainSpec 的全部表（全局表补空对象），
        // 否则下载的快照会因缺少 projects/settings 而在恢复时被误判为「校验和不匹配」。
        const snapshotChecksumTables: Record<string, Record<string, unknown>> = {}
        for (const name of Object.keys(domainSpec.tables)) snapshotChecksumTables[name] = snapshotTables[name] ?? {}
        await writeFile(
          snapshotPath,
          JSON.stringify(
            {
              formatVersion: 1,
              exportedAt: nowIso(),
              workspaceId: activeProjectId,
              checksum: computeBackupChecksum(snapshotChecksumTables),
              tables: snapshotTables,
            },
            null,
            2,
          ),
          { encoding: 'utf8', mode: 0o600 },
        )
      }

      // 4. 新建工作区导入：确定性重映射实体主键及全部引用，避免与源/其它工作区已有编号冲突。
      let tableRowsByName: Record<string, Record<string, unknown>> = normalizedTables
      if (newWorkspace) {
        const strictPrefixByTable: Record<string, string> = STRICT_BACKUP_PREFIX_BY_TABLE
        const loosePrefixByTable: Record<string, string> = LOOSE_BACKUP_PREFIX_BY_TABLE
        const strictPrefixes = new Set(Object.values(strictPrefixByTable))
        const rawKeys = new Set<string>()
        const maxByPrefix = new Map<string, number>()
        for (const name of Object.keys(domainSpec.tables)) {
          for await (const [key] of domain.table<Record<string, unknown>>(name).entries()) {
            rawKeys.add(key)
            const parts = /^([A-Z]+)-(\d+)$/.exec(key)
            if (parts && strictPrefixes.has(parts[1]))
              maxByPrefix.set(parts[1], Math.max(maxByPrefix.get(parts[1]) ?? 0, Number(parts[2])))
          }
        }
        const tokenMap = new Map<string, string>()
        const oldWorkspaceId =
          typeof (backup as { workspaceId?: unknown }).workspaceId === 'string'
            ? String((backup as { workspaceId?: unknown }).workspaceId).trim()
            : ''
        if (oldWorkspaceId && oldWorkspaceId !== restoreProjectId) tokenMap.set(oldWorkspaceId, restoreProjectId)
        for (const name of targetTableNames) {
          for (const row of Object.values(normalizedTables[name] ?? {})) {
            if (!row || typeof row !== 'object' || Array.isArray(row)) continue
            const pid = (row as { projectId?: unknown }).projectId
            if (typeof pid === 'string' && pid.trim() && pid.trim() !== restoreProjectId)
              tokenMap.set(pid.trim(), restoreProjectId)
          }
        }
        const usedKeys = new Set<string>()
        for (const name of targetTableNames) {
          const prefix = strictPrefixByTable[name]
          if (!prefix) continue
          const oldKeys = Object.keys(normalizedTables[name] ?? {})
            .filter((key) => new RegExp(`^${prefix}-\\d+$`).test(key))
            .sort((a, b) => Number(a.slice(prefix.length + 1)) - Number(b.slice(prefix.length + 1)))
          for (const oldKey of oldKeys) {
            let n = (maxByPrefix.get(prefix) ?? 0) + 1
            let candidate = `${prefix}-${String(n).padStart(3, '0')}`
            while (rawKeys.has(candidate) || usedKeys.has(candidate) || tokenMap.has(candidate)) {
              n += 1
              candidate = `${prefix}-${String(n).padStart(3, '0')}`
            }
            maxByPrefix.set(prefix, n)
            usedKeys.add(candidate)
            tokenMap.set(oldKey, candidate)
          }
        }
        const hashToken = (oldKey: string, prefix: string): string => {
          for (let salt = 0; salt < 64; salt += 1) {
            const candidate = `${prefix}-${createHash('sha256').update(`${oldKey}#${salt}`).digest('hex').slice(0, 8).toUpperCase()}`
            if (!rawKeys.has(candidate) && !usedKeys.has(candidate) && !tokenMap.has(candidate)) return candidate
          }
          throw new HttpError(500, `无法为备份记录 ${oldKey} 生成唯一编号，本次未写入任何数据，请稍后重试`)
        }
        for (const name of targetTableNames) {
          if (strictPrefixByTable[name] || name === 'interfacecontractsnapshots') continue
          const prefix = loosePrefixByTable[name] ?? 'REF'
          for (const oldKey of Object.keys(normalizedTables[name] ?? {})) {
            if (tokenMap.has(oldKey)) continue
            const candidate = hashToken(oldKey, prefix)
            usedKeys.add(candidate)
            tokenMap.set(oldKey, candidate)
          }
        }
        const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const buildReplacer = (): ((text: string) => string) => {
          const ordered = Array.from(tokenMap.entries()).sort((a, b) => b[0].length - a[0].length)
          const pattern =
            ordered.length > 0 ? new RegExp(ordered.map(([token]) => escapeRegExp(token)).join('|'), 'g') : null
          return (text: string) =>
            pattern ? text.replace(pattern, (matched) => tokenMap.get(matched) ?? matched) : text
        }
        let replaceTokens = buildReplacer()
        // 合同快照使用「合同来源-接口」组合键，先整体替换再补映射；无法映射时退回安全哈希键。
        for (const oldKey of Object.keys(normalizedTables['interfacecontractsnapshots'] ?? {})) {
          let mappedKey = replaceTokens(oldKey)
          if (mappedKey === oldKey) mappedKey = hashToken(oldKey, 'SNAP')
          tokenMap.set(oldKey, mappedKey)
          usedKeys.add(mappedKey)
        }
        replaceTokens = buildReplacer()
        const transformValue = (input: unknown): unknown => {
          if (typeof input === 'string') return replaceTokens(input)
          if (Array.isArray(input)) return input.map(transformValue)
          if (input && typeof input === 'object') {
            const output: Record<string, unknown> = {}
            for (const [key, value] of Object.entries(input as Record<string, unknown>))
              output[replaceTokens(key)] = transformValue(value)
            return output
          }
          return input
        }
        const remappedTables: Record<string, Record<string, unknown>> = {}
        for (const name of targetTableNames) {
          const remappedRows: Record<string, unknown> = {}
          for (const [oldKey, rawValue] of Object.entries(normalizedTables[name] ?? {})) {
            const newKey = tokenMap.get(oldKey) ?? replaceTokens(oldKey)
            const value = transformValue(rawValue) as Record<string, unknown>
            value.id = newKey
            remappedRows[newKey] = value
          }
          remappedTables[name] = remappedRows
        }
        tableRowsByName = remappedTables
      }

      // 4. 逐表写入，中途任何失败自动从内存快照完整回滚
      const counts: Record<string, number> = {}
      const touchedTables: string[] = []
      try {
        for (const name of targetTableNames) {
          touchedTables.push(name)
          const table = targetStore.table<Record<string, unknown>>(name)
          const rows = tableRowsByName[name] ?? {}
          if (name !== 'auditlogs') {
            const keys: string[] = []
            for await (const [key] of table.entries()) keys.push(key)
            for (const key of keys) {
              if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
              await table.delete?.(key)
            }
          }
          let written = 0
          for (const [key, value] of Object.entries(rows)) {
            if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
            let nextVal = value as Record<string, unknown>
            if (name === 'plans' || name === 'perfplans') {
              nextVal = { ...nextVal, enabled: false, paused: true, status: 'paused', authCredentialId: null }
            }
            await table.put(key, nextVal)
            written += 1
          }
          counts[name] = written
        }
        if (mode === 'new_workspace') {
          await saveWorkspaceSecurityConfig(domain, restoreProjectId, workspaceSecurityConfigSchema.parse({}))
        }
        await ensureDefaultProject(domain)
      } catch (error) {
        for (const name of touchedTables) {
          try {
            const table = targetStore.table<Record<string, unknown>>(name)
            const currentKeys: string[] = []
            for await (const [key] of table.entries()) currentKeys.push(key)
            for (const key of currentKeys) {
              if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
              await table.delete?.(key)
            }
            for (const [key, value] of Object.entries(snapshotTables[name] ?? {})) {
              if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
              await table.put(key, value as Record<string, unknown>)
            }
          } catch {
            // 尽量回滚全部已触及表
          }
        }
        await writeAudit(
          'backup.restore_failed',
          activeProjectId,
          `恢复失败已回滚，耗时=${Date.now() - startedAtMs}ms，快照=${snapshotName || '无（新建工作区）'}`,
        ).catch(() => undefined)
        throw error
      }

      // 4.1 覆盖恢复：所有计划一律暂停、清空 authCredentialId 之后，再作废当前工作区的全部计划授权凭证，
      // 避免旧凭证被重新挂回已暂停计划直接启用；凭证本身也不会进入备份。
      // 新建工作区导入不触碰源工作区的计划与凭证，恢复后的计划也不带 authCredentialId。
      if (mode === 'overwrite') {
        for await (const [key, raw] of domain.table<Record<string, unknown>>('settings').entries()) {
          if (!(key.startsWith('cred-') || key.startsWith('cred:'))) continue
          const cred = unwrapSettingValue<{
            id?: string
            kind?: string
            projectId?: string
            revokedAt?: string | null
          }>(raw)
          if (!cred || cred.kind !== 'l2_plan_auth') continue
          if (cred.projectId && cred.projectId !== activeProjectId) continue
          if (cred.revokedAt) continue
          await domain
            .table<Record<string, unknown>>('settings')
            .put(key, { key, value: { ...cred, revokedAt: nowIso() } })
        }
      }

      const missingCredentials: Array<{ kind: 'environment' | 'db'; id: string; name: string }> = []
      for (const env of await collect(
        targetStore.table<{ id: string; name: string; variables: Array<{ secret?: boolean }> }>('environments'),
      )) {
        if (env.variables.some((v) => v.secret)) {
          missingCredentials.push({ kind: 'environment', id: env.id, name: env.name })
        }
      }
      for (const db of await collect(
        targetStore.table<{ id: string; name: string; passwordCredentialKey?: string }>('dbconnections'),
      )) {
        if (db.passwordCredentialKey) {
          missingCredentials.push({ kind: 'db', id: db.id, name: db.name })
        }
      }
      const totalWritten = Object.values(counts).reduce((a, b) => a + b, 0)
      if (newWorkspace) {
        // 把新工作区并入登记清单：若清单尚未初始化，至少保留当前工作区（默认演示工作区除外）与新工作区。
        try {
          const settingsTbl = domain.table<Record<string, unknown>>('settings')
          const rawRegistry = await settingsTbl.get(REGISTERED_WORKSPACES_KEY)
          const registryValue = unwrapSettingValue<{ workspaceIds?: unknown }>(rawRegistry)
          const workspaceIds = Array.isArray(registryValue?.workspaceIds)
            ? registryValue!.workspaceIds.filter((item): item is string => typeof item === 'string')
            : []
          if (workspaceIds.length === 0 && activeProjectId !== DEFAULT_PROJECT_ID) workspaceIds.push(activeProjectId)
          if (!workspaceIds.includes(newWorkspace.workspaceId)) workspaceIds.push(newWorkspace.workspaceId)
          await settingsTbl.put(REGISTERED_WORKSPACES_KEY, {
            key: REGISTERED_WORKSPACES_KEY,
            value: { workspaceIds: Array.from(new Set(workspaceIds)), updatedAt: nowIso() },
          })
        } catch {
          // 登记清单落库失败不阻断导入：前端收到 newWorkspace 后会再做一次幂等登记。
        }
      }
      await writeAudit(
        'backup.restore',
        restoreProjectId,
        `恢复表=${targetTableNames.length} 记录=${totalWritten} 耗时=${Date.now() - startedAtMs}ms${snapshotName ? ` 快照=${snapshotName}` : ` 导入至新工作区=${restoreProjectId}`}`,
        restoreProjectId,
      ).catch(() => undefined)
      send(res, 200, {
        ok: true,
        restoredAt: nowIso(),
        counts,
        ...(snapshotName
          ? { snapshotName, snapshotPath, snapshotDownloadUrl: `/tp/api/backup/snapshots/${snapshotName}` }
          : {}),
        plansPaused: true,
        missingCredentials,
        ...(newWorkspace ? { newWorkspace } : {}),
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/backup/reset-all',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '清空插件全部历史测试数据',
    handler: async ({ rc }) => {
      const { req, res, domain, ctx } = rc
      const body = (await readJson(req)) as { confirm?: unknown; preserveWorkspaceSetup?: unknown }
      if (body.confirm !== 'RESET_ALL_PLUGIN_DATA') {
        throw new HttpError(400, '清空插件全部历史测试数据需要传入 confirm="RESET_ALL_PLUGIN_DATA"')
      }
      const preserveWorkspaceSetup = body.preserveWorkspaceSetup !== false

      // 1. 仅收集本插件引用且以 TESTPILOT_ 开头的凭据键，经宿主 credentials.unset 清理。
      const credentialKeys = new Set<string>()
      const collectKey = (k: unknown) => {
        if (typeof k === 'string' && k.startsWith('TESTPILOT_')) credentialKeys.add(k)
      }
      for await (const [, env] of domain
        .table<{ id?: string; variables?: Array<{ key?: string; credentialKey?: string; secret?: boolean }> }>(
          'environments',
        )
        .entries()) {
        for (const v of env?.variables ?? []) {
          collectKey(v?.credentialKey)
          if (v?.secret && env?.id && v?.key) collectKey(`TESTPILOT_${env.id}_${v.key}`)
        }
      }
      for await (const [, db] of domain
        .table<{ id?: string; passwordCredentialKey?: string }>('dbconnections')
        .entries()) {
        collectKey(db?.passwordCredentialKey)
        if (db?.id) collectKey(`TESTPILOT_DB_${db.id}`)
      }
      for await (const [, coll] of domain.table<Record<string, unknown>>('perfcollectors').entries()) {
        if (!coll || typeof coll !== 'object') continue
        for (const v of Object.values(coll)) collectKey(v)
      }
      for await (const [k, raw] of domain.table<Record<string, unknown>>('settings').entries()) {
        if (!(k.startsWith('app_profile:') || k.startsWith('app_profile-'))) continue
        const prof = unwrapSettingValue<Record<string, unknown>>(raw)
        if (!prof || typeof prof !== 'object') continue
        for (const v of Object.values(prof)) collectKey(v)
      }
      let unsetCredentialCount = 0
      if (ctx.credentials && typeof ctx.credentials.unset === 'function') {
        for (const ref of credentialKeys) {
          try {
            await ctx.credentials.unset(ref)
            unsetCredentialCount += 1
          } catch {
            // 未配置或已被宿主移除时忽略
          }
        }
      }

      // 2. 清空存储域全部表（可选保留工作区登记、旧默认工作区映射及工作区域名白名单）。
      const clearedTables: Record<string, number> = {}
      let clearedRecords = 0
      for (const name of Object.keys(domainSpec.tables)) {
        const table = domain.table<Record<string, unknown>>(name)
        const keys: string[] = []
        for await (const [key] of table.entries()) keys.push(key)
        let deleted = 0
        for (const key of keys) {
          if (name === 'settings' && preserveWorkspaceSetup) {
            if (key === REGISTERED_WORKSPACES_KEY || key === 'legacy-default-workspace-map') continue
            if (key.startsWith('security:') || key.startsWith('security-')) {
              const raw = await table.get(key)
              const cfg = unwrapSettingValue<Record<string, unknown>>(raw)
              if (cfg && typeof cfg === 'object') {
                const kept = {
                  ...cfg,
                  customRedactRules: [],
                }
                await table.put(key, { key, value: kept })
              }
              continue
            }
          }
          await table.delete?.(key)
          deleted += 1
        }
        clearedTables[name] = deleted
        clearedRecords += deleted
      }

      // 3. 归零全局编号计数器并重建初始 PROJ-001。
      await resetCounterState()
      await ensureDefaultProject(domain)

      send(res, 200, {
        ok: true,
        resetAt: nowIso(),
        preserveWorkspaceSetup,
        clearedRecords,
        clearedTables,
        scannedCredentialKeys: credentialKeys.size,
        unsetCredentialCount,
      })
    },
  }),
])

export async function handleBackupRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchBackupRoutes(rc)
}
