/** 全局与工作区级 L3 安全配置路由（声明式路由 + human-ui L3 守卫，P1-1）。 */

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
import {
  buildPerfPlanBindingPayload,
  buildPlanBindingPayload,
  consumeOneTimeCredential,
  issueHardCredential,
  revokeCredential,
} from '../core/credentials.js'
import { assertCanDeleteAutomationAsset, assertCanDeleteFunctionalAsset } from '../core/references.js'
import { createRouter, defineRoute } from '../core/router.js'
import type { RouteContext } from '../core/route-context.js'
import { collect } from '../core/storage.js'
import { planSuiteIds } from '../core/suite-members.js'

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

const securityRouter = createRouter([
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/security/config',
    guard: 'read',
    handler: async ({ rc }) => {
      const [globalLimits, workspaceSecurity] = await Promise.all([
        getGlobalSecurityLimits(rc.domain),
        getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId),
      ])
      send(rc.res, 200, { ok: true, globalLimits, workspaceSecurity, projectId: rc.activeProjectId })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/security/limits',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '全局安全限流与 APP 生产开关',
    handler: async ({ rc }) => {
      const raw = (await readJson(rc.req)) as Record<string, unknown>
      const current = await getGlobalSecurityLimits(rc.domain)
      const parsed = globalSecurityLimitsSchema.safeParse({ ...current, ...raw })
      if (!parsed.success) throw new HttpError(422, formatZodIssue(parsed.error.issues, '安全限流参数超出合法范围'))
      const saved = await saveGlobalSecurityLimits(rc.domain, parsed.data)
      await rc.services.writeAudit('security.limits.update', 'global-security-limits', JSON.stringify(raw))
      send(rc.res, 200, { ok: true, globalLimits: saved })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/security/egress',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: 'AI 外发数据开关',
    handler: async ({ rc }) => {
      const raw = (await readJson(rc.req)) as Record<string, unknown>
      const current = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const parsed = aiEgressSwitchSchema.safeParse({ ...current.aiEgress, ...raw })
      if (!parsed.success) throw new HttpError(422, formatZodIssue(parsed.error.issues, 'AI 外发开关参数不合法'))
      const saved = await saveWorkspaceSecurityConfig(rc.domain, rc.activeProjectId, {
        ...current,
        aiEgress: parsed.data,
      })
      await rc.services.writeAudit('security.egress.update', rc.activeProjectId, JSON.stringify(parsed.data))
      send(rc.res, 200, { ok: true, workspaceSecurity: saved })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/security/allowlist',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '工作区安全白名单',
    schema: allowlistCreateSchema,
    handler: async ({ rc, body }) => {
      const check = validateAllowlistPattern(body.kind, body.pattern, body.allowSlash16Confirmed)
      if (!check.ok) {
        throw new HttpError(
          422,
          check.message,
          check.requireStrongConfirm ? 'REQUIRE_STRONG_CONFIRM' : 'INVALID_ALLOWLIST',
        )
      }
      const current = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const normalizedPattern = body.pattern.trim().toLowerCase()
      if (current.allowlist.some((item) => item.kind === body.kind && item.pattern === normalizedPattern)) {
        throw new HttpError(422, `白名单已存在相同规则：${normalizedPattern}`)
      }
      const now = nowIso()
      const entry = {
        id: `WL-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        projectId: rc.activeProjectId,
        kind: body.kind,
        pattern: normalizedPattern,
        note: body.note,
        allowSlash16Confirmed: body.allowSlash16Confirmed,
        createdAt: now,
        updatedAt: now,
      }
      const saved = await saveWorkspaceSecurityConfig(rc.domain, rc.activeProjectId, {
        ...current,
        allowlist: [...current.allowlist, entry],
      })
      await rc.services.writeAudit('security.allowlist.add', entry.id, `${entry.kind}:${entry.pattern}`)
      send(rc.res, 201, { ok: true, entry, workspaceSecurity: saved })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/security/allowlist/:id',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '工作区安全白名单',
    handler: async ({ rc, params }) => {
      const current = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const target = current.allowlist.find((item) => item.id === params.id)
      if (!target) throw new HttpError(404, `白名单条目 ${params.id} 不存在`)
      const saved = await saveWorkspaceSecurityConfig(rc.domain, rc.activeProjectId, {
        ...current,
        allowlist: current.allowlist.filter((item) => item.id !== params.id),
      })
      const pausedPlanIds: string[] = []
      for (const plan of await collect(rc.tables.plans)) {
        if (!plan.enabled) continue
        const urlsToCheck: string[] = []
        if (plan.environmentId) {
          const env = (await rc.tables.environments.get(plan.environmentId)) ?? null
          if (env?.baseUrl) urlsToCheck.push(env.baseUrl)
        }
        for (const suiteId of planSuiteIds(plan)) {
          const suite = (await rc.tables.suites.get(suiteId)) ?? null
          if (suite?.kind === 'scenario') {
            for (const sid of suite.scenarioIds) {
              const scn = (await rc.tableOf<Scenario>('scenarios').get(sid)) ?? null
              for (const step of scn?.steps ?? []) {
                const rawUrl =
                  (step as { request?: { url?: string }; url?: string }).request?.url ?? (step as { url?: string }).url
                if (rawUrl && /^https?:/i.test(rawUrl)) urlsToCheck.push(rawUrl)
              }
            }
          }
        }
        if (urlsToCheck.some((u) => !checkTargetUrl(u, saved.allowlist).ok)) {
          await rc.tables.plans.put(plan.id, {
            ...plan,
            enabled: false,
            paused: true,
            lastError: '工作区安全白名单已收紧，目标地址不再满足白名单要求，计划已自动暂停',
            updatedAt: nowIso(),
          })
          rc.services.clearPlanTimer(plan.id)
          pausedPlanIds.push(plan.id)
        }
      }
      for (const pplan of await collect(rc.tableOf<PerfPlan>('perfplans'))) {
        if (!pplan.enabled) continue
        const scn = (await rc.tableOf<PerfScenario>('perfscenarios').get(pplan.scenarioId)) ?? null
        const env = scn?.environmentId
          ? ((await rc.tableOf<Environment>('environments').get(scn.environmentId)) ?? null)
          : null
        const urlsToCheck = [scn?.url, env?.baseUrl].filter((u): u is string => Boolean(u && /^https?:/i.test(u)))
        if (urlsToCheck.some((u) => !checkTargetUrl(u, saved.allowlist).ok)) {
          await rc.tableOf<PerfPlan>('perfplans').put(pplan.id, {
            ...pplan,
            enabled: false,
            paused: true,
            lastError: '工作区安全白名单已收紧，压测目标不再满足白名单要求，计划已自动暂停',
            updatedAt: nowIso(),
          })
          rc.services.clearPerfPlanTimer(pplan.id)
          pausedPlanIds.push(pplan.id)
        }
      }
      await rc.services.writeAudit(
        'security.allowlist.delete',
        params.id,
        `${target.kind}:${target.pattern}${pausedPlanIds.length > 0 ? `,paused=${pausedPlanIds.join('|')}` : ''}`,
      )
      send(rc.res, 200, { ok: true, workspaceSecurity: saved, pausedPlanIds })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/security/redact-rules',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '自定义脱敏规则',
    schema: redactRuleCreateSchema,
    handler: async ({ rc, body }) => {
      if (body.pattern) {
        try {
          new RegExp(body.pattern)
        } catch {
          throw new HttpError(422, '脱敏正则格式不合法')
        }
      }
      const current = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const rule = { id: `RED-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, ...body }
      const saved = await saveWorkspaceSecurityConfig(rc.domain, rc.activeProjectId, {
        ...current,
        customRedactRules: [...current.customRedactRules, rule],
      })
      await rc.services.writeAudit('security.redact.add', rule.id, rule.fieldName)
      send(rc.res, 201, { ok: true, rule, workspaceSecurity: saved })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/security/redact-rules/:id',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '自定义脱敏规则',
    handler: async ({ rc, params }) => {
      const current = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      if (!current.customRedactRules.some((r) => r.id === params.id)) {
        throw new HttpError(404, `脱敏规则 ${params.id} 不存在`)
      }
      const saved = await saveWorkspaceSecurityConfig(rc.domain, rc.activeProjectId, {
        ...current,
        customRedactRules: current.customRedactRules.filter((r) => r.id !== params.id),
      })
      await rc.services.writeAudit('security.redact.delete', params.id)
      send(rc.res, 200, { ok: true, workspaceSecurity: saved })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/credentials/issue',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '确认凭证签发',
    schema: credentialIssueSchema,
    handler: async ({ rc, body }) => {
      let bindingPayload = body.bindingPayload
      if (body.kind === 'l2_plan_auth' && bindingPayload === undefined) {
        if (body.targetId.startsWith('PPLAN-')) {
          const pplan = await rc.tableOf<PerfPlan>('perfplans').get(body.targetId)
          if (!pplan) throw new HttpError(404, `压测计划不存在：${body.targetId}`)
          bindingPayload = await buildPerfPlanBindingPayload(rc.domain, rc.tableOf, rc.activeProjectId, pplan)
        } else {
          const plan = await rc.tables.plans.get(body.targetId)
          if (!plan) throw new HttpError(404, `执行计划不存在：${body.targetId}`)
          bindingPayload = await buildPlanBindingPayload(rc.domain, rc.tableOf, rc.activeProjectId, plan)
        }
      }
      const credential = await issueHardCredential(rc.domain, {
        projectId: rc.activeProjectId,
        kind: body.kind,
        action: body.action,
        targetId: body.targetId,
        bindingPayload,
      })
      await rc.services.writeAudit(
        'credential.issue',
        credential.id,
        `${credential.kind}:${credential.action}:${credential.targetId}`,
      )
      send(rc.res, 201, { ok: true, credential })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/credentials',
    guard: 'read',
    handler: async ({ rc }) => {
      const items: CredentialRecord[] = []
      for await (const [k, raw] of rc.domain.table<unknown>('settings').entries()) {
        const v = unwrapSettingValue<CredentialRecord>(raw)
        if ((k.startsWith('cred-') || k.startsWith('cred:')) && v && typeof v === 'object') {
          if (!v.projectId || v.projectId === rc.activeProjectId) items.push(v)
        }
      }
      items.sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/credentials/:id/revoke',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '作废确认凭证',
    handler: async ({ rc, params }) => {
      await revokeCredential(rc.domain, params.id)
      await rc.services.writeAudit('credential.revoke', params.id)
      send(rc.res, 200, { ok: true })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/audit-logs/cleanup',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '审计日志过期清理',
    handler: async ({ rc }) => {
      const limits = await getGlobalSecurityLimits(rc.domain)
      const cutoff = new Date(Date.now() - limits.auditRetentionDays * 24 * 60 * 60 * 1000).toISOString()
      const table = rc.tableOf<AuditLogRecord>('auditlogs')
      let removed = 0
      for (const row of await collect(table)) {
        if (row.at < cutoff) {
          await table.delete?.(row.id)
          removed += 1
        }
      }
      send(rc.res, 200, { ok: true, removed, retentionDays: limits.auditRetentionDays })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/audit-logs',
    guard: 'read',
    handler: async ({ rc }) => {
      const actorFilter = rc.url.searchParams.get('actor')?.trim() ?? ''
      const batchFilter = rc.url.searchParams.get('batchId')?.trim() ?? ''
      const q = rc.url.searchParams.get('q')?.trim().toLowerCase() ?? ''
      const rows = (await collect(rc.tableOf<AuditLogRecord>('auditlogs')))
        .filter((row) => {
          if (actorFilter && (row.actor ?? 'human') !== actorFilter) return false
          if (batchFilter && row.batchId !== batchFilter) return false
          if (q && !`${row.action} ${row.target} ${row.detail}`.toLowerCase().includes(q)) return false
          return true
        })
        .sort((a, b) => b.at.localeCompare(a.at))
      send(rc.res, 200, { ok: true, ...paginateItems(rows, rc.url.searchParams, 50, 200) })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/ai-batches',
    guard: 'read',
    handler: async ({ rc }) => {
      const items = (await collect(rc.tableOf<AiWriteBatch>('aiwritebatches')))
        .filter((b) => !b.projectId || b.projectId === rc.activeProjectId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/ai-batches',
    guard: 'write',
    schema: aiBatchCreateSchema,
    handler: async ({ rc, body }) => {
      const limits = await getGlobalSecurityLimits(rc.domain)
      if (body.totalCount > limits.l1BatchConfirmThreshold) {
        await consumeOneTimeCredential(rc.domain, body.credentialId, 'l1_batch_confirm', 'ai_batch_write', body.skill)
      }
      const at = nowIso()
      const batch: AiWriteBatch = {
        id: `AIB-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        projectId: rc.activeProjectId,
        skill: body.skill,
        objectType: body.objectType,
        totalCount: body.totalCount,
        targetIds: body.targetIds,
        status: body.targetIds.length > 0 ? 'completed' : 'in_progress',
        skippedItems: [],
        createdAt: at,
        updatedAt: at,
        revertedAt: null,
      }
      await rc.tableOf<AiWriteBatch>('aiwritebatches').put(batch.id, batch)
      await rc.services.writeAudit(
        'ai.batch.create',
        batch.id,
        `${batch.skill}:${batch.objectType}:${batch.totalCount}`,
      )
      send(rc.res, 201, { ok: true, batch })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/ai-batches/:id/revert',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: 'AI 写入批次整批撤销',
    handler: async ({ rc, params }) => {
      const body = (await readJson(rc.req).catch(() => ({}))) as { credentialId?: string }
      const cred = await consumeOneTimeCredential(
        rc.domain,
        body?.credentialId,
        'l2_onetime',
        'ai_batch_revert',
        params.id,
      )
      const batchTable = rc.tableOf<AiWriteBatch>('aiwritebatches')
      const batch = await batchTable.get(params.id)
      if (!batch) throw new HttpError(404, `AI 写入批次不存在：${params.id}`)
      if (batch.status === 'reverted') throw new HttpError(409, `批次 ${params.id} 已撤销`)

      const candidateTables = [
        'cases',
        'businessrules',
        'testpoints',
        'clarifications',
        'docs',
        'scenarios',
        'webscripts',
        'appscripts',
      ]
      const skippedItems: Array<{ id: string; reason: string }> = []
      let revertedCount = 0

      for (const targetId of batch.targetIds) {
        let handled = false
        for (const tblName of candidateTables) {
          const tbl = rc.tableOf<Record<string, unknown>>(tblName)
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
            } else if (
              tblName === 'docs' ||
              tblName === 'businessrules' ||
              tblName === 'testpoints' ||
              tblName === 'cases'
            ) {
              const refKind =
                tblName === 'docs'
                  ? 'doc'
                  : tblName === 'businessrules'
                    ? 'rule'
                    : tblName === 'testpoints'
                      ? 'testpoint'
                      : 'case'
              try {
                await assertCanDeleteFunctionalAsset(rc.tableOf, refKind, targetId)
              } catch (refErr) {
                refBlockedReason = refErr instanceof Error ? refErr.message : '存在下游强引用禁止撤销删除'
              }
            }
            if (refBlockedReason) skippedItems.push({ id: targetId, reason: refBlockedReason })
            else {
              await tbl.delete?.(targetId)
              revertedCount += 1
            }
          }
          break
        }
        if (!handled) skippedItems.push({ id: targetId, reason: '对象已不存在' })
      }

      const at = nowIso()
      const nextStatus: AiWriteBatch['status'] = skippedItems.length > 0 ? 'partial_reverted' : 'reverted'
      const updated: AiWriteBatch = { ...batch, status: nextStatus, skippedItems, updatedAt: at, revertedAt: at }
      await batchTable.put(params.id, updated)
      await rc.services.writeAudit(
        'ai.batch.revert',
        params.id,
        `status=${nextStatus},reverted=${revertedCount},skipped=${skippedItems.length},cred=${cred.id}`,
      )
      send(rc.res, 200, { ok: true, batch: updated, revertedCount, skippedItems })
    },
  }),
])

export async function handleSecurityRoutes(rc: RouteContext): Promise<boolean> {
  if (await securityRouter(rc)) return true
  if (rc.path === '/tp/api/audit-logs' || rc.path.startsWith('/tp/api/audit-logs/')) {
    if (rc.method !== 'GET') {
      throw new HttpError(
        403,
        'L3 安全红线：操作审计日志防篡改，禁止任何角色或命令行新增、修改或单条删除',
        'L3_FORBIDDEN',
      )
    }
  }
  return false
}
