/** 全局与工作区级 L3 安全配置路由（安全限流、白名单、AI 外发开关、自定义脱敏规则）。 */

import { z } from 'zod'
import {
  ALLOWLIST_KIND,
  CREDENTIAL_KIND,
  aiEgressSwitchSchema,
  customRedactRuleSchema,
  globalSecurityLimitsSchema,
  type AiWriteBatch,
  type AuditLogRecord,
  type CredentialRecord,
  type Environment,
  type PerfPlan,
  type PerfScenario,
  type Scenario,
} from '../../shared/entities.js'
import { checkTargetUrl, validateAllowlistPattern } from '../../shared/target-url.js'
import {
  HttpError,
  assertHumanUiOrigin,
  formatZodIssue,
  getGlobalSecurityLimits,
  getWorkspaceSecurityConfig,
  nowIso,
  paginateItems,
  readJson,
  saveGlobalSecurityLimits,
  saveWorkspaceSecurityConfig,
  send,
  unwrapSettingValue,
} from '../core/http.js'
import { buildPerfPlanBindingPayload, buildPlanBindingPayload, consumeOneTimeCredential, issueHardCredential, revokeCredential } from '../core/credentials.js'
import { assertCanDeleteAutomationAsset, assertCanDeleteFunctionalAsset } from '../core/references.js'
import { collect } from '../core/storage.js'
import type { RouteContext } from '../core/route-context.js'

const allowlistCreateSchema = z.object({
  kind: ALLOWLIST_KIND,
  pattern: z.string().trim().min(1).max(255),
  note: z.string().max(300).default(''),
  allowSlash16Confirmed: z.boolean().default(false),
})

const redactRuleCreateSchema = customRedactRuleSchema.omit({ id: true })

const credentialIssueSchema = z.object({
  kind: CREDENTIAL_KIND,
  action: z.string().min(1).max(80),
  targetId: z.string().default(''),
  bindingPayload: z.unknown().optional(),
})

const aiBatchCreateSchema = z.object({
  skill: z.string().min(1).max(80),
  objectType: z.string().min(1).max(80),
  totalCount: z.number().int().nonnegative().default(0),
  targetIds: z.array(z.string()).default([]),
  credentialId: z.string().optional(),
})

export async function handleSecurityRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, domain, activeProjectId, idMatch, tableOf, services } = rc

  if (method === 'GET' && path === '/tp/api/security/config') {
    const [globalLimits, workspaceSecurity] = await Promise.all([
      getGlobalSecurityLimits(domain),
      getWorkspaceSecurityConfig(domain, activeProjectId),
    ])
    send(res, 200, { ok: true, globalLimits, workspaceSecurity, projectId: activeProjectId })
    return true
  }

  if (method === 'PATCH' && path === '/tp/api/security/limits') {
    assertHumanUiOrigin(req, '全局安全限流与 APP 生产开关')
    const raw = (await readJson(req)) as Record<string, unknown>
    const current = await getGlobalSecurityLimits(domain)
    const parsed = globalSecurityLimitsSchema.safeParse({ ...current, ...raw })
    if (!parsed.success) {
      throw new HttpError(422, formatZodIssue(parsed.error.issues, '安全限流参数超出合法范围'))
    }
    const saved = await saveGlobalSecurityLimits(domain, parsed.data)
    await services.writeAudit('security.limits.update', 'global-security-limits', JSON.stringify(raw))
    send(res, 200, { ok: true, globalLimits: saved })
    return true
  }

  if (method === 'PATCH' && path === '/tp/api/security/egress') {
    assertHumanUiOrigin(req, 'AI 外发数据开关')
    const raw = (await readJson(req)) as Record<string, unknown>
    const current = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const parsed = aiEgressSwitchSchema.safeParse({ ...current.aiEgress, ...raw })
    if (!parsed.success) {
      throw new HttpError(422, formatZodIssue(parsed.error.issues, 'AI 外发开关参数不合法'))
    }
    const saved = await saveWorkspaceSecurityConfig(domain, activeProjectId, {
      ...current,
      aiEgress: parsed.data,
    })
    await services.writeAudit('security.egress.update', activeProjectId, JSON.stringify(parsed.data))
    send(res, 200, { ok: true, workspaceSecurity: saved })
    return true
  }

  if (method === 'POST' && path === '/tp/api/security/allowlist') {
    assertHumanUiOrigin(req, '工作区安全白名单')
    const parsed = allowlistCreateSchema.safeParse(await readJson(req))
    if (!parsed.success) {
      throw new HttpError(422, formatZodIssue(parsed.error.issues, '白名单参数不合法'))
    }
    const check = validateAllowlistPattern(parsed.data.kind, parsed.data.pattern, parsed.data.allowSlash16Confirmed)
    if (!check.ok) {
      throw new HttpError(422, check.message, check.requireStrongConfirm ? 'REQUIRE_STRONG_CONFIRM' : 'INVALID_ALLOWLIST')
    }
    const current = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const normalizedPattern = parsed.data.pattern.trim().toLowerCase()
    if (current.allowlist.some((item) => item.kind === parsed.data.kind && item.pattern === normalizedPattern)) {
      throw new HttpError(422, `白名单已存在相同规则：${normalizedPattern}`)
    }
    const now = nowIso()
    const entry = {
      id: `WL-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      projectId: activeProjectId,
      kind: parsed.data.kind,
      pattern: normalizedPattern,
      note: parsed.data.note,
      allowSlash16Confirmed: parsed.data.allowSlash16Confirmed,
      createdAt: now,
      updatedAt: now,
    }
    const saved = await saveWorkspaceSecurityConfig(domain, activeProjectId, {
      ...current,
      allowlist: [...current.allowlist, entry],
    })
    await services.writeAudit('security.allowlist.add', entry.id, `${entry.kind}:${entry.pattern}`)
    send(res, 201, { ok: true, entry, workspaceSecurity: saved })
    return true
  }

  const allowlistId = idMatch('/tp/api/security/allowlist')
  if (allowlistId && method === 'DELETE') {
    assertHumanUiOrigin(req, '工作区安全白名单')
    const current = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const target = current.allowlist.find((item) => item.id === allowlistId)
    if (!target) throw new HttpError(404, `白名单条目 ${allowlistId} 不存在`)
    const saved = await saveWorkspaceSecurityConfig(domain, activeProjectId, {
      ...current,
      allowlist: current.allowlist.filter((item) => item.id !== allowlistId),
    })
    // 白名单收紧时，主动扫描并立即暂停不再满足白名单的已启用执行计划与压测计划
    const pausedPlanIds: string[] = []
    for (const plan of await collect(rc.tables.plans)) {
      if (!plan.enabled) continue
      const urlsToCheck: string[] = []
      if (plan.environmentId) {
        const env = (await rc.tables.environments.get(plan.environmentId)) ?? null
        if (env?.baseUrl) urlsToCheck.push(env.baseUrl)
      }
      if (plan.suiteId) {
        const suite = (await rc.tables.suites.get(plan.suiteId)) ?? null
        if (suite?.kind === 'scenario') {
          for (const sid of suite.scenarioIds) {
            const scn = (await tableOf<Scenario>('scenarios').get(sid)) ?? null
            for (const step of scn?.steps ?? []) {
              const rawUrl = (step as { request?: { url?: string }; url?: string }).request?.url ?? (step as { url?: string }).url
              if (rawUrl && /^https?:/i.test(rawUrl)) urlsToCheck.push(rawUrl)
            }
          }
        }
      }
      const violated = urlsToCheck.some((u) => !checkTargetUrl(u, saved.allowlist).ok)
      if (violated) {
        await rc.tables.plans.put(plan.id, {
          ...plan,
          enabled: false,
          paused: true,
          lastError: '工作区安全白名单已收紧，目标地址不再满足白名单要求，计划已自动暂停',
          updatedAt: nowIso(),
        })
        services.clearPlanTimer(plan.id)
        pausedPlanIds.push(plan.id)
      }
    }
    for (const pplan of await collect(tableOf<PerfPlan>('perfplans'))) {
      if (!pplan.enabled) continue
      const scn = (await tableOf<PerfScenario>('perfscenarios').get(pplan.scenarioId)) ?? null
      const env = scn?.environmentId ? (await tableOf<Environment>('environments').get(scn.environmentId)) ?? null : null
      const urlsToCheck = [scn?.url, env?.baseUrl].filter((u): u is string => Boolean(u && /^https?:/i.test(u)))
      if (urlsToCheck.some((u) => !checkTargetUrl(u, saved.allowlist).ok)) {
        await tableOf<PerfPlan>('perfplans').put(pplan.id, {
          ...pplan,
          enabled: false,
          paused: true,
          lastError: '工作区安全白名单已收紧，压测目标不再满足白名单要求，计划已自动暂停',
          updatedAt: nowIso(),
        })
        services.clearPerfPlanTimer(pplan.id)
        pausedPlanIds.push(pplan.id)
      }
    }
    await services.writeAudit('security.allowlist.delete', allowlistId, `${target.kind}:${target.pattern}${pausedPlanIds.length > 0 ? `,paused=${pausedPlanIds.join('|')}` : ''}`)
    send(res, 200, { ok: true, workspaceSecurity: saved, pausedPlanIds })
    return true
  }

  if (method === 'POST' && path === '/tp/api/security/redact-rules') {
    assertHumanUiOrigin(req, '自定义脱敏规则')
    const parsed = redactRuleCreateSchema.safeParse(await readJson(req))
    if (!parsed.success) {
      throw new HttpError(422, formatZodIssue(parsed.error.issues, '脱敏规则参数不合法'))
    }
    if (parsed.data.pattern) {
      try {
        new RegExp(parsed.data.pattern)
      } catch {
        throw new HttpError(422, '脱敏正则格式不合法')
      }
    }
    const current = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const rule = {
      id: `RED-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ...parsed.data,
    }
    const saved = await saveWorkspaceSecurityConfig(domain, activeProjectId, {
      ...current,
      customRedactRules: [...current.customRedactRules, rule],
    })
    await services.writeAudit('security.redact.add', rule.id, rule.fieldName)
    send(res, 201, { ok: true, rule, workspaceSecurity: saved })
    return true
  }

  const redactId = idMatch('/tp/api/security/redact-rules')
  if (redactId && method === 'DELETE') {
    assertHumanUiOrigin(req, '自定义脱敏规则')
    const current = await getWorkspaceSecurityConfig(domain, activeProjectId)
    if (!current.customRedactRules.some((r) => r.id === redactId)) {
      throw new HttpError(404, `脱敏规则 ${redactId} 不存在`)
    }
    const saved = await saveWorkspaceSecurityConfig(domain, activeProjectId, {
      ...current,
      customRedactRules: current.customRedactRules.filter((r) => r.id !== redactId),
    })
    await services.writeAudit('security.redact.delete', redactId)
    send(res, 200, { ok: true, workspaceSecurity: saved })
    return true
  }

  /* ---------------- L2 / L1 硬凭证签发与管理 ---------------- */

  if (method === 'POST' && path === '/tp/api/credentials/issue') {
    assertHumanUiOrigin(req, '确认凭证签发')
    const parsed = credentialIssueSchema.safeParse(await readJson(req))
    if (!parsed.success) throw new HttpError(422, formatZodIssue(parsed.error.issues, '凭证参数不合法'))
    let bindingPayload = parsed.data.bindingPayload
    if (parsed.data.kind === 'l2_plan_auth' && bindingPayload === undefined) {
      if (parsed.data.targetId.startsWith('PPLAN-')) {
        const pplan = await tableOf<PerfPlan>('perfplans').get(parsed.data.targetId)
        if (!pplan) throw new HttpError(404, `压测计划不存在：${parsed.data.targetId}`)
        bindingPayload = await buildPerfPlanBindingPayload(domain, rc.tableOf, activeProjectId, pplan)
      } else {
        const plan = await rc.tables.plans.get(parsed.data.targetId)
        if (!plan) throw new HttpError(404, `执行计划不存在：${parsed.data.targetId}`)
        bindingPayload = await buildPlanBindingPayload(domain, rc.tableOf, activeProjectId, plan)
      }
    }
    const credential = await issueHardCredential(domain, {
      projectId: activeProjectId,
      kind: parsed.data.kind,
      action: parsed.data.action,
      targetId: parsed.data.targetId,
      bindingPayload,
    })
    await services.writeAudit('credential.issue', credential.id, `${credential.kind}:${credential.action}:${credential.targetId}`)
    send(res, 201, { ok: true, credential })
    return true
  }

  if (method === 'GET' && path === '/tp/api/credentials') {
    const items: CredentialRecord[] = []
    for await (const [k, raw] of domain.table<unknown>('settings').entries()) {
      const v = unwrapSettingValue<CredentialRecord>(raw)
      if ((k.startsWith('cred-') || k.startsWith('cred:')) && v && typeof v === 'object') {
        if (!v.projectId || v.projectId === activeProjectId) items.push(v)
      }
    }
    items.sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path.startsWith('/tp/api/credentials/') && path.endsWith('/revoke')) {
    assertHumanUiOrigin(req, '作废确认凭证')
    const id = decodeURIComponent(path.slice('/tp/api/credentials/'.length, -'/revoke'.length))
    await revokeCredential(domain, id)
    await services.writeAudit('credential.revoke', id)
    send(res, 200, { ok: true })
    return true
  }

  /* ---------------- 防篡改操作审计日志（仅系统按保留期整段过期清理） ---------------- */

  if (path === '/tp/api/audit-logs' || path.startsWith('/tp/api/audit-logs/')) {
    if (method === 'POST' && path === '/tp/api/audit-logs/cleanup') {
      assertHumanUiOrigin(req, '审计日志过期清理')
      const limits = await getGlobalSecurityLimits(domain)
      const cutoff = new Date(Date.now() - limits.auditRetentionDays * 24 * 60 * 60 * 1000).toISOString()
      const table = tableOf<AuditLogRecord>('auditlogs')
      let removed = 0
      for (const row of await collect(table)) {
        if (row.at < cutoff) {
          await table.delete?.(row.id)
          removed += 1
        }
      }
      send(res, 200, { ok: true, removed, retentionDays: limits.auditRetentionDays })
      return true
    }
    if (method !== 'GET') {
      throw new HttpError(403, 'L3 安全红线：操作审计日志防篡改，禁止任何角色或命令行新增、修改或单条删除', 'L3_FORBIDDEN')
    }
    const actorFilter = url.searchParams.get('actor')?.trim() ?? ''
    const batchFilter = url.searchParams.get('batchId')?.trim() ?? ''
    const q = url.searchParams.get('q')?.trim().toLowerCase() ?? ''
    const rows = (await collect(tableOf<AuditLogRecord>('auditlogs')))
      .filter((row) => {
        if (actorFilter && (row.actor ?? 'human') !== actorFilter) return false
        if (batchFilter && row.batchId !== batchFilter) return false
        if (q && !`${row.action} ${row.target} ${row.detail}`.toLowerCase().includes(q)) return false
        return true
      })
      .sort((a, b) => b.at.localeCompare(a.at))
    send(res, 200, { ok: true, ...paginateItems(rows, url.searchParams, 50, 200) })
    return true
  }

  /* ---------------- AI 写入批次与界面 L2 整批/部分撤销 ---------------- */

  if (method === 'GET' && path === '/tp/api/ai-batches') {
    const items = (await collect(tableOf<AiWriteBatch>('aiwritebatches')))
      .filter((b) => !b.projectId || b.projectId === activeProjectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/tp/api/ai-batches') {
    const parsed = aiBatchCreateSchema.safeParse(await readJson(req))
    if (!parsed.success) throw new HttpError(422, formatZodIssue(parsed.error.issues, '批次参数不合法'))
    const limits = await getGlobalSecurityLimits(domain)
    if (parsed.data.totalCount > limits.l1BatchConfirmThreshold) {
      await consumeOneTimeCredential(domain, parsed.data.credentialId, 'l1_batch_confirm', 'ai_batch_write', parsed.data.skill)
    }
    const at = nowIso()
    const batch: AiWriteBatch = {
      id: `AIB-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      projectId: activeProjectId,
      skill: parsed.data.skill,
      objectType: parsed.data.objectType,
      totalCount: parsed.data.totalCount,
      targetIds: parsed.data.targetIds,
      status: parsed.data.targetIds.length > 0 ? 'completed' : 'in_progress',
      skippedItems: [],
      createdAt: at,
      updatedAt: at,
      revertedAt: null,
    }
    await tableOf<AiWriteBatch>('aiwritebatches').put(batch.id, batch)
    await services.writeAudit('ai.batch.create', batch.id, `${batch.skill}:${batch.objectType}:${batch.totalCount}`)
    send(res, 201, { ok: true, batch })
    return true
  }

  if (method === 'POST' && path.startsWith('/tp/api/ai-batches/') && path.endsWith('/revert')) {
    assertHumanUiOrigin(req, 'AI 写入批次整批撤销')
    const id = decodeURIComponent(path.slice('/tp/api/ai-batches/'.length, -'/revert'.length))
    const body = (await readJson(req).catch(() => ({}))) as { credentialId?: string }
    const cred = await consumeOneTimeCredential(domain, body?.credentialId, 'l2_onetime', 'ai_batch_revert', id)
    const batchTable = tableOf<AiWriteBatch>('aiwritebatches')
    const batch = await batchTable.get(id)
    if (!batch) throw new HttpError(404, `AI 写入批次不存在：${id}`)
    if (batch.status === 'reverted') throw new HttpError(409, `批次 ${id} 已撤销`)

    const candidateTables = ['cases', 'businessrules', 'testpoints', 'clarifications', 'docs', 'scenarios', 'webscripts', 'appscripts']
    const skippedItems: Array<{ id: string; reason: string }> = []
    let revertedCount = 0

    for (const targetId of batch.targetIds) {
      let handled = false
      for (const tblName of candidateTables) {
        const tbl = tableOf<Record<string, unknown>>(tblName)
        const rec = await tbl.get(targetId)
        if (!rec) continue
        handled = true
        if (rec.status && rec.status !== 'draft') {
          skippedItems.push({ id: targetId, reason: `状态为 ${String(rec.status)}（非草稿）` })
        } else if (rec.humanEdited === true || rec.updatedBy === 'human') {
          skippedItems.push({ id: targetId, reason: '已被人工编辑' })
        } else {
          let refBlockedReason: string | null = null
          if (tblName === 'scenarios' || tblName === 'webscripts' || tblName === 'appscripts') {
            const refKind = tblName === 'scenarios' ? 'scenario' : tblName === 'webscripts' ? 'web' : 'app'
            try {
              await assertCanDeleteAutomationAsset(rc.tableOf, refKind, targetId)
            } catch (refErr) {
              refBlockedReason = refErr instanceof Error ? refErr.message : '存在强引用禁止撤销删除'
            }
          } else if (tblName === 'docs' || tblName === 'businessrules' || tblName === 'testpoints' || tblName === 'cases') {
            const refKind =
              tblName === 'docs' ? 'doc' : tblName === 'businessrules' ? 'rule' : tblName === 'testpoints' ? 'testpoint' : 'case'
            try {
              await assertCanDeleteFunctionalAsset(rc.tableOf, refKind, targetId)
            } catch (refErr) {
              refBlockedReason = refErr instanceof Error ? refErr.message : '存在下游强引用禁止撤销删除'
            }
          }
          if (refBlockedReason) {
            skippedItems.push({ id: targetId, reason: refBlockedReason })
          } else {
            await tbl.delete?.(targetId)
            revertedCount += 1
          }
        }
        break
      }
      if (!handled) {
        skippedItems.push({ id: targetId, reason: '对象已不存在' })
      }
    }

    const at = nowIso()
    const nextStatus: AiWriteBatch['status'] = skippedItems.length > 0 ? 'partial_reverted' : 'reverted'
    const updated: AiWriteBatch = {
      ...batch,
      status: nextStatus,
      skippedItems,
      updatedAt: at,
      revertedAt: at,
    }
    await batchTable.put(id, updated)
    await services.writeAudit('ai.batch.revert', id, `status=${nextStatus},reverted=${revertedCount},skipped=${skippedItems.length},cred=${cred.id}`)
    send(res, 200, { ok: true, batch: updated, revertedCount, skippedItems })
    return true
  }

  return false
}
