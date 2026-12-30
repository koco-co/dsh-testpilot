/**
 * 工作区 E2E / 调试残留资产清理脚本（#391）。
 *
 * 默认仅做只读预览（--dry-run），显式传入 --apply 才执行删除。
 * 自动保护被缺陷、套件、计划、用例及保留节点流引用的资产，按引用反序删除：
 *   runs → scenarios → interfaces / webscripts / appscripts / perf/scenarios / environments
 *
 * 用法示例：
 *   # 预览 testpilot-ws 残留（不删数据）
 *   node scripts/cleanup-test-artifacts.mjs --workspace <workspaceId>
 *
 *   # 仅预览早于指定日期的残留
 *   node scripts/cleanup-test-artifacts.mjs --workspace <workspaceId> --before 2026-12-20
 *
 *   # 确认清单后执行清理（含磁盘运行产物）
 *   node scripts/cleanup-test-artifacts.mjs --workspace <workspaceId> --delete-artifacts --apply
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { bootstrapTpApi, resolveHostWebToken } from './dsh-bootstrap.mjs'

const args = process.argv.slice(2)
function getArg(name, fallback = '') {
  const idx = args.indexOf(`--${name}`)
  return idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : fallback
}
const APPLY = args.includes('--apply')
const DELETE_ARTIFACTS = args.includes('--delete-artifacts')
const WORKSPACE_ID = getArg('workspace', '').trim()
const BASE = getArg('base', 'http://127.0.0.1:7801').replace(/\/$/, '')
const BEFORE_RAW = getArg('before', '').trim()
const BEFORE_MS = BEFORE_RAW ? Date.parse(BEFORE_RAW) : null
const PREFIXES = getArg('prefixes', 'E2E_,SMOKE_,UI_AUDIT_,TMP_,E2E表格导入用例-')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

if (!WORKSPACE_ID) {
  console.error('缺少必填参数：--workspace <workspaceId>（为防误删默认工作区，必须显式指定）')
  process.exit(1)
}
if (BEFORE_RAW && !Number.isFinite(BEFORE_MS)) {
  console.error(`无效的 --before 日期：${BEFORE_RAW}（示例：2026-12-20 或 2026-12-20T00:00:00Z）`)
  process.exit(1)
}

function resolveTokens() {
  const explicit = getArg('token', process.env.TP_TOKEN || '').trim()
  if (explicit) return { token: explicit }
  const runtimePath = join(homedir(), '.cache', 'dsh-testpilot', 'runtime.json')
  if (existsSync(runtimePath)) {
    const data = JSON.parse(readFileSync(runtimePath, 'utf8'))
    if (data?.token) return { token: String(data.token) }
  }
  return { token: '' }
}

function matchesPrefix(text) {
  const s = String(text || '').trim()
  if (!s) return false
  const upper = s.toUpperCase()
  return PREFIXES.some((p) => upper.startsWith(p.toUpperCase()))
}

function matchesBefore(isoText) {
  if (BEFORE_MS === null) return true
  if (!isoText) return false
  const ms = Date.parse(String(isoText))
  return Number.isFinite(ms) && ms < BEFORE_MS
}

function isE2eUrl(url) {
  const s = String(url || '')
  return /\/e2e(\/|_|$|\?)/i.test(s) || /e2e_curl_check/i.test(s)
}

async function main() {
  const hostLog = getArg('host-log', '/tmp/tp-audit/host-7801.log')
  const webToken = resolveHostWebToken({ explicit: getArg('web-token', ''), hostLog })
  const { token: rtToken } = resolveTokens()
  let boot = { token: '', uiNonce: '' }
  try {
    boot = await bootstrapTpApi(BASE, { webToken })
  } catch (err) {
    if (!rtToken) throw err
  }
  const headers = {
    'x-tp-token': boot.token || rtToken,
    'x-tp-ui-nonce': boot.uiNonce || '',
    'content-type': 'application/json',
  }
  const withWs = (path) =>
    `${BASE}${path}${path.includes('?') ? '&' : '?'}workspaceId=${encodeURIComponent(WORKSPACE_ID)}`

  async function apiGet(path) {
    const res = await fetch(withWs(path), { headers })
    const data = await res.json()
    if (!res.ok) throw new Error(`GET ${path} failed (${res.status}): ${data?.error || JSON.stringify(data)}`)
    return data
  }

  async function apiDelete(path) {
    const res = await fetch(withWs(path), { method: 'DELETE', headers })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(`DELETE ${path} failed (${res.status}): ${data?.error || res.statusText}`)
    }
  }

  async function fetchAllRuns() {
    const all = []
    for (let offset = 0; ; offset += 100) {
      const data = await apiGet(`/tp/api/runs?limit=100&offset=${offset}`)
      const items = data.items || []
      all.push(...items)
      if (!data.hasMore || items.length === 0) break
    }
    return all
  }

  const [envsRes, ifacesRes, scnsRes, suitesRes, plansRes, webRes, appRes, perfRes, casesRes, defectsRes, allRuns] =
    await Promise.all([
      apiGet('/tp/api/environments'),
      apiGet('/tp/api/interfaces?limit=1000'),
      apiGet('/tp/api/scenarios?limit=1000'),
      apiGet('/tp/api/suites'),
      apiGet('/tp/api/plans'),
      apiGet('/tp/api/webscripts?limit=1000'),
      apiGet('/tp/api/appscripts?limit=1000'),
      apiGet('/tp/api/perf/scenarios?limit=1000'),
      apiGet('/tp/api/cases?limit=1000'),
      apiGet('/tp/api/defects?limit=1000'),
      fetchAllRuns(),
    ])

  const envs = envsRes.items || []
  const ifaces = ifacesRes.items || []
  const scns = scnsRes.items || []
  const suites = suitesRes.items || []
  const plans = plansRes.items || []
  const webScripts = webRes.items || []
  const appScripts = appRes.items || []
  const perfScns = perfRes.items || []
  const cases = casesRes.items || []
  const defects = defectsRes.items || []

  // 构建受保护引用集合，避免误删缺陷证据或正式资产引用
  const protectedRunIds = new Set(defects.map((d) => d.runId).filter(Boolean))
  const protectedScnIds = new Set([
    ...suites.flatMap((s) => s.scenarioIds || []),
    ...cases.map((c) => c.scenarioId).filter(Boolean),
  ])
  const protectedWebIds = new Set([
    ...suites.flatMap((s) => s.webScriptIds || []),
    ...cases.map((c) => c.webScriptId).filter(Boolean),
  ])
  const protectedAppIds = new Set([
    ...suites.flatMap((s) => s.appScriptIds || []),
    ...cases.map((c) => c.appScriptId).filter(Boolean),
  ])
  const protectedEnvIds = new Set(plans.map((p) => p.environmentId).filter(Boolean))
  const protectedIfaceIds = new Set(cases.map((c) => c.interfaceId).filter(Boolean))
  const protectedCaseIds = new Set(allRuns.map((r) => r.sourceCaseId).filter(Boolean))

  const delCases = cases.filter(
    (c) =>
      !protectedCaseIds.has(c.id) &&
      c.status === 'draft' &&
      !c.moduleId &&
      !c.testPointId &&
      !c.interfaceId &&
      !c.scenarioId &&
      !c.webScriptId &&
      !c.appScriptId &&
      matchesPrefix(c.title) &&
      matchesBefore(c.updatedAt || c.createdAt),
  )

  const delScns = scns.filter(
    (s) => !protectedScnIds.has(s.id) && matchesPrefix(s.name) && matchesBefore(s.updatedAt || s.createdAt),
  )
  const delScnIds = new Set(delScns.map((s) => s.id))
  // 保留节点流引用的接口也必须保护
  for (const s of scns) {
    if (delScnIds.has(s.id)) continue
    for (const step of s.steps || []) {
      if (step?.interfaceId) protectedIfaceIds.add(step.interfaceId)
    }
  }

  const delIfaces = ifaces.filter(
    (i) =>
      !protectedIfaceIds.has(i.id) &&
      (matchesPrefix(i.name) || isE2eUrl(i.path)) &&
      matchesBefore(i.updatedAt || i.createdAt),
  )
  const delIfaceIds = new Set(delIfaces.map((i) => i.id))

  const delWebs = webScripts.filter(
    (w) => !protectedWebIds.has(w.id) && matchesPrefix(w.name) && matchesBefore(w.updatedAt || w.createdAt),
  )
  const delApps = appScripts.filter(
    (a) => !protectedAppIds.has(a.id) && matchesPrefix(a.name) && matchesBefore(a.updatedAt || a.createdAt),
  )
  const delPerfs = perfScns.filter(
    (p) => (matchesPrefix(p.name) || isE2eUrl(p.url)) && matchesBefore(p.updatedAt || p.createdAt),
  )
  const delEnvs = envs.filter(
    (e) => !protectedEnvIds.has(e.id) && matchesPrefix(e.name) && matchesBefore(e.updatedAt || e.createdAt),
  )

  const delRuns = allRuns.filter((r) => {
    if (protectedRunIds.has(r.id)) return false
    if (!matchesBefore(r.startedAt)) return false
    const url = String(r.request?.url || '')
    const scnMatch = /^scenario:\/\/(SCN-\d+)$/.exec(url)
    if (r.interfaceId && delIfaceIds.has(r.interfaceId)) return true
    if (scnMatch && delScnIds.has(scnMatch[1])) return true
    if (isE2eUrl(url)) return true
    return false
  })

  const plan = [
    {
      label: 'runs',
      items: delRuns,
      total: allRuns.length,
      sample: (x) => `${x.id} (${x.kind}) ${String(x.request?.url || '').slice(0, 48)}`,
      del: (x) => `/tp/api/runs/${encodeURIComponent(x.id)}${DELETE_ARTIFACTS ? '?deleteArtifacts=1' : ''}`,
    },
    {
      label: 'cases',
      items: delCases,
      total: cases.length,
      sample: (x) => `${x.id} ${x.title}`,
      del: (x) => `/tp/api/cases/${encodeURIComponent(x.id)}`,
    },
    {
      label: 'scenarios',
      items: delScns,
      total: scns.length,
      sample: (x) => `${x.id} ${x.name}`,
      del: (x) => `/tp/api/scenarios/${encodeURIComponent(x.id)}`,
    },
    {
      label: 'interfaces',
      items: delIfaces,
      total: ifaces.length,
      sample: (x) => `${x.id} ${x.method} ${x.path} (${x.name})`,
      del: (x) => `/tp/api/interfaces/${encodeURIComponent(x.id)}`,
    },
    {
      label: 'webscripts',
      items: delWebs,
      total: webScripts.length,
      sample: (x) => `${x.id} ${x.name}`,
      del: (x) => `/tp/api/webscripts/${encodeURIComponent(x.id)}`,
    },
    {
      label: 'appscripts',
      items: delApps,
      total: appScripts.length,
      sample: (x) => `${x.id} ${x.name}`,
      del: (x) => `/tp/api/appscripts/${encodeURIComponent(x.id)}`,
    },
    {
      label: 'perf/scenarios',
      items: delPerfs,
      total: perfScns.length,
      sample: (x) => `${x.id} ${x.name}`,
      del: (x) => `/tp/api/perf/scenarios/${encodeURIComponent(x.id)}`,
    },
    {
      label: 'environments',
      items: delEnvs,
      total: envs.length,
      sample: (x) => `${x.id} (${x.scope || 'api'}) ${x.name}`,
      del: (x) => `/tp/api/environments/${encodeURIComponent(x.id)}`,
    },
  ]

  console.log(`工作区：${WORKSPACE_ID} | 模式：${APPLY ? 'APPLY（实际删除）' : 'DRY-RUN（仅预览）'}`)
  console.log(
    `匹配前缀：${PREFIXES.join(', ')}${BEFORE_RAW ? ` | 早于：${BEFORE_RAW}` : ''}${DELETE_ARTIFACTS ? ' | 同步清理磁盘产物' : ''}`,
  )
  console.log(
    `受保护引用：runs=${protectedRunIds.size} scenarios=${protectedScnIds.size} interfaces=${protectedIfaceIds.size} envs=${protectedEnvIds.size}`,
  )
  console.log('---')
  let totalMatched = 0
  for (const group of plan) {
    totalMatched += group.items.length
    console.log(
      `${group.label}: 命中 ${group.items.length} / 总计 ${group.total}（保留 ${group.total - group.items.length}）`,
    )
    for (const s of group.items.slice(0, 5)) {
      console.log(`  - ${group.sample(s)}`)
    }
    if (group.items.length > 5) console.log(`  … 其余 ${group.items.length - 5} 条`)
  }
  console.log('---')
  console.log(`合计命中：${totalMatched} 条`)

  if (!APPLY) {
    console.log('当前为 DRY-RUN 预览模式，未删除任何数据。确认无误后追加 --apply 执行清理。')
    return
  }

  let deleted = 0
  const failures = []
  for (const group of plan) {
    for (const item of group.items) {
      try {
        await apiDelete(group.del(item))
        deleted += 1
      } catch (err) {
        failures.push(`${group.label}:${item.id} -> ${err.message}`)
      }
    }
  }
  console.log(`清理完成：成功删除 ${deleted} 条，失败 ${failures.length} 条`)
  if (failures.length > 0) {
    for (const f of failures.slice(0, 20)) console.error(`  ! ${f}`)
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
