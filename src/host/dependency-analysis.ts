/**
 * 接口依赖的独立解析与草稿生成（A7）。
 *
 * 规则只补充现有字段名推断未覆盖的语义缺口：
 * - 鉴权头依赖：响应中的 token / accessToken 等字段 → 目标接口的 Authorization / X-API-Key 头；
 * - 同义业务字段：goods<->product、member/customer<->user、trade<->order、class<->category。
 * 输出永远为草稿，不覆盖已有映射，不修改接口定义。
 */

import type { Interface } from '../shared/entities.js'
import { dependencyAuthOf, leafName, type DependencyMapping } from './dependency.js'

export interface DependencyTargetParam {
  name: string
  in: 'path' | 'query' | 'header' | 'body'
}

export interface DependencyDraftProposal {
  sourceInterfaceId: string
  sourceField: string
  targetInterfaceId: string
  targetParam: string
  targetIn: 'path' | 'query' | 'header' | 'body'
  basis: string
  confidence: 'low' | 'medium' | 'high'
  note?: string
}

const AUTH_TARGET_NAMES = new Set([
  'authorization',
  'token',
  'x-token',
  'x-auth-token',
  'x-access-token',
  'access-token',
  'x-api-key',
  'api-key',
  'apikey',
  'x-apikey',
])
const TOKEN_SOURCE_NAMES = new Set(['token', 'accesstoken', 'jwt', 'idtoken', 'sessiontoken', 'sessionid'])
const API_KEY_SOURCE_NAMES = new Set(['apikey', 'accesskey', 'token', 'accesstoken'])

/** 目标接口可被映射的请求参数：params + headers（鉴权头通常只在 headers 中声明）。 */
export function dependencyTargetParamsOf(api: Interface): DependencyTargetParam[] {
  const seen = new Set<string>()
  const out: DependencyTargetParam[] = []
  for (const param of api.params ?? []) {
    const key = `${param.in}:${param.name.trim().toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name: param.name, in: param.in })
  }
  for (const name of Object.keys(api.headers ?? {})) {
    const key = `header:${name.trim().toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name, in: 'header' })
  }
  return out
}

const SYNONYMS: Array<[string, string]> = [
  ['goods', 'product'],
  ['commodity', 'product'],
  ['sku', 'product'],
  ['merchandise', 'product'],
  ['member', 'user'],
  ['customer', 'user'],
  ['buyer', 'user'],
  ['account', 'user'],
  ['trade', 'order'],
  ['purchase', 'order'],
  ['class', 'category'],
  ['kind', 'category'],
]
const SUFFIXES = ['', 'id', 'ids', 'no', 'num', 'number', 'name', 'code', 'key', 'value', 'list', 'type', 'status']

function canonicalLeaf(leaf: string): string {
  for (const [alias, canonical] of SYNONYMS) {
    for (const suffix of SUFFIXES) {
      if (leaf === `${alias}${suffix}`) return `${canonical}${suffix}`
    }
  }
  return leaf
}

function targetKey(interfaceId: string, targetIn: string, targetParam: string): string {
  return `${interfaceId}:${targetIn}:${targetParam.trim().toLowerCase()}`
}

/**
 * 基于当前接口与图谱映射计算独立解析建议。
 * 只补未映射的目标参数，每个目标参数最多一条建议，最多 50 条。
 */
export function proposeDependencyDrafts(
  interfaces: Interface[],
  mappings: Array<Pick<DependencyMapping, 'targetInterfaceId' | 'targetIn' | 'targetParam'>>,
): DependencyDraftProposal[] {
  const sorted = [...interfaces].sort((a, b) => a.id.localeCompare(b.id))
  const mappedTargets = new Set(
    mappings.map((item) => targetKey(item.targetInterfaceId, item.targetIn, item.targetParam)),
  )
  const proposals: DependencyDraftProposal[] = []

  for (const target of sorted) {
    if (proposals.length >= 50) break
    for (const param of dependencyTargetParamsOf(target)) {
      if (proposals.length >= 50) break
      if (mappedTargets.has(targetKey(target.id, param.in, param.name))) continue
      const rawName = param.name.trim().toLowerCase()
      const paramLeaf = leafName(param.name)
      if (!paramLeaf) continue
      const authTarget = param.in === 'header' && AUTH_TARGET_NAMES.has(rawName)
      const paramCanonical = canonicalLeaf(paramLeaf)

      type Candidate = { source: Interface; field: string; sourceLeaf: string; rule: 'auth' | 'alias'; rank: number }
      const candidates: Candidate[] = []
      for (const source of sorted) {
        if (source.id === target.id) continue
        for (const field of source.responseFields) {
          const sourceLeaf = leafName(field)
          if (!sourceLeaf) continue
          if (authTarget) {
            const apiKeyTarget = rawName.includes('api-key') || rawName.includes('apikey')
            const authNames = apiKeyTarget ? API_KEY_SOURCE_NAMES : TOKEN_SOURCE_NAMES
            if (!authNames.has(sourceLeaf)) continue
            candidates.push({ source, field, sourceLeaf, rule: 'auth', rank: authNames.has(sourceLeaf) ? 0 : 1 })
            continue
          }
          if (sourceLeaf === paramLeaf) continue
          if (canonicalLeaf(sourceLeaf) !== paramCanonical) continue
          candidates.push({ source, field, sourceLeaf, rule: 'alias', rank: 0 })
        }
      }
      if (candidates.length === 0) continue
      candidates.sort((a, b) => {
        const moduleA = a.source.module === target.module ? 0 : 1
        const moduleB = b.source.module === target.module ? 0 : 1
        return (
          a.rule.localeCompare(b.rule) ||
          moduleA - moduleB ||
          a.rank - b.rank ||
          a.source.id.localeCompare(b.source.id) ||
          a.field.localeCompare(b.field)
        )
      })
      const best = candidates[0]
      const basis =
        best.rule === 'auth'
          ? `独立解析·鉴权：响应字段「${best.field}」→ ${param.in} 参数「${param.name}」`
          : `独立解析·同义字段：响应字段「${best.field}」→ ${param.in} 参数「${param.name}」`
      proposals.push({
        sourceInterfaceId: best.source.id,
        sourceField: best.field,
        targetInterfaceId: target.id,
        targetParam: param.name,
        targetIn: param.in,
        basis,
        confidence: best.rule === 'auth' ? 'high' : 'low',
        note: `目标鉴权方式：${dependencyAuthOf(target).label}`,
      })
      mappedTargets.add(targetKey(target.id, param.in, param.name))
    }
  }
  return proposals
}
