/**
 * A22：接口自愈修复方案与运行元数据契约。
 * 纯声明式数据结构，供宿主校验 AI 输出、持久化运行证据与客户端展示复用。
 */
import { z } from 'zod'
import { assertionSchema, extractRuleSchema, interfaceSchema, scenarioSchema } from './api.js'

export const SELF_HEAL_STATUS = z.enum(['passed', 'failed', 'blocked'])
export const SELF_HEAL_CLASSIFICATION = z.enum(['script_or_contract', 'env_or_flaky', 'real_defect', 'blocked'])

export const selfHealStepPatchSchema = z.object({
  nodeId: z.string().regex(/^[NPT]\d{1,3}$/),
  assertions: z.array(assertionSchema).max(20).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().max(200_000).nullable().optional(),
  extracts: z.array(extractRuleSchema).max(20).optional(),
})

export const selfHealInterfacePatchSchema = z.object({
  assertions: z.array(assertionSchema).max(20).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().max(200_000).nullable().optional(),
  extracts: z.array(extractRuleSchema).max(20).optional(),
})

export const selfHealProposalSchema = z.object({
  fixable: z.boolean(),
  classification: SELF_HEAL_CLASSIFICATION,
  summary: z.string().max(2000),
  rootCause: z.string().max(2000),
  evidence: z.array(z.string().max(1000)).max(10).default([]),
  suggestions: z.array(z.string().max(1000)).max(10).default([]),
  patchDescription: z.string().max(1000).default(''),
  blockedReason: z.string().max(1000).default(''),
  stepPatches: z.array(selfHealStepPatchSchema).max(30).default([]),
  interfacePatch: selfHealInterfacePatchSchema.optional(),
})
export type SelfHealProposal = z.infer<typeof selfHealProposalSchema>

export const selfHealPatchedInterfaceSchema = z.object({
  assetId: z.string().regex(/^API-\d{3,}$/),
  patch: selfHealInterfacePatchSchema,
})

export const selfHealPrevSnapshotSchema = z.object({
  assetKind: z.enum(['web', 'app', 'scenario', 'interface']),
  assetId: z.string().min(1),
  previousVersion: z.number().int().min(1),
  previousSource: z.string().optional(),
  previousUpdatedAt: z.string(),
  previousScenario: scenarioSchema.optional(),
  previousInterface: interfaceSchema.optional(),
})
export type SelfHealPrevSnapshot = z.infer<typeof selfHealPrevSnapshotSchema>
