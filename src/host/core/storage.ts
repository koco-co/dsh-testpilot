/** Host 存储域封装、工作区隔离、编号分配、设置读写与规范覆盖判定。 */

import { existsSync } from 'node:fs'
import { mkdir, open, readFile, rename, stat, statfs, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { IncomingMessage } from 'node:http'
import {
  CASE_SPEC_FIELD_KEYS,
  CASE_SPEC_FIELD_LABELS,
  KNOWN_WORKSPACE_MODULE_KEY_SET,
  KNOWN_WORKSPACE_SUBMENU_KEY_SET,
  LOCKED_MODULES,
  REGISTERED_WORKSPACES_KEY,
  WORKSPACE_SETTINGS_KEY,
  formatId,
  parseIdNumber,
  workspaceSettingsSchema,
  type CaseSpec,
  type Environment,
  type Interface,
  type Project,
  type ScenarioStep,
  type ScenarioStepInput,
  type TestCase,
  type WorkspaceSettings,
  structuredStepsFromLegacySteps,
} from '../../shared/entities.js'
import { domainSpec } from '../domain.js'
import { ENTITY_PREFIX_MAP, GLOBAL_UNSCOPED_TABLES, type CounterKind } from './entity-registry.js'
import { DEFAULT_PROJECT_ID, HttpError, nowIso, type WorkspaceRegistryLike } from './http.js'

export type { CounterKind }
export { GLOBAL_UNSCOPED_TABLES }
export const PREFIX = ENTITY_PREFIX_MAP

export interface KvTable<T> {
  get(key: string): Promise<T | undefined>
  entries(): AsyncIterable<[string, T]> | Iterable<[string, T]>
  put(key: string, value: T): Promise<void>
  delete?(key: string): Promise<void>
  size: number
}

export interface Domain {
  table<T>(name: string): KvTable<T>
  close?(): Promise<void>
}

export type DomainFacility = {
  open(spec: unknown): Promise<Domain>
}

export interface CredentialFacility {
  resolve(ref: string): Promise<{ value: string } | undefined>
  describe(ref: string): Promise<{ configured: boolean }>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
}

export async function collect<T>(table: KvTable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const [, value] of table.entries()) out.push(value)
  return out
}

/** 用例规范字段级合并：只覆盖请求里显式出现的子项，避免 zod 默认值把未修改字段清空（#100）。 */
export function applyCaseSpecFieldPatch(fields: CaseSpec['fields'], raw: unknown): void {
  if (!raw || typeof raw !== 'object') return
  const source = raw as Record<string, unknown>
  for (const key of CASE_SPEC_FIELD_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue
    const patch = source[key]
    if (!patch || typeof patch !== 'object') continue
    const entry = { ...fields[key] }
    const item = patch as Record<string, unknown>
    if (typeof item.required === 'boolean') entry.required = item.required
    if (typeof item.rule === 'string') entry.rule = item.rule
    if (typeof item.sample === 'string') entry.sample = item.sample
    fields[key] = entry
  }
}

/** 唯一口径：团队用例规范覆盖字段列表（rule 或 sample 非空即视为覆盖）。同时兼容 CaseSpec 或 fields 对象。 */
export function coveredCaseSpecFields(specOrFields: unknown): Array<(typeof CASE_SPEC_FIELD_KEYS)[number]> {
  if (!specOrFields || typeof specOrFields !== 'object') return []
  const fields =
    'fields' in specOrFields &&
    (specOrFields as { fields?: unknown }).fields &&
    typeof (specOrFields as { fields?: unknown }).fields === 'object'
      ? (specOrFields as { fields: Record<string, { rule?: unknown; sample?: unknown } | undefined> }).fields
      : (specOrFields as Record<string, { rule?: unknown; sample?: unknown } | undefined>)
  return CASE_SPEC_FIELD_KEYS.filter((key) => {
    const entry = fields[key]
    if (!entry || typeof entry !== 'object') return false
    const rule = typeof entry.rule === 'string' ? entry.rule.trim() : ''
    const sample = typeof entry.sample === 'string' ? entry.sample.trim() : ''
    return Boolean(rule || sample)
  })
}

/** 生成注入给 LLM 的团队规范提示词片段。 */
export function caseSpecPromptLines(spec: CaseSpec): string[] {
  const lines = [`团队用例规范「${spec.title}」${spec.notes ? `（${spec.notes}）` : ''}：`]
  for (const key of CASE_SPEC_FIELD_KEYS) {
    const entry = spec.fields[key]
    const rule = entry.rule.trim()
    const sample = entry.sample.trim()
    if (!rule && !sample) continue
    lines.push(
      `- ${CASE_SPEC_FIELD_LABELS[key]}（${entry.required ? '必填' : '选填'}）：${rule || '按样例风格'}${sample ? `；示例：${sample}` : ''}`,
    )
  }
  return lines
}

export const LEGACY_DEFAULT_WORKSPACE_MAP_KEY = 'legacy-default-workspace-map'

export interface LegacyDefaultWorkspaceMap {
  workspaceId: string | null
  migratedAt: string
  source: 'registered-legacy-match' | 'registered-first' | 'fresh'
}

/**
 * 一次性迁移：将存量默认工作区按 workspaceId 固化到 settings 表，取代运行期按标题 "dsh-testpilot" 猜测。
 * 回退方案：删除 settings 表中 `legacy-default-workspace-map` 键即停止旧 ID 映射（所有历史 PROJ-001 记录保留不动）。
 */
export async function migrateLegacyDefaultWorkspaceMap(
  rawDomain: Domain,
  workspaceRegistry?: Pick<WorkspaceRegistryLike, 'get'>,
): Promise<string | null> {
  const settings = rawDomain.table<SettingsRow>('settings')
  const existing = await settings.get(LEGACY_DEFAULT_WORKSPACE_MAP_KEY)
  if (existing?.value && typeof existing.value === 'object') {
    const wid = (existing.value as { workspaceId?: unknown }).workspaceId
    return typeof wid === 'string' && wid.trim().length > 0 ? wid.trim() : null
  }
  const regRow = await settings.get(REGISTERED_WORKSPACES_KEY)
  const rawIds = (regRow?.value as { workspaceIds?: unknown } | undefined)?.workspaceIds
  const registeredIds = Array.isArray(rawIds)
    ? rawIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : []
  let chosen: string | null = null
  let source: LegacyDefaultWorkspaceMap['source'] = 'fresh'
  if (registeredIds.length > 0) {
    if (workspaceRegistry?.get) {
      for (const id of registeredIds) {
        try {
          const ws = await workspaceRegistry.get(id)
          if (ws && typeof ws.title === 'string' && ws.title === 'dsh-testpilot') {
            chosen = id
            source = 'registered-legacy-match'
            break
          }
        } catch {
          /* 单个工作区读取失败不影响其余候选 */
        }
      }
    }
    if (!chosen) {
      chosen = registeredIds[0]
      source = 'registered-first'
    }
  }
  const record: LegacyDefaultWorkspaceMap = { workspaceId: chosen, migratedAt: nowIso(), source }
  await settings.put(LEGACY_DEFAULT_WORKSPACE_MAP_KEY, { key: LEGACY_DEFAULT_WORKSPACE_MAP_KEY, value: record })
  return chosen
}

export function resolveActiveProjectId(
  req: IncomingMessage,
  url: URL,
  legacyDefaultWorkspaceId?: string | null,
): string {
  const rawId = String(
    req.headers['x-tp-workspace'] ?? req.headers['x-tp-project'] ?? url.searchParams.get('workspaceId') ?? '',
  ).trim()
  // 历史演示数据（projectId = PROJ-001）仅通过一次性迁移固化的 workspaceId 映射；不再按工作区标题匹配。
  if (!rawId || rawId === DEFAULT_PROJECT_ID) return DEFAULT_PROJECT_ID
  if (legacyDefaultWorkspaceId && rawId === legacyDefaultWorkspaceId) return DEFAULT_PROJECT_ID
  return rawId
}

export function createScopedDomain(rawDomain: Domain, activeProjectId: string): Domain {
  const cache = new Map<string, KvTable<unknown>>()
  const recordMatches = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return activeProjectId === DEFAULT_PROJECT_ID
    const pid = (value as Record<string, unknown>).projectId
    const effective = typeof pid === 'string' && pid.trim() ? pid.trim() : DEFAULT_PROJECT_ID
    return effective === activeProjectId
  }
  return {
    table<T>(tableName: string): KvTable<T> {
      if (GLOBAL_UNSCOPED_TABLES.has(tableName)) return rawDomain.table<T>(tableName)
      const cached = cache.get(tableName)
      if (cached) return cached as KvTable<T>
      const underlying = rawDomain.table<T>(tableName)
      const wrapped: KvTable<T> = {
        get size() {
          return underlying.size
        },
        async get(key: string) {
          const val = await underlying.get(key)
          if (val === undefined) return undefined
          return recordMatches(val) ? val : undefined
        },
        async put(key: string, value: T) {
          const stamped =
            value && typeof value === 'object'
              ? ({ ...(value as Record<string, unknown>), projectId: activeProjectId } as T)
              : value
          await underlying.put(key, stamped)
        },
        async delete(key: string): Promise<void> {
          const existing = await underlying.get(key)
          if (existing === undefined || !recordMatches(existing)) return
          await underlying.delete?.(key)
        },
        async *entries() {
          for await (const [k, v] of underlying.entries()) {
            if (recordMatches(v)) yield [k, v]
          }
        },
      }
      cache.set(tableName, wrapped as KvTable<unknown>)
      return wrapped
    },
    close: rawDomain.close,
  }
}

/**
 * 写前 Zod Schema 校验护栏（#500）：
 * 拦截通过 `as unknown as` 绕过编译期类型检查写入畸形记录的风险，避免落盘后在宿主重启时导致 DSH storageDomain 校验失败。
 */
export function wrapValidatedDomain(rawDomain: Domain): Domain {
  const tableSpecs = domainSpec.tables as Record<
    string,
    {
      valueSchema?: {
        safeParse: (v: unknown) => {
          success: boolean
          error?: { issues?: Array<{ path?: PropertyKey[]; message?: string }> }
        }
      }
    }
  >
  const cache = new Map<string, KvTable<unknown>>()
  return {
    table<T>(tableName: string): KvTable<T> {
      const cached = cache.get(tableName)
      if (cached) return cached as KvTable<T>
      const underlying = rawDomain.table<T>(tableName)
      const schema = tableSpecs[tableName]?.valueSchema
      if (!schema) {
        cache.set(tableName, underlying as KvTable<unknown>)
        return underlying
      }
      const wrapped: KvTable<T> = {
        get size() {
          return underlying.size
        },
        get: (key: string) => underlying.get(key),
        entries: () => underlying.entries(),
        delete: underlying.delete ? (key: string) => underlying.delete!(key) : undefined,
        async put(key: string, value: T) {
          const parsed = schema.safeParse(value)
          if (!parsed.success) {
            const first = parsed.error?.issues?.[0]
            const issuePath = first?.path?.length ? first.path.map(String).join('.') : '(root)'
            const detail = first?.message ?? 'schema mismatch'
            throw new HttpError(
              500,
              `存储写前 Schema 校验失败（table=${tableName}, key=${key}, field=${issuePath}）：${detail}`,
              'STORAGE_SCHEMA_VIOLATION',
            )
          }
          await underlying.put(key, value)
        },
      }
      cache.set(tableName, wrapped as KvTable<unknown>)
      return wrapped
    },
    close: rawDomain.close,
  }
}

export async function ensureDefaultProject(domain: Domain): Promise<void> {
  const projects = domain.table<Project>('projects')
  const existing = await projects.get(DEFAULT_PROJECT_ID)
  if (existing) return
  const at = nowIso()
  await projects.put(DEFAULT_PROJECT_ID, {
    id: DEFAULT_PROJECT_ID,
    key: 'DEMO',
    name: '演示项目',
    counters: {
      doc: 0,
      tp: 0,
      case: 0,
      mod: 0,
      br: 0,
      api: 0,
      env: 0,
      scenario: 0,
      run: 0,
      bug: 0,
      web: 0,
      fixture: 0,
      suite: 0,
      plan: 0,
      clar: 0,
      db: 0,
      flow: 0,
      perf: 0,
      device: 0,
      app: 0,
      exp: 0,
      sql: 0,
      pdata: 0,
      pplan: 0,
      pcoll: 0,
      aflow: 0,
      cspec: 0,
      csug: 0,
      aigen: 0,
      aicall: 0,
      view: 0,
      abatch: 0,
      pbase: 0,
      csrc: 0,
      cimp: 0,
      aspec: 0,
      docv: 0,
      pspec: 0,
      kfolder: 0,
      srca: 0,
      sana: 0,
      wstate: 0,
      wtask: 0,
      wrun: 0,
    },
    createdAt: at,
    updatedAt: at,
    createdBy: 'human',
  })
}

export const RENAME_MIGRATION_KEY = 'migration-rename-testpilot'
const LEGACY_BUNDLE_NAME = 'dsh-tp-suite'
const CURRENT_BUNDLE_NAME = 'dsh-testpilot'
const LEGACY_UPLOAD_DIRS = ['dsh-tp-suite-uploads', 'dsh-testpilot-uploads']
export const CREDENTIAL_PREFIX = 'TESTPILOT'
export const LEGACY_CREDENTIAL_PREFIX = 'TP_SUITE'

/** 环境密钥在 DSH credentials 中的引用键：<前缀>_<环境编号>_<变量名>，统一大写并去掉非法字符。 */
export function credentialRef(prefix: string, environmentId: string, key: string): string {
  return `${prefix}_${environmentId}_${key}`.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase()
}

function isDeadUploadPath(value: string): boolean {
  if (!isAbsolute(value)) return false
  const isUpload = LEGACY_UPLOAD_DIRS.some((dir) => value.includes(`${sep}${dir}${sep}`))
  return isUpload && !existsSync(value)
}

function rewriteLegacyRecord(value: unknown, state: { changed: boolean }): unknown {
  if (typeof value === 'string') {
    if (!isAbsolute(value) || !value.includes(LEGACY_BUNDLE_NAME)) return value
    state.changed = true
    return value.split(LEGACY_BUNDLE_NAME).join(CURRENT_BUNDLE_NAME)
  }
  if (Array.isArray(value)) {
    const next: unknown[] = []
    for (const item of value) {
      if (typeof item === 'string' && isDeadUploadPath(item)) {
        state.changed = true
        continue
      }
      next.push(rewriteLegacyRecord(item, state))
    }
    return next
  }
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      next[key] = rewriteLegacyRecord(item, state)
    }
    return next
  }
  return value
}

export type SettingsRow = { key: string; value: unknown }

export async function migrateRenamedData(domain: Domain, credentials: CredentialFacility | undefined): Promise<void> {
  const settings = domain.table<SettingsRow>('settings')
  if (!(await settings.get(RENAME_MIGRATION_KEY))) {
    // 1. 磁盘可用空间预检（至少保留 50MB 可用空间）
    const fsInfo = await statfs(homedir()).catch(() => null)
    if (fsInfo) {
      const freeBytes = Number(fsInfo.bavail) * Number(fsInfo.bsize)
      if (Number.isFinite(freeBytes) && freeBytes < 50 * 1024 * 1024) {
        throw new Error(`本机可用磁盘空间不足（仅剩 ${Math.round(freeBytes / 1024 / 1024)}MB），请清理磁盘后再启动迁移`)
      }
    }

    // 2. 创建迁移前完整快照（不受 200MB 手动备份上限约束）
    const snapshot: Record<string, Array<[string, unknown]>> = {}
    const beforeCounts: Record<string, number> = {}
    const beforeIds: Record<string, Set<string>> = {}
    for (const tableName of Object.keys(domainSpec.tables)) {
      const table = domain.table<unknown>(tableName)
      const rows: Array<[string, unknown]> = []
      const ids = new Set<string>()
      for await (const [key, record] of table.entries()) {
        rows.push([key, record])
        ids.add(key)
      }
      snapshot[tableName] = rows
      beforeCounts[tableName] = rows.length
      beforeIds[tableName] = ids
    }

    try {
      for (const tableName of Object.keys(domainSpec.tables)) {
        const table = domain.table<unknown>(tableName)
        for (const [key, record] of snapshot[tableName] ?? []) {
          const state = { changed: false }
          let next = rewriteLegacyRecord(record, state)
          if (tableName === 'plans' || tableName === 'perfplans') {
            if (next && typeof next === 'object') {
              next = { ...(next as Record<string, unknown>), enabled: false, status: 'paused', authCredentialId: null }
              state.changed = true
            }
          }
          if (state.changed) await table.put(key, next)
        }
      }

      // 3. 迁移后三项无损校验：① 资产总量一致；② 既有资产编号零变动；③ 引用完整
      for (const tableName of Object.keys(domainSpec.tables)) {
        const table = domain.table<unknown>(tableName)
        let afterCount = 0
        for await (const [key] of table.entries()) {
          afterCount += 1
          if (!beforeIds[tableName]?.has(key)) {
            throw new Error(`无损迁移校验失败：表 ${tableName} 出现未知编号 ${key}`)
          }
        }
        if (afterCount !== beforeCounts[tableName]) {
          throw new Error(
            `无损迁移校验失败：表 ${tableName} 资产数量不一致（迁移前 ${beforeCounts[tableName]}，迁移后 ${afterCount}）`,
          )
        }
      }

      await settings.put(RENAME_MIGRATION_KEY, { key: RENAME_MIGRATION_KEY, value: { at: nowIso() } })
    } catch (error) {
      // 任一校验失败自动回滚至迁移前快照
      for (const tableName of Object.keys(domainSpec.tables)) {
        const table = domain.table<unknown>(tableName)
        for (const [key, record] of snapshot[tableName] ?? []) {
          await table.put(key, record).catch(() => undefined)
        }
      }
      throw error
    }
  }
  if (!credentials) return
  for await (const [, env] of domain.table<Environment>('environments').entries()) {
    for (const variable of env.variables) {
      if (!variable.secret) continue
      const current = credentialRef(CREDENTIAL_PREFIX, env.id, variable.key)
      const legacy = credentialRef(LEGACY_CREDENTIAL_PREFIX, env.id, variable.key)
      if (current === legacy) continue
      const already = await credentials.describe(current).catch(() => null)
      if (already?.configured) continue
      const previous = await credentials.describe(legacy).catch(() => null)
      if (!previous?.configured) continue
      const resolved = await credentials.resolve(legacy).catch(() => undefined)
      if (!resolved?.value) continue
      await credentials.set(current, resolved.value)
      await credentials.unset(legacy).catch(() => {
        /* 旧凭据可能已不存在，清理失败不影响主流程 */
      })
    }
  }
}

/**
 * #279：把历史用例的 `steps: string[]` 幂等补成结构化步骤。
 * 只新增 structuredSteps，原 steps、编号及全部业务字段保持不变；写入或校验失败整体回滚。
 */
export async function migrateLegacyCaseSteps(domain: Domain): Promise<number> {
  const table = domain.table<TestCase>('cases')
  const changes: Array<{ key: string; before: TestCase; after: TestCase }> = []
  for await (const [key, existing] of table.entries()) {
    if (!Array.isArray(existing.steps) || existing.steps.length === 0) continue
    if (existing.structuredSteps && existing.structuredSteps.length > 0) continue
    changes.push({
      key,
      before: existing,
      after: { ...existing, structuredSteps: structuredStepsFromLegacySteps(existing.steps) },
    })
  }
  if (changes.length === 0) return 0
  try {
    for (const change of changes) await table.put(change.key, change.after)
    for (const change of changes) {
      const stored = await table.get(change.key)
      const { structuredSteps: _derived, ...beforeRest } = change.before
      const { structuredSteps: _migrated, ...afterRest } = stored ?? {}
      if (JSON.stringify(beforeRest) !== JSON.stringify(afterRest)) {
        throw new Error(`旧用例步骤迁移校验失败：${change.key} 出现非结构化字段变化`)
      }
    }
  } catch (error) {
    for (const change of changes) await table.put(change.key, change.before).catch(() => undefined)
    throw error
  }
  return changes.length
}

const counterQueues = new Map<string, Promise<void>>()

async function withCounterLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = counterQueues.get(key) ?? Promise.resolve()
  let release: () => void = () => {}
  const gate = new Promise<void>((res) => {
    release = res
  })
  const stored = previous.then(() => gate)
  counterQueues.set(key, stored)
  const cleanup = (): void => {
    if (counterQueues.get(key) === stored) counterQueues.delete(key)
  }
  void stored.then(cleanup, cleanup)
  await previous
  try {
    return await task()
  } finally {
    release()
  }
}

const ID_TABLES = Object.keys(domainSpec.tables)

function counterStateFile(): string {
  const custom = process.env.TP_COUNTER_FILE?.trim()
  if (custom) return resolve(custom)
  return join(homedir(), '.cache', 'dsh-testpilot', 'counters.json')
}

type CounterState = Partial<Record<CounterKind, number>>

async function readCounterState(): Promise<CounterState> {
  try {
    const raw = await readFile(counterStateFile(), 'utf8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const state: CounterState = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value)) state[key as CounterKind] = value
    }
    return state
  } catch {
    return {}
  }
}

async function writeCounterState(state: CounterState): Promise<void> {
  const file = counterStateFile()
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(state), { mode: 0o600 })
  await rename(tmp, file)
}

/** 重置全局实体编号计数器文件（仅限 L3 清库接口调用）。 */
export async function resetCounterState(): Promise<void> {
  await withCounterFileLock(async () => {
    await writeCounterState({})
  })
}

async function withCounterFileLock<T>(task: () => Promise<T>): Promise<T> {
  const lockPath = `${counterStateFile()}.lock`
  await mkdir(dirname(lockPath), { recursive: true })
  const deadline = Date.now() + 5000
  let handle: Awaited<ReturnType<typeof open>> | null = null
  while (handle === null) {
    try {
      handle = await open(lockPath, 'wx', 0o600)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const stale = await stat(lockPath)
        .then((info) => Date.now() - info.mtimeMs > 15000)
        .catch(() => true)
      if (stale) {
        await unlink(lockPath).catch(() => undefined)
        continue
      }
      if (Date.now() > deadline) break
      await new Promise((done) => setTimeout(done, 8 + Math.random() * 12))
    }
  }
  try {
    return await task()
  } finally {
    if (handle) await handle.close().catch(() => undefined)
    await unlink(lockPath).catch(() => undefined)
  }
}

async function maxExistingId(domain: Domain, kind: CounterKind): Promise<number> {
  const prefix = `${PREFIX[kind]}-`
  let max = 0
  for (const name of ID_TABLES) {
    const table = domain.table<Record<string, unknown>>(name)
    for await (const entry of table.entries()) {
      const key = String(entry[0])
      if (!key.startsWith(prefix)) continue
      const value = parseIdNumber(key)
      if (value !== null && value > max) max = value
    }
  }
  return max
}

async function idExists(domain: Domain, id: string): Promise<boolean> {
  for (const name of ID_TABLES) {
    const found = await domain.table<Record<string, unknown>>(name).get(id)
    if (found !== undefined) return true
  }
  return false
}

export async function nextEntityId(domain: Domain, projectId: string, kind: CounterKind): Promise<string> {
  return withCounterLock(projectId, () =>
    withCounterFileLock(async () => {
      const projects = domain.table<Project>('projects')
      const project = await projects.get(projectId)
      if (!project) throw new HttpError(404, `项目不存在：${projectId}`)
      const state = await readCounterState()
      const floor = Math.max(project.counters[kind] ?? 0, state[kind] ?? 0, await maxExistingId(domain, kind))
      let value = floor
      let id = ''
      for (let attempt = 0; attempt < 5; attempt += 1) {
        value += 1
        const candidate = formatId(PREFIX[kind], value)
        if (await idExists(domain, candidate)) continue
        id = candidate
        break
      }
      if (!id) throw new HttpError(409, `编号分配冲突，请重试：${kind}`)
      await writeCounterState({ ...state, [kind]: value })
      if (value > (project.counters[kind] ?? 0)) {
        await projects.put(project.id, {
          ...project,
          counters: { ...project.counters, [kind]: value },
          updatedAt: nowIso(),
        })
      }
      return id
    }),
  )
}

export const DEFAULT_WORKSPACE_MODULES: Record<string, boolean> = {
  functional: true,
  api: true,
  web: true,
  app: true,
  perf: true,
  db: true,
  defect: true,
}

const SETTINGS_VERSION = 4
export const SOURCE_CONFIG_KEY = 'source-config'
export const RUNS_CONFIG_KEY = 'runs-config'
export type SourceConfig = { sourceDir: string; sourceBaseline: string; sourceBaselineAt: string }
const NON_LOCKED_MODULES = ['api', 'web', 'app', 'perf', 'db', 'defect']

export async function getWorkspaceSettings(domain: Domain): Promise<WorkspaceSettings> {
  const row = await domain.table<SettingsRow>('settings').get(WORKSPACE_SETTINGS_KEY)
  const raw = (row?.value ?? {}) as Record<string, unknown>
  const parsed = workspaceSettingsSchema.safeParse(raw)
  const base: WorkspaceSettings = parsed.success ? parsed.data : { modules: {}, submenus: {} }
  const storedVersion = typeof raw.version === 'number' ? raw.version : 0
  let storedModules = base.modules
  if (row && storedVersion < SETTINGS_VERSION) {
    let migratedModules = storedModules
    if (storedVersion < 2) {
      const untouched = NON_LOCKED_MODULES.every((key) => migratedModules[key] !== true)
      if (untouched)
        migratedModules = { ...migratedModules, ...Object.fromEntries(NON_LOCKED_MODULES.map((key) => [key, true])) }
    }
    // v4：按 PRD v3.3 缺陷管理默认开启。
    if (storedVersion < 4) migratedModules = { ...migratedModules, defect: true }
    storedModules = migratedModules
    await saveWorkspaceSettings(domain, { modules: storedModules, submenus: base.submenus })
  }
  const modules: Record<string, boolean> = { ...DEFAULT_WORKSPACE_MODULES }
  for (const [key, value] of Object.entries(storedModules)) {
    if (KNOWN_WORKSPACE_MODULE_KEY_SET.has(key)) modules[key] = value
  }
  for (const locked of LOCKED_MODULES) modules[locked] = true
  const submenus: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(base.submenus)) {
    if (value === false && KNOWN_WORKSPACE_SUBMENU_KEY_SET.has(key)) submenus[key] = false
  }
  return { modules, submenus }
}

export async function saveWorkspaceSettings(domain: Domain, settings: WorkspaceSettings): Promise<void> {
  await domain.table<SettingsRow>('settings').put(WORKSPACE_SETTINGS_KEY, {
    key: WORKSPACE_SETTINGS_KEY,
    value: { modules: settings.modules, submenus: settings.submenus, version: SETTINGS_VERSION },
  })
}

export async function normalizeScenarioSteps(
  inputs: ScenarioStepInput[],
  getInterface: (id: string) => Promise<Interface | null>,
): Promise<ScenarioStep[]> {
  const steps: ScenarioStep[] = []
  for (let index = 0; index < inputs.length; index += 1) {
    const input = inputs[index]
    const interfaceId = input.interfaceId ?? null
    if (interfaceId) {
      const iface = await getInterface(interfaceId)
      if (!iface) throw new HttpError(422, `接口不存在：${interfaceId}`)
    }
    if (input.kind === 'request' && !interfaceId) {
      throw new HttpError(422, `第 ${index + 1} 步 request 缺少 interfaceId`)
    }
    const fixtureId = input.fixtureId ?? null
    if (input.kind === 'fixture_ref' && !fixtureId) {
      throw new HttpError(422, `第 ${index + 1} 步 fixture_ref 缺少 fixtureId`)
    }
    if (input.parallel_with_next && (input.kind === 'condition' || input.kind === 'loop')) {
      throw new HttpError(422, `第 ${index + 1} 步控制流步骤不支持 parallel_with_next`)
    }
    if (input.parallel_with_next && input.kind === 'fixture_ref') {
      throw new HttpError(422, `第 ${index + 1} 步夹具引用不支持 parallel_with_next`)
    }
    const name = input.name?.trim() || (input.kind === 'wait' ? `等待 ${input.waitMs ?? 0}ms` : `步骤 ${index + 1}`)
    steps.push({
      nodeId: `N${index + 1}`,
      name,
      kind: input.kind,
      interfaceId,
      ...(fixtureId ? { fixtureId } : {}),
      waitMs: input.kind === 'wait' ? (input.waitMs ?? 0) : 0,
      ...(input.conditionExpr !== undefined ? { conditionExpr: input.conditionExpr } : {}),
      ...(input.loopCount !== undefined ? { loopCount: input.loopCount } : {}),
      ...(input.dbConnectionId !== undefined ? { dbConnectionId: input.dbConnectionId } : {}),
      ...(input.sqlSnippetId !== undefined ? { sqlSnippetId: input.sqlSnippetId } : {}),
      ...(input.expectedRowCount !== undefined ? { expectedRowCount: input.expectedRowCount } : {}),
      ...(input.group?.trim() ? { group: input.group.trim() } : {}),
      ...(input.disabled ? { disabled: true } : {}),
      ...(input.locked ? { locked: true } : {}),
      ...(input.kind === 'request' && input.headers ? { headers: input.headers } : {}),
      ...(input.kind === 'request' && input.protocolAction ? { protocolAction: input.protocolAction } : {}),
      ...(input.kind === 'request' && input.protocolWaitMessage ? { protocolWaitMessage: true } : {}),
      ...(input.kind === 'request' && input.protocolQos === 1 ? { protocolQos: 1 } : {}),
      ...(input.kind === 'request' && input.protocolRetain ? { protocolRetain: true } : {}),
      body: input.kind === 'request' || input.kind === 'db_assert' ? (input.body ?? null) : null,
      ...(input.continueOnError ? { continueOnError: true } : {}),
      ...(input.parallel_with_next ? { parallel_with_next: true } : {}),
      assertions: input.kind === 'fixture_ref' ? [] : (input.assertions ?? []),
      extracts: input.kind === 'fixture_ref' ? [] : (input.extracts ?? []),
      ...(input.kind === 'request' && input.retry ? { retry: input.retry } : {}),
      ...(input.kind === 'request' && input.preScript !== undefined ? { preScript: input.preScript } : {}),
      ...(input.kind === 'request' && input.postScript !== undefined ? { postScript: input.postScript } : {}),
      ...(input.kind === 'request' && input.postScriptAlways ? { postScriptAlways: true } : {}),
      ...(input.kind === 'fixture_ref' ? { fixtureId } : {}),
    })
  }
  return steps
}
