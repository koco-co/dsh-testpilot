/** 全局与工作区级 L3 安全配置路由（安全限流、白名单、AI 外发开关、自定义脱敏规则）。 */

import { z } from 'zod'
import {
  ALLOWLIST_KIND,
  aiEgressSwitchSchema,
  customRedactRuleSchema,
  globalSecurityLimitsSchema,
} from '../../shared/entities.js'
import { validateAllowlistPattern } from '../../shared/target-url.js'
import {
  HttpError,
  assertHumanUiOrigin,
  getGlobalSecurityLimits,
  getWorkspaceSecurityConfig,
  nowIso,
  readJson,
  saveGlobalSecurityLimits,
  saveWorkspaceSecurityConfig,
  send,
} from '../core/http.js'
import type { RouteContext } from '../core/route-context.js'

const allowlistCreateSchema = z.object({
  kind: ALLOWLIST_KIND,
  pattern: z.string().trim().min(1).max(255),
  note: z.string().max(300).default(''),
  allowSlash16Confirmed: z.boolean().default(false),
})

const redactRuleCreateSchema = customRedactRuleSchema.omit({ id: true })

export async function handleSecurityRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, path, method, domain, activeProjectId, idMatch, services } = rc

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
      throw new HttpError(422, parsed.error.issues[0]?.message ?? '安全限流参数超出合法范围')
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
      throw new HttpError(422, parsed.error.issues[0]?.message ?? 'AI 外发开关参数不合法')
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
      throw new HttpError(422, parsed.error.issues[0]?.message ?? '白名单参数不合法')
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

  const allowlistId = idMatch('/tp/api/security/allowlist/')
  if (allowlistId && method === 'DELETE') {
    assertHumanUiOrigin(req, '工作区安全白名单')
    const current = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const target = current.allowlist.find((item) => item.id === allowlistId)
    if (!target) throw new HttpError(404, `白名单条目 ${allowlistId} 不存在`)
    const saved = await saveWorkspaceSecurityConfig(domain, activeProjectId, {
      ...current,
      allowlist: current.allowlist.filter((item) => item.id !== allowlistId),
    })
    await services.writeAudit('security.allowlist.delete', allowlistId, `${target.kind}:${target.pattern}`)
    send(res, 200, { ok: true, workspaceSecurity: saved })
    return true
  }

  if (method === 'POST' && path === '/tp/api/security/redact-rules') {
    assertHumanUiOrigin(req, '自定义脱敏规则')
    const parsed = redactRuleCreateSchema.safeParse(await readJson(req))
    if (!parsed.success) {
      throw new HttpError(422, parsed.error.issues[0]?.message ?? '脱敏规则参数不合法')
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

  const redactId = idMatch('/tp/api/security/redact-rules/')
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

  return false
}
