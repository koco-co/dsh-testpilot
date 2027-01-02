/** Host HTTP / 基础常量与通用辅助函数。 */

import { createReadStream, readFileSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { readFile, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { MissingVariablesError, substituteVars } from '../http-util.js'
import { pluginRoot } from '../web.js'
import { toErrorMessage } from '../../shared/utils.js'
import {
  globalSecurityLimitsSchema,
  workspaceSecurityConfigSchema,
  type GlobalSecurityLimits,
  type WorkspaceSecurityConfig,
} from '../../shared/entities.js'
import {
  checkNetworkTargetUrl,
  checkTargetUrl,
  isLoopbackIp,
  isResolvedIpAllowed,
  type AllowlistRuleInput,
  type TargetUrlCheck,
} from '../../shared/target-url.js'

export const DEFAULT_PROJECT_ID = 'PROJ-001'

export const nowIso = (): string => new Date().toISOString()

/** 判断请求是否来自 AI 会话工具或 CLI 通道。 */
export function isAiOrCliRequest(req: Pick<IncomingMessage, 'headers'>): boolean {
  const session = String(req.headers['x-tp-session'] ?? '').trim()
  const cli = String(req.headers['x-tp-cli'] ?? '').trim()
  const actor = String(req.headers['x-tp-actor'] ?? '')
    .trim()
    .toLowerCase()
  return session.length > 0 || cli.length > 0 || actor === 'ai' || actor === 'cli'
}

/** 区分操作者（ai / human）。 */
export function createdByOf(req: Pick<IncomingMessage, 'headers'>): 'ai' | 'human' {
  return isAiOrCliRequest(req) ? 'ai' : 'human'
}

let activeUiNonce: string | null = null

export function setActiveUiNonce(nonce: string | null): void {
  activeUiNonce = nonce
}

export function getActiveUiNonce(): string | null {
  return activeUiNonce
}

/** 正向证明请求来自持有有效内存态 uiNonce 的授权界面会话（fail-closed，恒定时间比较）。 */
export function hasValidUiNonce(req: Pick<IncomingMessage, 'headers'>): boolean {
  if (!activeUiNonce) return false
  const provided = String(req.headers['x-tp-ui-nonce'] ?? '').trim()
  if (provided.length !== activeUiNonce.length) return false
  return timingSafeEqual(Buffer.from(provided), Buffer.from(activeUiNonce))
}

/** L2 硬防线：确认、终审、启用定时计划等人工闸门必须正向持有有效 uiNonce，缺失或无效一律拒绝。 */
export function assertHumanUiAction(req: Pick<IncomingMessage, 'headers'>, actionLabel = '该 L2 人工确认动作'): void {
  if (isAiOrCliRequest(req)) {
    throw new HttpError(403, `安全红线：${actionLabel}仅限界面人工操作，禁止 AI 或命令行执行`, 'L2_FORBIDDEN')
  }
  if (!hasValidUiNonce(req)) {
    throw new HttpError(403, `安全红线：${actionLabel}仅限已授权界面会话操作，缺少或无效的界面校验凭证`, 'L2_FORBIDDEN')
  }
}

/** L3 硬防线：高危配置与凭证签发仅限授权界面人工操作，正向校验内存态 uiNonce 防直接端口绕过（fail-closed）。 */
export function assertHumanUiOrigin(req: Pick<IncomingMessage, 'headers'>, actionLabel = '该 L3 安全配置'): void {
  if (isAiOrCliRequest(req)) {
    throw new HttpError(403, `L3 安全红线：${actionLabel}仅限界面人工维护，禁止 AI 或命令行写入`, 'L3_FORBIDDEN')
  }
  if (!hasValidUiNonce(req)) {
    throw new HttpError(
      403,
      `L3 安全红线：${actionLabel}仅限已授权界面会话操作，缺少或无效的界面校验凭证`,
      'L3_FORBIDDEN',
    )
  }
}

/** 乐观锁版本号校验：传入 expectedVersion 且与现有记录不一致时拒绝静默覆盖。 */
export function assertVersionMatch(existing: { version?: number } | null | undefined, expectedVersion: unknown): void {
  if (expectedVersion === undefined || expectedVersion === null) return
  const expected = Number(expectedVersion)
  if (!Number.isInteger(expected) || expected < 0) {
    throw new HttpError(422, '版本号必须是大于等于 0 的整数')
  }
  const current = existing?.version ?? 1
  if (expected !== current) {
    throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
  }
}

export function nextVersion(existing: { version?: number } | null | undefined): number {
  return (existing?.version ?? 1) + 1
}

export const GLOBAL_SECURITY_LIMITS_KEY = 'global-security-limits'
export const safeStorageKeyPart = (value: string): string => value.replace(/[^A-Za-z0-9._-]/g, '_')
export const workspaceSecurityKey = (projectId: string): string => `security-${safeStorageKeyPart(projectId)}`
export const appProfileKeyPrefix = (projectId: string): string => `app_profile-${safeStorageKeyPart(projectId)}-`
/** 历史版本使用 `:` 分隔的 settings 键；仅用于兼容读取/迁移，新写入一律使用 `-` 键。 */
export const legacyWorkspaceSecurityKey = (projectId: string): string => `security:${safeStorageKeyPart(projectId)}`
export const legacyAppProfileKeyPrefix = (projectId: string): string => `app_profile:${safeStorageKeyPart(projectId)}:`
export const workspaceSecurityKeyCandidates = (projectId: string): string[] =>
  Array.from(new Set([workspaceSecurityKey(projectId), legacyWorkspaceSecurityKey(projectId)]))
export const appProfileKeyPrefixes = (projectId: string): string[] =>
  Array.from(new Set([appProfileKeyPrefix(projectId), legacyAppProfileKeyPrefix(projectId)]))

/** 兼容读取 settings 表的 `{ key, value }` 包装行与历史未包装对象。 */
export function unwrapSettingValue<T>(raw: unknown): T | undefined {
  if (raw && typeof raw === 'object' && typeof (raw as { key?: unknown }).key === 'string' && 'value' in raw) {
    return (raw as { value?: T }).value
  }
  return raw as T | undefined
}

export async function getGlobalSecurityLimits(rawDomain: {
  table: <T>(name: string) => { get: (k: string) => Promise<T | undefined>; put: (k: string, v: T) => Promise<void> }
}): Promise<GlobalSecurityLimits> {
  const saved = unwrapSettingValue<unknown>(await rawDomain.table<unknown>('settings').get(GLOBAL_SECURITY_LIMITS_KEY))
  const parsed = globalSecurityLimitsSchema.safeParse(saved ?? {})
  return parsed.success ? parsed.data : globalSecurityLimitsSchema.parse({})
}

export async function saveGlobalSecurityLimits(
  rawDomain: {
    table: <T>(name: string) => { get: (k: string) => Promise<T | undefined>; put: (k: string, v: T) => Promise<void> }
  },
  limits: GlobalSecurityLimits,
): Promise<GlobalSecurityLimits> {
  const valid = globalSecurityLimitsSchema.parse(limits)
  await rawDomain.table('settings').put(GLOBAL_SECURITY_LIMITS_KEY, { key: GLOBAL_SECURITY_LIMITS_KEY, value: valid })
  return valid
}

export async function getWorkspaceSecurityConfig(
  rawDomain: {
    table: <T>(name: string) => { get: (k: string) => Promise<T | undefined>; put: (k: string, v: T) => Promise<void> }
  },
  projectId: string,
): Promise<WorkspaceSecurityConfig> {
  for (const key of workspaceSecurityKeyCandidates(projectId)) {
    const saved = unwrapSettingValue<unknown>(await rawDomain.table<unknown>('settings').get(key))
    if (saved === undefined) continue
    const parsed = workspaceSecurityConfigSchema.safeParse(saved)
    if (parsed.success) return parsed.data
  }
  return workspaceSecurityConfigSchema.parse({})
}

/**
 * 启动时将历史 `security:<id>` / `app_profile:<id>:<profileId>` settings 键迁移为新 `-` 键。
 * 新键已存在时以新键为准并清理旧键；迁移只改 settings 表，不触碰业务记录。
 */
export async function migrateLegacyScopedSettingKeys(rawDomain: {
  table: <T>(name: string) => {
    get: (k: string) => Promise<T | undefined>
    put: (k: string, v: T) => Promise<void>
    delete?: (k: string) => Promise<void>
    entries: () => AsyncIterable<[string, T]> | Iterable<[string, T]>
  }
}): Promise<number> {
  const settings = rawDomain.table<unknown>('settings')
  const keys: string[] = []
  for await (const [key] of settings.entries()) keys.push(key)
  let migrated = 0
  for (const key of keys) {
    let nextKey: string | null = null
    if (key.startsWith('security:')) {
      const projectId = key.slice('security:'.length)
      if (projectId) nextKey = workspaceSecurityKey(projectId)
    } else if (key.startsWith('app_profile:')) {
      const rest = key.slice('app_profile:'.length)
      const separator = rest.lastIndexOf(':')
      if (separator > 0) {
        const projectId = rest.slice(0, separator)
        const profileId = rest.slice(separator + 1)
        if (profileId) nextKey = `${appProfileKeyPrefix(projectId)}${profileId}`
      }
    }
    if (!nextKey || nextKey === key) continue
    const oldRow = await settings.get(key)
    if (oldRow === undefined) continue
    if ((await settings.get(nextKey)) === undefined) {
      const value = unwrapSettingValue<unknown>(oldRow)
      await settings.put(nextKey, { key: nextKey, value: value === undefined ? oldRow : value })
    }
    await settings.delete?.(key)
    migrated += 1
  }
  return migrated
}

export async function saveWorkspaceSecurityConfig(
  rawDomain: {
    table: <T>(name: string) => { get: (k: string) => Promise<T | undefined>; put: (k: string, v: T) => Promise<void> }
  },
  projectId: string,
  config: WorkspaceSecurityConfig,
): Promise<WorkspaceSecurityConfig> {
  const valid = workspaceSecurityConfigSchema.parse(config)
  const key = workspaceSecurityKey(projectId)
  await rawDomain.table('settings').put(key, { key, value: valid })
  return valid
}

/** 严格目标地址校验：先执行同步规则校验，再补充 DNS 解析实际 IP 校验防重绑定绕过（解析失败默认 fail-closed 阻断）。 */
async function verifyStrictTargetUrl(
  rawUrl: string,
  allowlist: AllowlistRuleInput[],
  basic: TargetUrlCheck,
): Promise<TargetUrlCheck> {
  if (!basic.ok) return basic
  let host: string
  try {
    host = new URL(rawUrl.trim()).hostname.replace(/^\[|\]$/g, '')
  } catch {
    // 基础 URL 校验已完成，此处仅作防御性回退
    return basic
  }
  if (isLoopbackIp(host) || isIP(host) !== 0) return basic
  let records: Array<{ address: string }>
  try {
    records = await lookup(host, { all: true })
  } catch (dnsErr) {
    return {
      ok: false,
      allowlistBlocked: false,
      message: `目标域名（${host}）DNS 解析失败，无法核验实际地址安全性（${toErrorMessage(dnsErr)}）`,
    }
  }
  if (records.length === 0) {
    return {
      ok: false,
      allowlistBlocked: false,
      message: `目标域名（${host}）DNS 解析未返回有效地址，已阻断请求以防重绑定绕过`,
    }
  }
  for (const rec of records) {
    if (!isResolvedIpAllowed(rec.address, allowlist)) {
      return {
        ok: false,
        allowlistBlocked: true,
        message: `目标域名（${host}）解析后的实际地址（${rec.address}）未在当前工作区白名单内，已拦截防绕过`,
      }
    }
  }
  return basic
}

/** 严格 HTTP 目标地址校验（保持既有 http/https 语义）。 */
export async function checkTargetUrlStrict(
  rawUrl: string,
  allowlist: AllowlistRuleInput[] = [],
): Promise<TargetUrlCheck> {
  return verifyStrictTargetUrl(rawUrl, allowlist, checkTargetUrl(rawUrl, allowlist))
}

/** 严格多协议目标地址校验：支持 http/https/ws/wss/mqtt/mqtts/tcp/tls，并应用同一白名单与 DNS 防绕过检查。 */
export async function checkNetworkTargetUrlStrict(
  rawUrl: string,
  allowlist: AllowlistRuleInput[] = [],
): Promise<TargetUrlCheck> {
  return verifyStrictTargetUrl(rawUrl, allowlist, checkNetworkTargetUrl(rawUrl, allowlist))
}

export const errorText = toErrorMessage

/** 代码分析的仓库目录：默认插件仓库根（linked 安装时指向源仓库），可用 TESTPILOT_REPO_DIR 覆盖。 */
export function repoDir(): string {
  const configured = process.env.TESTPILOT_REPO_DIR?.trim()
  if (configured) return configured
  return pluginRoot()
}

/** 插件版本唯一来源：插件根目录 package.json，发布时无需再改多处硬编码。 */
export const PLUGIN_VERSION: string = (() => {
  try {
    const parsed = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as {
      version?: unknown
    }
    if (typeof parsed.version === 'string' && parsed.version.length > 0) return parsed.version
  } catch {
    // 打包为 dist/host/index.js 时上溯两级
    try {
      const parsed = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
        version?: unknown
      }
      if (typeof parsed.version === 'string' && parsed.version.length > 0) return parsed.version
    } catch {
      return '0.0.0'
    }
  }
  return '0.0.0'
})()

export const DEFECT_TRANSITIONS: Record<string, string[]> = {
  draft: ['open', 'rejected', 'duplicate'],
  open: ['in_progress', 'resolved', 'rejected', 'duplicate', 'cannot_reproduce'],
  in_progress: ['resolved', 'rejected', 'duplicate', 'cannot_reproduce'],
  resolved: ['closed', 'open'],
  // 关闭或无法复现后允许重新打开至待处理（PRD 4.1）。
  closed: ['open'],
  cannot_reproduce: ['open'],
  rejected: [],
  duplicate: [],
}

/** 从模型输出里尽量提取一个 JSON 对象（容忍代码围栏与前后废话）。 */
export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  const candidate = fenced ? fenced[1].trim() : trimmed
  try {
    return JSON.parse(candidate)
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    /** 与中文主文案对应的原始错误，交给前端「详情」折叠区（#133）。 */
    readonly detail?: string,
  ) {
    super(message)
  }
}

export const send = (res: ServerResponse, status: number, payload: unknown): void => {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

export const ARTIFACT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.zip': 'application/zip',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

/** 以只读方式发送证据文件（图片直接给 <img> 展示，视频支持 Range 206 流式播放，zip 供下载）。 */
export async function sendFile(res: ServerResponse, file: string, req?: IncomingMessage): Promise<void> {
  const info = await stat(file)
  const ext = file.slice(file.lastIndexOf('.')).toLowerCase()
  const contentType = ARTIFACT_MIME[ext] ?? 'application/octet-stream'
  const rangeHeader = req?.headers?.range
  if (typeof rangeHeader === 'string' && /^bytes=/i.test(rangeHeader) && info.size > 0) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
    if (match) {
      const start = match[1] ? Number.parseInt(match[1], 10) : 0
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), info.size - 1) : info.size - 1
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < info.size) {
        res.writeHead(206, {
          'content-type': contentType,
          'content-length': String(end - start + 1),
          'content-range': `bytes ${start}-${end}/${info.size}`,
          'accept-ranges': 'bytes',
          'cache-control': 'no-store',
        })
        await new Promise<void>((resolve, reject) => {
          const stream = createReadStream(file, { start, end })
          stream.on('error', reject)
          stream.on('end', () => resolve())
          stream.pipe(res)
        })
        return
      }
      res.writeHead(416, {
        'content-range': `bytes */${info.size}`,
        'accept-ranges': 'bytes',
      })
      res.end()
      return
    }
  }
  res.writeHead(200, {
    'content-type': contentType,
    'content-length': info.size,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  })
  res.end(await readFile(file))
}

export interface PaginatedResult<T> {
  items: T[]
  total: number
  hasMore: boolean
  offset: number
  limit: number
}

/** 统一服务端列表排序辅助：按白名单字段进行排序（#177）。 */
export function sortItems<T extends Record<string, any>>(
  items: T[],
  searchParams: URLSearchParams,
  whitelist: readonly string[],
  defaultField = 'updatedAt',
  defaultDir: 'asc' | 'desc' = 'desc',
): T[] {
  const raw = searchParams.get('sort')?.trim() ?? ''
  let field = defaultField
  let dir: 'asc' | 'desc' = defaultDir
  if (raw) {
    const [f, d] = raw.split(':')
    if (f && whitelist.includes(f)) {
      field = f
      dir = d === 'asc' ? 'asc' : 'desc'
    }
  }
  const factor = dir === 'asc' ? 1 : -1
  return [...items].sort((a, b) => {
    const av = a[field]
    const bv = b[field]
    if (av === bv) return 0
    if (av === undefined || av === null) return 1
    if (bv === undefined || bv === null) return -1
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * factor
    return String(av).localeCompare(String(bv)) * factor
  })
}

/** 统一服务端列表分页辅助：解析 limit/offset，返回真实 total 与 hasMore（#157）。 */
export function paginateItems<T>(
  all: T[],
  searchParams: URLSearchParams,
  defaultLimit = 50,
  maxLimit = 200,
): PaginatedResult<T> {
  const rawLimit = searchParams.get('limit')
  const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : defaultLimit
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, maxLimit) : defaultLimit
  const rawOffset = searchParams.get('offset')
  const parsedOffset = rawOffset ? Number.parseInt(rawOffset, 10) : 0
  const offset = Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0
  const items = all.slice(offset, offset + limit)
  return {
    items,
    total: all.length,
    hasMore: offset + items.length < all.length,
    offset,
    limit,
  }
}

/** 按需服务端列表分页：仅当显式传入 limit 或 offset 时切片，未传时返回全量 items 避免截断下拉框或既有测试。 */
export function optionalPaginateItems<T>(
  all: T[],
  searchParams: URLSearchParams,
  maxLimit = 200,
): { items: T[]; total: number; hasMore?: boolean; offset?: number; limit?: number } {
  if (searchParams.has('limit') || searchParams.has('offset')) {
    return paginateItems(all, searchParams, 50, maxLimit)
  }
  return { items: all, total: all.length }
}

export function formatZodIssue(
  issues: ReadonlyArray<{ path?: ReadonlyArray<PropertyKey>; message?: string }>,
  fallback = '参数不合法',
): string {
  const first = issues[0]
  if (!first) return fallback
  const msg = first.message?.trim() || fallback
  const pathText = first.path && first.path.length > 0 ? first.path.map(String).join('.') : ''
  return pathText && !msg.includes(pathText) ? `${pathText}: ${msg}` : msg
}

export const readJson = async (req: IncomingMessage, limit = 1_000_000): Promise<unknown> => {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    total += (chunk as Buffer).length
    if (total > limit) throw new HttpError(413, `请求体超过 ${Math.round(limit / 1000)}KB 上限`)
    chunks.push(chunk as Buffer)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, '请求体不是合法 JSON')
  }
}

export const isLoopback = (req: IncomingMessage): boolean => {
  const address = req.socket.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/** 用变量表替换 {{name}}；有未定义变量时抛出 HttpError(422)（统一复用 http-util.substituteVars）。 */
export const substituteOrHttpError = (template: string, variables: Record<string, string>): string => {
  try {
    return substituteVars(template, variables)
  } catch (err) {
    if (err instanceof MissingVariablesError) throw new HttpError(422, err.message)
    throw err
  }
}

export interface WorkspaceRegistryRecord {
  id?: string
  title?: string
  name?: string
  path?: string
  defaultEnvironmentId?: string
}

export interface WorkspaceRegistryLike {
  environments?: {
    mainDirectory?(environmentId: string): string | undefined
  }
  list?: () => Promise<WorkspaceRegistryRecord[]>
  get?: (id: string) => WorkspaceRegistryRecord | undefined | Promise<WorkspaceRegistryRecord | undefined>
  resolveByPath?: (path: string) => Promise<WorkspaceRegistryRecord | undefined>
  create?: (
    path: string,
    title?: string,
  ) => WorkspaceRegistryRecord | undefined | Promise<WorkspaceRegistryRecord | undefined>
}

/**
 * 读取工作区主目录：
 * - DSH 0.4.0+（workspace 存储 v3）移除 `Workspace.path`，改为通过 `environments.mainDirectory(defaultEnvironmentId)` 获取；
 * - DSH 0.2.x 及单测兼容直接读取 `workspace.path`。
 */
export function readWorkspaceDirectory(
  registry: Pick<WorkspaceRegistryLike, 'environments'> | undefined,
  workspace: WorkspaceRegistryRecord | null | undefined,
): string | undefined {
  if (!workspace || typeof workspace !== 'object') return undefined
  if (typeof workspace.path === 'string' && workspace.path.trim().length > 0) return workspace.path
  const envId = typeof workspace.defaultEnvironmentId === 'string' ? workspace.defaultEnvironmentId.trim() : ''
  if (envId) {
    const dir = registry?.environments?.mainDirectory?.(envId)
    if (typeof dir === 'string' && dir.trim().length > 0) return dir
  }
  return undefined
}
