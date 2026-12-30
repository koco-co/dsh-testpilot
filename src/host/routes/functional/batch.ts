/** Host 功能测试原子批量写入与幂等缓存辅助。 */

import type { RouteContext } from '../../core/route-context.js'
import { DEFAULT_PROJECT_ID, nowIso, send } from '../../core/http.js'
import { nextEntityId } from '../../core/storage.js'

const BATCH_IDEMPOTENCY_TTL_MS = 15 * 60 * 1000
const batchIdempotencyCache = new Map<string, { at: number; payload: Record<string, unknown> }>()

export async function runAtomicBatch<TInput, TRecord extends { id: string }>(
  rc: RouteContext,
  opts: {
    endpoint: string
    rawBody: unknown
    maxItems?: number
    schema: {
      safeParse: (v: unknown) => { success: boolean; data?: TInput; error?: { issues?: Array<{ message?: string }> } }
    }
    validateExtra?: (data: TInput, index: number) => Promise<string | null>
    idKind: 'tp' | 'case' | 'br' | 'clar'
    buildRecord: (id: string, data: TInput, at: string) => TRecord
    table: { put: (key: string, value: TRecord) => Promise<unknown> }
    recordKind?: 'point' | 'rule' | 'clarification' | 'testcase'
  },
): Promise<boolean> {
  const { res, activeProjectId, domain } = rc
  const { recordGenerated } = rc.services
  const body = (opts.rawBody && typeof opts.rawBody === 'object' ? opts.rawBody : {}) as {
    items?: unknown
    clientRequestId?: unknown
    dryRun?: unknown
  }
  const rawItems = Array.isArray(body.items) ? body.items : null
  const maxItems = opts.maxItems ?? 50
  if (!rawItems || rawItems.length === 0) {
    send(res, 422, {
      ok: false,
      code: 'VALIDATION_FAILED',
      error: 'items 必须是非空数组',
      recoverable: true,
      hint: '请传入至少 1 条待创建记录',
    })
    return true
  }
  if (rawItems.length > maxItems) {
    send(res, 422, {
      ok: false,
      code: 'BATCH_LIMIT_EXCEEDED',
      error: `单次批量最多 ${maxItems} 条`,
      recoverable: true,
      hint: `请将数量控制在 ${maxItems} 条以内分批提交`,
    })
    return true
  }
  const dryRun = body.dryRun === true
  const clientRequestId =
    typeof body.clientRequestId === 'string' && body.clientRequestId.trim() ? body.clientRequestId.trim() : ''
  const cacheKey = clientRequestId ? `${activeProjectId}:${opts.endpoint}:${clientRequestId}` : ''
  const nowMs = Date.now()
  for (const [k, v] of batchIdempotencyCache.entries()) {
    if (nowMs - v.at > BATCH_IDEMPOTENCY_TTL_MS) batchIdempotencyCache.delete(k)
  }
  if (!dryRun && cacheKey) {
    const cached = batchIdempotencyCache.get(cacheKey)
    if (cached && nowMs - cached.at <= BATCH_IDEMPOTENCY_TTL_MS) {
      send(res, 200, { ...cached.payload, idempotentReplay: true })
      return true
    }
  }

  const parsedItems: TInput[] = []
  const failed: Array<{ index: number; code: string; message: string }> = []
  const results: Array<{ index: number; ok: boolean; errors: string[] }> = []
  for (let index = 0; index < rawItems.length; index += 1) {
    const parsed = opts.schema.safeParse(rawItems[index])
    if (!parsed.success || !parsed.data) {
      const msg = parsed.error?.issues?.[0]?.message ?? '参数不合法'
      failed.push({ index, code: 'VALIDATION_FAILED', message: msg })
      results.push({ index, ok: false, errors: [msg] })
      continue
    }
    if (opts.validateExtra) {
      const extraErr = await opts.validateExtra(parsed.data, index)
      if (extraErr) {
        failed.push({ index, code: 'REFERENCE_NOT_FOUND', message: extraErr })
        results.push({ index, ok: false, errors: [extraErr] })
        continue
      }
    }
    parsedItems.push(parsed.data)
    results.push({ index, ok: true, errors: [] })
  }

  if (failed.length > 0) {
    if (dryRun) {
      send(res, 200, { ok: false, dryRun: true, count: rawItems.length, results, failed })
      return true
    }
    send(res, 422, {
      ok: false,
      code: 'VALIDATION_FAILED',
      error: `第 ${failed[0].index + 1} 条校验失败：${failed[0].message}`,
      recoverable: true,
      hint: '批量校验未通过，所有条目均未写入，请修正后重试',
      failed,
    })
    return true
  }

  if (dryRun) {
    send(res, 200, { ok: true, dryRun: true, count: parsedItems.length, results })
    return true
  }

  const at = nowIso()
  const created: TRecord[] = []
  for (const data of parsedItems) {
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, opts.idKind)
    const record = opts.buildRecord(id, data, at)
    await opts.table.put(id, record)
    created.push(record)
  }
  if (opts.recordKind && created.length > 0) {
    await recordGenerated(
      opts.recordKind,
      created.map((r) => r.id),
    )
  }
  const payload: Record<string, unknown> = {
    ok: true,
    count: created.length,
    created,
    items: created,
    idempotentReplay: false,
  }
  if (cacheKey) {
    if (batchIdempotencyCache.size >= 200) {
      const oldest = batchIdempotencyCache.keys().next().value
      if (oldest) batchIdempotencyCache.delete(oldest)
    }
    batchIdempotencyCache.set(cacheKey, { at: nowMs, payload })
  }
  send(res, 201, payload)
  return true
}
