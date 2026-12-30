/**
 * 审计工作区确定性种子脚本（#517）：
 * 为指定审计工作区（如 testpilot-ws）幂等预置最小回归样本，消除
 * contrast-audit（禁用控件 ≥ 20 + 数据库连接）、error-boundary-audit（缺陷行）
 * 与 test:e2e（E2E 21 APP 串行套件通过记录 / E2E 22 评审通过用例 / E2E 23 数据库搜索）的前置阻塞。
 *
 * 默认仅做只读预览（DRY-RUN）；显式传入 --apply 执行写入；传入 --cleanup 清理全部 AUDIT_SEED_ 样本。
 *
 * 用法示例：
 *   node scripts/seed-audit-workspace.mjs --workspace <workspaceId>
 *   node scripts/seed-audit-workspace.mjs --workspace <workspaceId> --apply
 *   node scripts/seed-audit-workspace.mjs --workspace <workspaceId> --cleanup
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { bootstrapTpApi, resolveHostWebToken } from './dsh-bootstrap.mjs'

const SEED_PREFIX = 'AUDIT_SEED_'
const SEED_DB_NAME = `${SEED_PREFIX}本地SQLite`
const SEED_MODULE_NAME = `${SEED_PREFIX}回归基线模块`
const SEED_CASE_TITLE = `${SEED_PREFIX}已评审功能用例`
const SEED_DEFECT_TITLE = `${SEED_PREFIX}详情抽屉回归缺陷`
const SEED_APP_SCRIPT_NAME = `${SEED_PREFIX}登录回归脚本`
const SEED_APP_SUITE_NAME = `${SEED_PREFIX}APP串行套件`
/** 补足功能模块 / 用例 / 缺陷各 11 条（> Pager 最小档 10），让分页控件在 contrast-audit 中覆盖禁用态并达 ≥ 20 门槛。 */
const PAGER_SEED_COUNT = 11
const pagerName = (kind, index) => `${SEED_PREFIX}分页基线${kind}_${String(index).padStart(2, '0')}`
const SEED_SQLITE_DIR = join(homedir(), '.cache', 'dsh-testpilot', 'audit-seed')
const SEED_SQLITE_PATH = join(SEED_SQLITE_DIR, 'audit-demo.sqlite')

const args = process.argv.slice(2)
function getArg(name, fallback = '') {
  const idx = args.indexOf(`--${name}`)
  return idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : fallback
}

const APPLY = args.includes('--apply')
const CLEANUP = args.includes('--cleanup')
if (APPLY && CLEANUP) {
  console.error('参数冲突：--apply 与 --cleanup 不能同时指定')
  process.exit(1)
}
const WORKSPACE_ID = getArg('workspace', '').trim()
const BASE = getArg('base', 'http://127.0.0.1:7801').replace(/\/$/, '')
const HOST_LOG = getArg('host-log', '/tmp/tp-audit/host-7801.log')

if (!WORKSPACE_ID) {
  console.error('缺少必填参数：--workspace <workspaceId>（为防误写默认/业务工作区，必须显式指定目标审计工作区）')
  process.exit(1)
}

function ensureDemoSqlite() {
  mkdirSync(SEED_SQLITE_DIR, { recursive: true, mode: 0o700 })
  if (existsSync(SEED_SQLITE_PATH)) return SEED_SQLITE_PATH
  const sql = `
CREATE TABLE IF NOT EXISTS audit_users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, role TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, order_no TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL, total REAL NOT NULL);
INSERT OR IGNORE INTO audit_users (username, role) VALUES ('audit_demo', 'tester'), ('audit_admin', 'admin');
INSERT OR IGNORE INTO audit_orders (order_no, user_id, total) VALUES ('AUD-1001', 1, 99.5), ('AUD-1002', 2, 188.0);
`
  execFileSync('sqlite3', [SEED_SQLITE_PATH, sql])
  return SEED_SQLITE_PATH
}

function computeBackupChecksum(tables) {
  const sorted = {}
  for (const name of Object.keys(tables).sort()) {
    const inner = {}
    const rows = tables[name] ?? {}
    for (const k of Object.keys(rows).sort()) inner[k] = rows[k]
    sorted[name] = inner
  }
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex')
}

function pickSeedRunId(existingRunsMap) {
  let num = 900001
  while (existingRunsMap[`RUN-${num}`]) num += 1
  return `RUN-${num}`
}

async function main() {
  const webToken = resolveHostWebToken({ explicit: getArg('token', ''), hostLog: HOST_LOG })
  if (!webToken) {
    console.error(`未找到宿主访问令牌，请先启动审计宿主（日志：${HOST_LOG}）或传入 --token`)
    process.exit(1)
  }
  const boot = await bootstrapTpApi(BASE, { webToken })
  const baseHeaders = {
    'x-tp-token': boot.token,
    ...(boot.uiNonce ? { 'x-tp-ui-nonce': boot.uiNonce } : {}),
    'x-tp-workspace': WORKSPACE_ID,
    ...(boot.cookie ? { cookie: boot.cookie } : {}),
  }
  const withWs = (p) => `${BASE}${p}${p.includes('?') ? '&' : '?'}workspaceId=${encodeURIComponent(WORKSPACE_ID)}`

  async function api(path, options = {}) {
    const res = await fetch(withWs(path), {
      ...options,
      headers: {
        ...baseHeaders,
        ...(options.body ? { 'content-type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    })
    const text = await res.text()
    let data
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
    if (!res.ok) {
      throw new Error(
        `${options.method || 'GET'} ${path} -> ${res.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`,
      )
    }
    return data
  }

  // 确认目标工作区已在宿主登记（避免静默写入未知工作区）
  const registry = await api('/tp/api/workspace-registry')
  const registered = Array.isArray(registry?.workspaceIds) ? registry.workspaceIds : []
  if (registered.length > 0 && !registered.includes(WORKSPACE_ID)) {
    throw new Error(`目标工作区 ${WORKSPACE_ID} 未在宿主登记（已登记：${registered.join(', ')}）`)
  }

  const [dbRes, modRes, caseRes, defRes, appRes, suiteRes, runsRes] = await Promise.all([
    api('/tp/api/db/connections'),
    api('/tp/api/function-modules'),
    api('/tp/api/cases?limit=1000'),
    api('/tp/api/defects?limit=1000'),
    api('/tp/api/appscripts?limit=1000'),
    api('/tp/api/suites?kind=app'),
    api('/tp/api/runs?kind=app&limit=100'),
  ])

  const dbs = dbRes.items || []
  const mods = modRes.items || []
  const cases = caseRes.items || []
  const defects = defRes.items || []
  const apps = appRes.items || []
  const suites = suiteRes.items || []
  const appRuns = runsRes.items || []

  if (CLEANUP) {
    const seedSuites = suites.filter((s) => String(s.name || '').startsWith(SEED_PREFIX))
    const seedApps = apps.filter((a) => String(a.name || '').startsWith(SEED_PREFIX))
    const seedAppUrls = new Set(seedApps.map((a) => `app://${a.id}`))
    const seedRuns = appRuns.filter((r) => seedAppUrls.has(String(r.request?.url || '')))
    const seedDefects = defects.filter((d) => String(d.title || '').startsWith(SEED_PREFIX))
    const seedCases = cases.filter((c) => String(c.title || '').startsWith(SEED_PREFIX))
    const seedMods = mods.filter((m) => String(m.name || '').startsWith(SEED_PREFIX))
    const seedDbs = dbs.filter((d) => String(d.name || '').startsWith(SEED_PREFIX))

    console.log(`清理审计种子 | 工作区：${WORKSPACE_ID}`)
    console.log(
      `命中：suites=${seedSuites.length} runs=${seedRuns.length} appscripts=${seedApps.length} defects=${seedDefects.length} cases=${seedCases.length} modules=${seedMods.length} dbs=${seedDbs.length}`,
    )
    for (const s of seedSuites) await api(`/tp/api/suites/${encodeURIComponent(s.id)}`, { method: 'DELETE' })
    for (const r of seedRuns) await api(`/tp/api/runs/${encodeURIComponent(r.id)}`, { method: 'DELETE' })
    for (const a of seedApps) await api(`/tp/api/appscripts/${encodeURIComponent(a.id)}`, { method: 'DELETE' })
    for (const d of seedDefects) await api(`/tp/api/defects/${encodeURIComponent(d.id)}`, { method: 'DELETE' })
    for (const c of seedCases) await api(`/tp/api/cases/${encodeURIComponent(c.id)}`, { method: 'DELETE' })
    for (const m of seedMods) await api(`/tp/api/function-modules/${encodeURIComponent(m.id)}`, { method: 'DELETE' })
    for (const db of seedDbs) await api(`/tp/api/db/connections/${encodeURIComponent(db.id)}`, { method: 'DELETE' })
    if (existsSync(SEED_SQLITE_PATH)) rmSync(SEED_SQLITE_PATH, { force: true })
    console.log('✓ 审计种子样本与本地演示库已清理。')
    return
  }

  const existingDb = dbs.find((d) => d.name === SEED_DB_NAME) ?? null
  const existingMod = mods.find((m) => m.name === SEED_MODULE_NAME) ?? null
  const existingCase = cases.find((c) => c.title === SEED_CASE_TITLE) ?? null
  const existingDefect = defects.find((d) => d.title === SEED_DEFECT_TITLE) ?? null
  const existingApp = apps.find((a) => a.name === SEED_APP_SCRIPT_NAME) ?? null
  const existingSuite = suites.find((s) => s.name === SEED_APP_SUITE_NAME) ?? null
  const missingPagerMods = Array.from({ length: PAGER_SEED_COUNT - 1 }, (_, i) => pagerName('模块', i + 2)).filter(
    (name) => !mods.some((m) => m.name === name),
  )
  const missingPagerCases = Array.from({ length: PAGER_SEED_COUNT - 1 }, (_, i) => pagerName('用例', i + 2)).filter(
    (title) => !cases.some((c) => c.title === title),
  )
  const missingPagerDefects = Array.from({ length: PAGER_SEED_COUNT - 1 }, (_, i) => pagerName('缺陷', i + 2)).filter(
    (title) => !defects.some((d) => d.title === title),
  )
  const existingPassedRun = existingApp
    ? (appRuns.find((r) => r.request?.url === `app://${existingApp.id}` && r.status === 'passed') ?? null)
    : null

  const plan = [
    `DB 连接 (${SEED_DB_NAME}): ${existingDb ? `已存在 (${existingDb.id})` : '待创建'}`,
    `功能模块 (${SEED_MODULE_NAME}): ${existingMod ? `已存在 (${existingMod.id})` : '待创建'}`,
    `分页基线模块 (共 ${PAGER_SEED_COUNT} 条): ${missingPagerMods.length === 0 ? '已齐备' : `待补 ${missingPagerMods.length} 条`}`,
    `已评审用例 (${SEED_CASE_TITLE}): ${existingCase ? `已存在 (${existingCase.id}, review=${existingCase.review})` : '待创建并评审通过'}`,
    `分页基线用例 (共 ${PAGER_SEED_COUNT} 条): ${missingPagerCases.length === 0 ? '已齐备' : `待补 ${missingPagerCases.length} 条`}`,
    `回归缺陷 (${SEED_DEFECT_TITLE}): ${existingDefect ? `已存在 (${existingDefect.id})` : '待创建'}`,
    `分页基线缺陷 (共 ${PAGER_SEED_COUNT} 条): ${missingPagerDefects.length === 0 ? '已齐备' : `待补 ${missingPagerDefects.length} 条`}`,
    `APP 脚本 (${SEED_APP_SCRIPT_NAME}): ${existingApp ? `已存在 (${existingApp.id}, status=${existingApp.status})` : '待创建 (confirmed)'}`,
    `APP 串行套件 (${SEED_APP_SUITE_NAME}): ${existingSuite ? `已存在 (${existingSuite.id})` : '待创建'}`,
    `APP 通过运行记录: ${existingPassedRun ? `已存在 (${existingPassedRun.id})` : '待经备份/恢复写入确定性 passed 记录'}`,
  ]
  console.log(`工作区：${WORKSPACE_ID} | 模式：${APPLY ? 'APPLY（实际写入）' : 'DRY-RUN（仅预览）'}`)
  for (const line of plan) console.log(`  - ${line}`)
  if (!APPLY) {
    console.log('当前为 DRY-RUN 预览模式，未写入任何数据。确认无误后追加 --apply 执行预置。')
    return
  }

  const sqlitePath = ensureDemoSqlite()

  const dbItem =
    existingDb ??
    (
      await api('/tp/api/db/connections', {
        method: 'POST',
        body: JSON.stringify({
          name: SEED_DB_NAME,
          kind: 'sqlite',
          envTag: 'test',
          path: sqlitePath,
        }),
      })
    ).item

  const modItem =
    existingMod ??
    (
      await api('/tp/api/function-modules', {
        method: 'POST',
        body: JSON.stringify({
          name: SEED_MODULE_NAME,
          description: 'AUDIT_SEED 确定性审计基线模块。',
        }),
      })
    ).item

  let caseItem =
    existingCase ??
    (
      await api('/tp/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          title: SEED_CASE_TITLE,
          moduleId: modItem.id,
          priority: 'P1',
          steps: ['打开功能测试列表', '确认操作菜单与详情抽屉可用'],
        }),
      })
    ).item
  if (caseItem.review !== 'passed' || caseItem.status !== 'confirmed') {
    caseItem = (
      await api(`/tp/api/cases/${encodeURIComponent(caseItem.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          review: 'passed',
          reviewStage: 'approved',
          status: 'confirmed',
          ...(typeof caseItem.version === 'number' ? { expectedVersion: caseItem.version } : {}),
        }),
      })
    ).item
  }

  const defectItem =
    existingDefect ??
    (
      await api('/tp/api/defects', {
        method: 'POST',
        body: JSON.stringify({
          title: SEED_DEFECT_TITLE,
          severity: 'normal',
          status: 'open',
          description: 'AUDIT_SEED 确定性回归样本，供 error-boundary-audit 与列表巡检使用。',
          expected: '详情抽屉错误被边界拦截并支持重试恢复',
          actual: '仅作回归基线记录',
          steps: ['进入缺陷管理 → 缺陷列表', '点击「查看」打开详情抽屉'],
        }),
      })
    ).item

  for (const name of missingPagerMods) {
    await api('/tp/api/function-modules', {
      method: 'POST',
      body: JSON.stringify({
        name,
        description: 'AUDIT_SEED 确定性分页基线模块（供 contrast-audit 覆盖分页禁用态）。',
      }),
    })
  }
  for (const title of missingPagerCases) {
    await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({
        title,
        moduleId: modItem.id,
        priority: 'P2',
        steps: ['打开用例列表', '验证分页与筛选控件可用'],
      }),
    })
  }
  for (const title of missingPagerDefects) {
    await api('/tp/api/defects', {
      method: 'POST',
      body: JSON.stringify({
        title,
        severity: 'minor',
        status: 'open',
        description: 'AUDIT_SEED 确定性分页基线缺陷（供 contrast-audit 覆盖分页禁用态）。',
      }),
    })
  }

  const appItem =
    existingApp ??
    (
      await api('/tp/api/appscripts', {
        method: 'POST',
        body: JSON.stringify({
          name: SEED_APP_SCRIPT_NAME,
          platform: 'android',
          description: 'AUDIT_SEED 确定性 APP 回归脚本样张。',
          source: '// AUDIT_SEED placeholder script for serial suite status check\nexport default async () => {}\n',
          status: 'confirmed',
        }),
      })
    ).item

  const suiteItem =
    existingSuite ??
    (
      await api('/tp/api/suites', {
        method: 'POST',
        body: JSON.stringify({
          name: SEED_APP_SUITE_NAME,
          description: 'AUDIT_SEED 确定性 APP 串行套件样张（供 E2E 21 状态核验）。',
          kind: 'app',
          appScriptIds: [appItem.id],
          retryCount: 0,
        }),
      })
    ).item

  let seededRunId = existingPassedRun?.id || ''
  if (!existingPassedRun) {
    const backup = await api('/tp/api/backup')
    const tables = backup.tables || {}
    const plans = Object.values(tables.plans || {})
    const perfPlans = Object.values(tables.perfplans || {})
    const hasEnabledPlan = [...plans, ...perfPlans].some((p) => p && p.enabled === true)
    if (hasEnabledPlan) {
      throw new Error(
        '目标工作区存在已启用的定时计划；通过备份/恢复写入运行记录会暂停计划，已中止。请使用专用审计工作区。',
      )
    }
    const runsTable = { ...(tables.runs || {}) }
    seededRunId = pickSeedRunId(runsTable)
    const now = new Date().toISOString()
    runsTable[seededRunId] = {
      id: seededRunId,
      projectId: WORKSPACE_ID,
      kind: 'app',
      interfaceId: null,
      environmentId: null,
      request: { method: 'GET', url: `app://${appItem.id}`, headers: {}, body: null },
      response: { status: 200, ms: 1200, bodyPreview: `${SEED_PREFIX}passed app run` },
      assertions: [
        { type: 'status', ok: true, expected: 200, actual: 200, message: `${SEED_PREFIX}app script passed` },
      ],
      extracted: {},
      steps: [],
      artifacts: [],
      artifactsDir: null,
      app: { deviceId: null, appiumUrl: '', scriptId: appItem.id },
      defectId: null,
      analysis: null,
      status: 'passed',
      error: null,
      startedAt: now,
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
      createdBy: 'human',
    }
    const nextTables = { ...tables, runs: runsTable }
    await api('/tp/api/backup/restore', {
      method: 'POST',
      body: JSON.stringify({
        confirm: 'RESTORE',
        mode: 'overwrite',
        backup: {
          formatVersion: 1,
          exportedAt: now,
          workspaceId: WORKSPACE_ID,
          checksum: computeBackupChecksum(nextTables),
          tables: nextTables,
        },
      }),
    })
  }

  console.log('✓ 审计种子预置完成：')
  console.log(`  - DB 连接：${dbItem.id} (${dbItem.name}) -> ${sqlitePath}`)
  console.log(`  - 功能模块：${modItem.id} (${modItem.name}) + 分页补齐 ${missingPagerMods.length} 条`)
  console.log(
    `  - 功能用例：${caseItem.id} (${caseItem.title}, review=${caseItem.review}) + 分页补齐 ${missingPagerCases.length} 条`,
  )
  console.log(`  - 缺陷记录：${defectItem.id} (${defectItem.title}) + 分页补齐 ${missingPagerDefects.length} 条`)
  console.log(`  - APP 脚本：${appItem.id} (${appItem.name})`)
  console.log(`  - APP 套件：${suiteItem.id} (${suiteItem.name})`)
  console.log(`  - APP 运行：${seededRunId} (passed, app://${appItem.id})`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
