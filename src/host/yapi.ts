/**
 * YApi 导出 JSON 轻量解析器（A4）。
 *
 * 兼容两类常见 YApi 导出结构：
 * 1. 按分类分组：`[{ name: "用户", list: [{ title, method, path, req_query, req_headers, req_params, req_body_other, res_body, desc }] }]`
 * 2. 扁平接口列表：`[{ title, method, path, ... }]`
 */
import { asRecord } from '../shared/utils.js'
import type { ImportedInterface, ImportedParam, ImportResult } from './openapi.js'

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

function isYApiInterfaceItem(value: unknown): boolean {
  const rec = asRecord(value)
  const method = typeof rec.method === 'string' ? rec.method.toUpperCase() : ''
  const path = typeof rec.path === 'string' ? rec.path.trim() : ''
  if (!HTTP_METHODS.has(method) || !path.startsWith('/')) return false
  return (
    'title' in rec ||
    'req_query' in rec ||
    'req_headers' in rec ||
    'req_params' in rec ||
    'req_body_other' in rec ||
    'req_body_form' in rec ||
    'res_body' in rec ||
    'catid' in rec
  )
}

export function isYApiJson(text: string): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return false
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return false
  const first = asRecord(parsed[0])
  if (Array.isArray(first.list) && first.list.some((item) => isYApiInterfaceItem(item))) return true
  return isYApiInterfaceItem(parsed[0])
}

function collectJsonFields(raw: unknown, prefix = '', depth = 0, out: Set<string> = new Set()): Set<string> {
  if (depth > 2 || out.size >= 80 || !raw || typeof raw !== 'object') return out
  const rec = asRecord(raw)
  if (rec.properties && typeof rec.properties === 'object') {
    for (const [key, prop] of Object.entries(asRecord(rec.properties))) {
      const full = prefix ? `${prefix}.${key}` : key
      out.add(full)
      const propRec = asRecord(prop)
      if (propRec.type === 'object' || propRec.properties) collectJsonFields(propRec, full, depth + 1, out)
      if (propRec.type === 'array' && propRec.items) collectJsonFields(propRec.items, full, depth + 1, out)
    }
    return out
  }
  if (Array.isArray(raw)) {
    if (raw.length > 0) collectJsonFields(raw[0], prefix, depth, out)
    return out
  }
  for (const [key, value] of Object.entries(rec)) {
    const full = prefix ? `${prefix}.${key}` : key
    out.add(full)
    if (value && typeof value === 'object') collectJsonFields(value, full, depth + 1, out)
  }
  return out
}

function tryParseJson(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function parseYApiJson(text: string, meta?: { fileName?: string }): ImportResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('YApi JSON 解析失败：不是合法 JSON')
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('YApi JSON 不能为空数组')
  }

  const groups: Array<{ module: string; items: unknown[] }> = []
  const first = asRecord(parsed[0])
  if (Array.isArray(first.list)) {
    for (const group of parsed) {
      const g = asRecord(group)
      const modName = typeof g.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 80) : '默认'
      if (Array.isArray(g.list)) groups.push({ module: modName, items: g.list })
    }
  } else {
    groups.push({ module: '默认', items: parsed })
  }

  const interfaces: ImportedInterface[] = []
  let skipped = 0
  for (const group of groups) {
    for (const rawItem of group.items) {
      if (interfaces.length >= 500) throw new Error('接口数量超过 500 上限，请拆分文档')
      const rec = asRecord(rawItem)
      const method = typeof rec.method === 'string' ? rec.method.toUpperCase() : ''
      const path = typeof rec.path === 'string' ? rec.path.trim() : ''
      if (!HTTP_METHODS.has(method) || !path.startsWith('/')) {
        skipped += 1
        continue
      }
      const params: ImportedParam[] = []
      const seenParams = new Set<string>()
      const addParam = (name: string, loc: ImportedParam['in'], required: boolean, type?: ImportedParam['type']) => {
        const clean = name.trim()
        if (!clean || seenParams.has(`${loc}:${clean}`)) return
        seenParams.add(`${loc}:${clean}`)
        params.push({ name: clean, in: loc, required, ...(type ? { type } : {}) })
      }
      for (const p of Array.isArray(rec.req_params) ? rec.req_params : []) {
        const pr = asRecord(p)
        if (typeof pr.name === 'string') addParam(pr.name, 'path', true, 'string')
      }
      for (const q of Array.isArray(rec.req_query) ? rec.req_query : []) {
        const qr = asRecord(q)
        if (typeof qr.name === 'string') addParam(qr.name, 'query', String(qr.required ?? '0') === '1', 'string')
      }
      const headers: Record<string, string> = {}
      for (const hdr of Array.isArray(rec.req_headers) ? rec.req_headers : []) {
        const hr = asRecord(hdr)
        const hName = typeof hr.name === 'string' ? hr.name.trim() : ''
        if (!hName) continue
        if (/^(authorization|cookie|x-api-key)$/i.test(hName)) {
          headers[hName] = '{{TP_TOKEN}}'
        } else if (typeof hr.value === 'string' && hr.value.trim()) {
          headers[hName] = hr.value.trim()
        }
        addParam(hName, 'header', String(hr.required ?? '0') === '1', 'string')
      }
      let body = ''
      const bodyJson = tryParseJson(rec.req_body_other)
      if (bodyJson && typeof bodyJson === 'object') {
        const bodyFields = collectJsonFields(bodyJson)
        for (const f of bodyFields) addParam(f, 'body', false)
        const recBody = asRecord(bodyJson)
        if (!recBody.properties) body = JSON.stringify(bodyJson, null, 2).slice(0, 200_000)
      }
      const resJson = tryParseJson(rec.res_body)
      const responseFields = resJson ? Array.from(collectJsonFields(resJson)) : []
      const responseExamples =
        resJson && !asRecord(resJson).properties ? [JSON.stringify(resJson).slice(0, 2000)] : []

      const name =
        (typeof rec.title === 'string' && rec.title.trim()) ||
        `${method} ${path}`
      const summary =
        (typeof rec.desc === 'string' && rec.desc.trim()) ||
        (typeof rec.markdown === 'string' && rec.markdown.trim()) ||
        name
      interfaces.push({
        name: name.slice(0, 120),
        method: method as ImportedInterface['method'],
        protocol: 'http',
        path,
        module: group.module,
        summary: summary.slice(0, 2000),
        params,
        responseFields,
        responseExamples,
        ...(body ? { body } : {}),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        docSource: {
          title: meta?.fileName || 'YApi',
          fileName: meta?.fileName || undefined,
        },
      })
    }
  }
  if (interfaces.length === 0) throw new Error('YApi JSON 中没有可导入的接口定义')
  return { title: meta?.fileName ? meta.fileName.replace(/\.json$/i, '') : 'YApi', version: '', interfaces, skipped }
}
