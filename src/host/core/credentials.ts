/**
 * 三类硬凭证体系（PRD 5.4）：
 * 1. l2_onetime：L2 一次性确认凭证，绑定动作与目标/批次号，短期有效，用后即焚；
 * 2. l2_plan_auth：L2 计划授权凭证，绑定计划+套件/场景内容版本+环境/设备+并发参数，默认 30 天（L3 可调 7–90 天）；
 * 3. l1_batch_confirm：L1 单批 > 阈值（默认 50 条）摘要确认轻量一次性凭证。
 *
 * 所有凭证仅限界面人工签发（assertHumanUiOrigin），AI 与 CLI 永不可自造。
 */

import { createHash } from 'node:crypto'
import type {
  AppScript,
  CredentialRecord,
  Environment,
  PerfPlan,
  PerfScenario,
  Plan,
  Scenario,
  Suite,
  WebScript,
} from '../../shared/entities.js'
import { HttpError, getGlobalSecurityLimits, nowIso, unwrapSettingValue } from './http.js'
import { planSuiteIds } from './suite-members.js'

type SettingsTableLike = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  entries(): AsyncIterable<[string, unknown]> | Iterable<[string, unknown]>
}

type DomainLike = {
  table(name: string): SettingsTableLike
}

export const credentialStorageKey = (id: string): string => `cred-${id.replace(/[^A-Za-z0-9._-]/g, '_')}`

export function computeBindingHash(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(payload ?? {}))
    .digest('hex')
    .slice(0, 24)
}

export async function issueHardCredential(
  domain: DomainLike,
  opts: {
    projectId: string
    kind: CredentialRecord['kind']
    action: string
    targetId: string
    bindingPayload?: unknown
  },
): Promise<CredentialRecord> {
  const limits = await getGlobalSecurityLimits(domain as Parameters<typeof getGlobalSecurityLimits>[0])
  const nowMs = Date.now()
  const ttlMs = opts.kind === 'l2_plan_auth' ? limits.planAuthValidDays * 24 * 60 * 60 * 1000 : 10 * 60 * 1000 // 一次性凭证默认 10 分钟有效
  const record: CredentialRecord = {
    id: `CRED-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    projectId: opts.projectId,
    kind: opts.kind,
    action: opts.action,
    targetId: opts.targetId,
    bindingHash: computeBindingHash(opts.bindingPayload),
    issuedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
    usedAt: null,
    revokedAt: null,
  }
  const key = credentialStorageKey(record.id)
  await domain.table('settings').put(key, { key, value: record })
  return record
}

export async function consumeOneTimeCredential(
  domain: DomainLike,
  credentialId: string | undefined | null,
  expectedKind: 'l2_onetime' | 'l1_batch_confirm',
  expectedAction: string,
  expectedTargetId: string,
): Promise<CredentialRecord> {
  if (!credentialId) {
    throw new HttpError(403, `操作 ${expectedAction} 需要界面签发的确认凭证`, 'L2_CREDENTIAL_REQUIRED')
  }
  const table = domain.table('settings')
  const key = credentialStorageKey(credentialId)
  const raw = unwrapSettingValue<CredentialRecord>(await table.get(key))
  if (!raw || raw.kind !== expectedKind) {
    throw new HttpError(403, `确认凭证 ${credentialId} 无效或类型不匹配`, 'L2_CREDENTIAL_INVALID')
  }
  if (raw.revokedAt) throw new HttpError(403, `确认凭证 ${credentialId} 已作废`, 'L2_CREDENTIAL_REVOKED')
  if (raw.usedAt)
    throw new HttpError(403, `确认凭证 ${credentialId} 已使用（一次性凭证用后即焚）`, 'L2_CREDENTIAL_USED')
  if (raw.expiresAt < nowIso()) throw new HttpError(403, `确认凭证 ${credentialId} 已过期`, 'L2_CREDENTIAL_EXPIRED')
  if (raw.action !== expectedAction || raw.targetId !== expectedTargetId) {
    throw new HttpError(403, `确认凭证 ${credentialId} 绑定动作或目标不匹配`, 'L2_CREDENTIAL_MISMATCH')
  }
  const used: CredentialRecord = { ...raw, usedAt: nowIso() }
  await table.put(key, { key, value: used })
  return used
}

export async function verifyPlanAuthCredential(
  domain: DomainLike,
  credentialId: string | undefined | null,
  planId: string,
  bindingPayload: unknown,
): Promise<{ ok: true; record: CredentialRecord } | { ok: false; reason: string }> {
  if (!credentialId) return { ok: false, reason: '缺少计划授权凭证' }
  const raw = unwrapSettingValue<CredentialRecord>(
    await domain.table('settings').get(credentialStorageKey(credentialId)),
  )
  if (!raw || raw.kind !== 'l2_plan_auth') return { ok: false, reason: '计划授权凭证无效' }
  if (raw.revokedAt) return { ok: false, reason: '计划授权凭证已作废' }
  if (raw.expiresAt < nowIso()) return { ok: false, reason: '计划授权凭证已到期，请重新签发' }
  if (raw.targetId !== planId) return { ok: false, reason: '计划授权凭证与计划编号不匹配' }
  if (raw.bindingHash !== computeBindingHash(bindingPayload)) {
    return { ok: false, reason: '计划绑定的套件/环境/设备/并发参数已变更，授权凭证自动失效，请重新签发' }
  }
  return { ok: true, record: raw }
}

export async function revokeCredential(domain: DomainLike, credentialId: string): Promise<void> {
  const table = domain.table('settings')
  const key = credentialStorageKey(credentialId)
  const raw = unwrapSettingValue<CredentialRecord>(await table.get(key))
  if (!raw) throw new HttpError(404, `凭证 ${credentialId} 不存在`)
  await table.put(key, { key, value: { ...raw, revokedAt: nowIso() } })
}

export async function buildPlanBindingPayload(
  _domain: DomainLike,
  tableOf: <T>(name: string) => { get(id: string): Promise<T | undefined> },
  _projectId: string,
  plan: Pick<Plan, 'id' | 'suiteId' | 'suiteIds' | 'environmentId' | 'appProfileId' | 'deviceId' | 'concurrency'>,
): Promise<Record<string, unknown>> {
  const suiteIds = planSuiteIds(plan)
  const suites: Suite[] = []
  for (const suiteId of suiteIds) {
    const found = (await tableOf<Suite>('suites').get(suiteId)) ?? null
    if (found) suites.push(found)
  }
  const suite = suites[0] ?? null
  const scriptFingerprints: Array<{ id: string; version: number; updatedAt: string; status: string }> = []
  for (const targetSuite of suites) {
    if (targetSuite.kind === 'web') {
      for (const id of targetSuite.webScriptIds) {
        const s = await tableOf<WebScript>('webscripts').get(id)
        if (s)
          scriptFingerprints.push({
            id: s.id,
            version: s.version ?? 1,
            updatedAt: s.updatedAt,
            status: s.status ?? 'confirmed',
          })
      }
    } else if (targetSuite.kind === 'app') {
      for (const id of targetSuite.appScriptIds) {
        const s = await tableOf<AppScript>('appscripts').get(id)
        if (s)
          scriptFingerprints.push({
            id: s.id,
            version: s.meta?.version ?? 1,
            updatedAt: s.meta?.updatedAt ?? '',
            status: s.status ?? 'confirmed',
          })
      }
    } else {
      for (const id of targetSuite.scenarioIds) {
        const s = await tableOf<Scenario>('scenarios').get(id)
        if (s)
          scriptFingerprints.push({
            id: s.id,
            version: s.version ?? 1,
            updatedAt: s.updatedAt,
            status: s.status ?? 'draft',
          })
      }
    }
  }
  const env = plan.environmentId ? ((await tableOf<Environment>('environments').get(plan.environmentId)) ?? null) : null
  const payload: Record<string, unknown> = {
    planId: plan.id,
    suiteId: suiteIds[0] ?? null,
    suiteVersion: suite ? (suite.version ?? 1) : null,
    suiteUpdatedAt: suite?.updatedAt ?? null,
    scripts: scriptFingerprints,
    environmentId: plan.environmentId ?? null,
    appProfileId: plan.appProfileId ?? null,
    envBaseUrl: env?.baseUrl ?? null,
    envAuthHash: computeBindingHash({ authConfig: env?.authConfig ?? null, variables: env?.variables ?? [] }),
    deviceId: plan.deviceId ?? null,
    concurrency: plan.concurrency ?? 1,
  }
  // 旧单套件计划保持原始载荷结构，避免升级后既有 L2 凭证全部失效；多套件追加顺序与版本指纹。
  if (suiteIds.length > 1) {
    payload.suiteIds = suiteIds
    payload.suiteVersions = suites.map((item) => ({
      id: item.id,
      version: item.version ?? 1,
      updatedAt: item.updatedAt,
    }))
  }
  return payload
}

export async function verifyPlanBinding(
  domain: DomainLike,
  tableOf: <T>(name: string) => { get(id: string): Promise<T | undefined> },
  projectId: string,
  plan: Pick<
    Plan,
    'id' | 'suiteId' | 'suiteIds' | 'environmentId' | 'appProfileId' | 'deviceId' | 'concurrency' | 'authCredentialId'
  >,
): Promise<{ ok: true; record: CredentialRecord } | { ok: false; reason: string }> {
  const payload = await buildPlanBindingPayload(domain, tableOf, projectId, plan)
  return verifyPlanAuthCredential(domain, plan.authCredentialId, plan.id, payload)
}

export async function buildPerfPlanBindingPayload(
  _domain: DomainLike,
  tableOf: <T>(name: string) => { get(id: string): Promise<T | undefined> },
  _projectId: string,
  plan: Pick<PerfPlan, 'id' | 'scenarioId'>,
): Promise<Record<string, unknown>> {
  const scenario = plan.scenarioId
    ? ((await tableOf<PerfScenario>('perfscenarios').get(plan.scenarioId)) ?? null)
    : null
  const env = scenario?.environmentId
    ? ((await tableOf<Environment>('environments').get(scenario.environmentId)) ?? null)
    : null
  return {
    planId: plan.id,
    scenarioId: plan.scenarioId,
    scenarioVersion: scenario?.meta?.version ?? 1,
    scenarioUpdatedAt: scenario?.meta?.updatedAt ?? null,
    scenarioUrl: scenario?.url ?? null,
    scenarioVus: scenario?.vus ?? null,
    environmentId: scenario?.environmentId ?? null,
    envBaseUrl: env?.baseUrl ?? null,
  }
}

export async function verifyPerfPlanBinding(
  domain: DomainLike,
  tableOf: <T>(name: string) => { get(id: string): Promise<T | undefined> },
  projectId: string,
  plan: Pick<PerfPlan, 'id' | 'scenarioId' | 'authCredentialId'>,
): Promise<{ ok: true; record: CredentialRecord } | { ok: false; reason: string }> {
  const payload = await buildPerfPlanBindingPayload(domain, tableOf, projectId, plan)
  return verifyPlanAuthCredential(domain, plan.authCredentialId, plan.id, payload)
}
