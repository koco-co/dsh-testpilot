/** AI/CLI 生成记录与批次追踪服务。 */

import type { IncomingMessage } from 'node:http'
import type {
  AiGeneration,
  AiGenerationKind,
  AiWriteBatch,
  BusinessRule,
  Clarification,
  GenerationRecord,
  TestPoint,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, isAiOrCliRequest, nowIso, safeStorageKeyPart } from '../core/http.js'
import { collect, nextEntityId, type Domain, type KvTable } from '../core/storage.js'

export function createGenerationTracker(deps: {
  req: IncomingMessage
  store: Domain
  activeProjectId: string
  requestBatchId: string
  requestSkill: string
  tableOf: <T>(tableName: string) => KvTable<T>
  generationRecords: KvTable<GenerationRecord>
  aiGenerations: KvTable<AiGeneration>
  businessRules: KvTable<BusinessRule>
  testpoints: KvTable<TestPoint>
  clarifications: KvTable<Clarification>
}) {
  const {
    req,
    store,
    activeProjectId,
    requestBatchId,
    requestSkill,
    tableOf,
    generationRecords,
    aiGenerations,
    businessRules,
    testpoints,
    clarifications,
  } = deps

  const recordGenerated = async (
    kind: AiGenerationKind,
    ids: string[],
    meta?: { op?: 'create' | 'update'; model?: string; skill?: string; promptVersion?: string },
  ): Promise<void> => {
    if (ids.length === 0) return
    const at = nowIso()
    if (requestBatchId) {
      try {
        const batchTable = tableOf<AiWriteBatch>('aiwritebatches')
        const batch = await batchTable.get(requestBatchId)
        if (batch && batch.status !== 'reverted') {
          const nextTargets = Array.from(new Set([...(batch.targetIds ?? []), ...ids]))
          await batchTable.put(batch.id, {
            ...batch,
            targetIds: nextTargets,
            status: batch.totalCount > 0 && nextTargets.length >= batch.totalCount ? 'completed' : batch.status,
            updatedAt: at,
          })
        }
      } catch {
        /* 批次追踪失败不阻断资产写入 */
      }
    }
    const rawSession = String(req.headers['x-tp-session'] ?? '').trim()
    const sessionId =
      rawSession ||
      (isAiOrCliRequest(req)
        ? requestBatchId
          ? `batch-${safeStorageKeyPart(requestBatchId)}`
          : `cli-${safeStorageKeyPart(meta?.skill || requestSkill || 'general')}-${at.slice(0, 10)}`
        : '')
    if (!sessionId) return
    const merge = (current: string[]): string[] => Array.from(new Set([...current, ...ids]))

    if (kind === 'rule' || kind === 'point' || kind === 'clarification') {
      const key = `GEN-${safeStorageKeyPart(sessionId)}`
      const existing = (await generationRecords.get(key)) ?? null
      const record: GenerationRecord = existing
        ? {
            ...existing,
            ruleIds: kind === 'rule' ? merge(existing.ruleIds) : existing.ruleIds,
            pointIds: kind === 'point' ? merge(existing.pointIds) : existing.pointIds,
            clarificationIds: kind === 'clarification' ? merge(existing.clarificationIds) : existing.clarificationIds,
            updatedAt: at,
          }
        : {
            id: key,
            projectId: activeProjectId,
            sessionId,
            ruleIds: kind === 'rule' ? ids : [],
            pointIds: kind === 'point' ? ids : [],
            clarificationIds: kind === 'clarification' ? ids : [],
            createdAt: at,
            updatedAt: at,
          }
      await generationRecords.put(key, record)
    }

    const existingAll = await collect(aiGenerations)
    const matched = existingAll.find((g) => g.sessionId === sessionId && g.kind === kind) ?? null
    const op = meta?.op ?? 'create'
    if (matched) {
      const existingIds = new Set(matched.items.map((i) => i.assetId))
      const appended = ids
        .filter((assetId) => !existingIds.has(assetId))
        .map((assetId) => ({ assetType: kind, assetId, op, status: 'draft' as const }))
      if (appended.length > 0) {
        await aiGenerations.put(matched.id, {
          ...matched,
          items: [...matched.items, ...appended],
          updatedAt: at,
        })
      }
    } else {
      const aigenId = await nextEntityId(store, DEFAULT_PROJECT_ID, 'aigen')
      await aiGenerations.put(aigenId, {
        id: aigenId,
        projectId: activeProjectId,
        sessionId,
        kind,
        items: ids.map((assetId) => ({ assetType: kind, assetId, op, status: 'draft' as const })),
        model: meta?.model ?? String(req.headers['x-tp-model'] ?? ''),
        skill: meta?.skill ?? String(req.headers['x-tp-skill'] ?? ''),
        promptVersion: meta?.promptVersion ?? '',
        createdAt: at,
        updatedAt: at,
      })
    }
  }

  const describeGeneration = async (
    record: GenerationRecord,
  ): Promise<{ pending: { rules: number; points: number; clarifications: number }; total: number }> => {
    const [ruleRows, pointRows, clarificationRows] = await Promise.all([
      Promise.all(record.ruleIds.map((id) => businessRules.get(id))),
      Promise.all(record.pointIds.map((id) => testpoints.get(id))),
      Promise.all(record.clarificationIds.map((id) => clarifications.get(id))),
    ])
    const pending = {
      rules: ruleRows.filter((item) => item && item.status === 'draft').length,
      points: pointRows.filter((item) => item && item.status === 'draft').length,
      clarifications: clarificationRows.filter((item) => item && item.status === 'open').length,
    }
    return { pending, total: record.ruleIds.length + record.pointIds.length + record.clarificationIds.length }
  }

  return { recordGenerated, describeGeneration }
}
