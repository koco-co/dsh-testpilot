#!/usr/bin/env node
/**
 * DSH TestPilot 纯 Node 本地命令行主通道（零原生依赖，CLI-first）。
 * 统一承接全部 8 大技能的只读查询、草稿写入、执行回放、只读 SQL、Android 控件树与批次追踪，
 * 自动发现本机宿主并按工作区隔离；永不替代界面人工 L2/L3 确认。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { toErrorMessage } from '../shared/utils.js'

interface ParsedArgs {
  args: string[]
  flags: Record<string, string>
  params: Array<[string, string]>
}

const BOOL_FLAGS = new Set([
  'help',
  'h',
  'pretty',
  'stdin',
  'detect',
  'async',
  'dry-run',
  'fail-on-error',
  'fail-on-blocked',
  'open',
])

function parseArgs(argv: string[]): ParsedArgs {
  const args: string[] = []
  const flags: Record<string, string> = {}
  const params: Array<[string, string]> = []
  for (let i = 0; i < argv.length; i += 1) {
    const cur = argv[i]
    if (cur === '-h') {
      flags.help = 'true'
      continue
    }
    if (cur.startsWith('--')) {
      const eq = cur.indexOf('=')
      if (eq > 2) {
        const key = cur.slice(2, eq)
        const val = cur.slice(eq + 1)
        if (key === 'param') {
          const kv = val.indexOf('=')
          if (kv > 0) params.push([val.slice(0, kv), val.slice(kv + 1)])
        } else {
          flags[key] = val
        }
        continue
      }
      const key = cur.slice(2)
      const next = argv[i + 1]
      if (BOOL_FLAGS.has(key)) {
        if (next === 'true' || next === 'false') {
          flags[key] = next
          i += 1
        } else {
          flags[key] = 'true'
        }
      } else if (next !== undefined && !next.startsWith('--')) {
        if (key === 'param') {
          const kv = next.indexOf('=')
          if (kv > 0) params.push([next.slice(0, kv), next.slice(kv + 1)])
        } else {
          flags[key] = next
        }
        i += 1
      } else {
        flags[key] = 'true'
      }
    } else {
      args.push(cur)
    }
  }
  return { args, flags, params }
}

/** 通用 CRUD 资源路由映射（check-skills.mjs 静态解析该常量校验技能引用）。 */
const RESOURCE_PATH: Record<string, string> = {
  docs: '/tp/api/docs',
  modules: '/tp/api/function-modules',
  rules: '/tp/api/business-rules',
  testpoints: '/tp/api/testpoints',
  cases: '/tp/api/cases',
  clarifications: '/tp/api/clarifications',
  experiences: '/tp/api/experiences',
  specs: '/tp/api/case-specs',
  'case-specs': '/tp/api/case-specs',
  interfaces: '/tp/api/interfaces',
  dependencies: '/tp/api/dependencies',
  scenarios: '/tp/api/scenarios',
  fixtures: '/tp/api/fixtures',
  environments: '/tp/api/environments',
  webscripts: '/tp/api/webscripts',
  web: '/tp/api/webscripts',
  weflows: '/tp/api/weflows',
  appscripts: '/tp/api/appscripts',
  app: '/tp/api/appscripts',
  devices: '/tp/api/devices',
  suites: '/tp/api/suites',
  plans: '/tp/api/plans',
  runs: '/tp/api/runs',
  defects: '/tp/api/defects',
  db: '/tp/api/db/connections',
  sql: '/tp/api/sqlsnippets',
  perf: '/tp/api/perf/scenarios',
  'perf-datasets': '/tp/api/perf/datasets',
  'perf-plans': '/tp/api/perf/plans',
  'perf-collectors': '/tp/api/perf/collectors',
  audit: '/tp/api/audit-logs',
  batches: '/tp/api/ai-batches',
  generations: '/tp/api/ai/generations',
}

/** 支持 `{ items: [...] }` 批量草稿接口的资源集合。 */
const BATCH_DRAFT_RESOURCES = new Set(['testpoints', 'cases', 'rules', 'clarifications'])

/** 支持的一级与二级命令表（供 help 与 scripts/check-skills.mjs 校验）。 */
const CLI_SUBCOMMANDS: Record<string, string[]> = {
  doctor: [],
  overview: [],
  resources: [],
  query: [],
  draft: [],
  update: [],
  status: [],
  doc: ['read', 'normalize'],
  source: ['overview'],
  api: ['import', 'extract', 'run', 'inventory', 'match-scenario', 'deps-draft', 'deps-parse'],
  cases: ['generate'],
  run: ['get', 'analyze', 'scenario', 'web', 'app', 'suite'],
  db: ['connections', 'schema', 'sql', 'snippet-save', 'field-mappings'],
  defect: ['list', 'status', 'dedup', 'sync'],
  milestone: ['status'],
  app: ['devices', 'ui-tree'],
  batch: ['create', 'list'],
  audit: ['list'],
  'batch-create': [],
  'audit-list': [],
  help: [],
}

interface RuntimeDiscovery {
  baseUrl?: string
  token?: string
  pid?: number
  version?: string
}

function runtimeFilePath(): string {
  const override = String(process.env.TESTPILOT_CACHE_DIR ?? '').trim()
  const dir = override || join(homedir(), '.cache', 'dsh-testpilot')
  return join(dir, 'runtime.json')
}

function readRuntimeDiscovery(): { path: string; data: RuntimeDiscovery | null } {
  const file = runtimeFilePath()
  if (!existsSync(file)) return { path: file, data: null }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as RuntimeDiscovery
    return { path: file, data: parsed && typeof parsed === 'object' ? parsed : null }
  } catch {
    return { path: file, data: null }
  }
}

function sanitizeOutput(text: string, secretToken: string): string {
  if (!secretToken) return text
  return text.split(secretToken).join('***')
}

function failJson(
  payload: { status?: number; code: string; error: string; hint?: string; recoverable?: boolean; data?: unknown },
  secretToken = '',
): never {
  const raw = JSON.stringify({
    ok: false,
    ...(payload.status !== undefined ? { status: payload.status } : {}),
    code: payload.code,
    error: payload.error,
    ...(payload.hint ? { hint: payload.hint } : {}),
    recoverable: payload.recoverable ?? true,
    ...(payload.data !== undefined ? { data: payload.data } : {}),
  })
  console.error(sanitizeOutput(raw, secretToken))
  process.exit(1)
}

function pickFields(value: unknown, fields: string[]): unknown {
  if (!value || typeof value !== 'object' || fields.length === 0) return value
  const pickOne = (row: unknown): unknown => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return row
    const src = row as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const key of fields) {
      if (key in src) out[key] = src[key]
    }
    return out
  }
  if (Array.isArray(value)) return value.map(pickOne)
  const obj = value as Record<string, unknown>
  if (Array.isArray(obj.items)) return { ...obj, items: obj.items.map(pickOne) }
  if (obj.item && typeof obj.item === 'object') return { ...obj, item: pickOne(obj.item) }
  return pickOne(obj)
}

function printJson(data: unknown, flags: Record<string, string>): void {
  const fieldList = (flags.fields ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const projected = fieldList.length > 0 ? pickFields(data, fieldList) : data
  const pretty = flags.pretty === 'true'
  console.log(pretty ? JSON.stringify(projected, null, 2) : JSON.stringify(projected))
}

function readRawInput(flags: Record<string, string>, directFlag = 'data'): string {
  if (flags.stdin === 'true') {
    return readFileSync(0, 'utf8')
  }
  if (flags.file) {
    try {
      return readFileSync(flags.file, 'utf8')
    } catch (err) {
      failJson({
        code: 'FILE_READ_FAILED',
        error: `无法读取文件 ${flags.file}：${toErrorMessage(err)}`,
        hint: '请检查文件路径是否存在且可读，或改用 --stdin 传入。',
      })
    }
  }
  if (flags[directFlag] !== undefined) {
    return flags[directFlag]
  }
  failJson({
    code: 'MISSING_INPUT',
    error: `缺少输入内容，请通过 --${directFlag}、--file 或 --stdin 提供数据`,
    hint: `多行内容或包含引号的 JSON 建议使用 --stdin（如 printf '...' | tp ... --stdin）。`,
  })
}

function readJsonInput(flags: Record<string, string>): unknown {
  const raw = readRawInput(flags, 'data').trim()
  if (!raw) {
    failJson({ code: 'EMPTY_INPUT', error: '输入 JSON 为空' })
  }
  try {
    return JSON.parse(raw)
  } catch (err) {
    failJson({
      code: 'INVALID_JSON',
      error: `JSON 解析失败：${toErrorMessage(err)}`,
      hint: '建议使用 --stdin 传入合法 JSON，避免 shell 引号转义破坏格式。',
    })
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function isRunResultFailed(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false
  const obj = payload as Record<string, unknown>
  if (obj.ok === false) return true
  const batchRun = obj.batchRun as Record<string, unknown> | undefined
  if (batchRun && typeof batchRun.status === 'string' && batchRun.status !== 'passed') return true
  if (Array.isArray(obj.results)) {
    return obj.results.some((item) => {
      const st = (item as Record<string, unknown> | null)?.status
      return typeof st === 'string' && st !== 'passed'
    })
  }
  const run = obj.run as Record<string, unknown> | undefined
  if (run && typeof run.status === 'string') {
    if (run.status === 'passed' || run.status === 'queued' || run.status === 'running') return false
    return true
  }
  const result = obj.result as Record<string, unknown> | undefined
  if (result && result.ok === false) return true
  return false
}

function buildJunitXml(suiteName: string, payload: unknown): string {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  interface CaseEntry {
    name: string
    classname: string
    timeSec: number
    failed: boolean
    message?: string
  }
  const cases: CaseEntry[] = []

  if (Array.isArray(obj.results)) {
    const suiteObj = obj.suite as Record<string, unknown> | undefined
    const cls = String(suiteObj?.name ?? suiteObj?.id ?? suiteName)
    for (let i = 0; i < obj.results.length; i += 1) {
      const item = (obj.results[i] ?? {}) as Record<string, unknown>
      const target = String(item.scenarioId ?? item.webScriptId ?? item.appScriptId ?? item.runId ?? `case-${i + 1}`)
      const runId = typeof item.runId === 'string' ? ` (${item.runId})` : ''
      const status = String(item.status ?? 'unknown')
      const ms = typeof item.ms === 'number' ? item.ms : typeof item.durationMs === 'number' ? item.durationMs : 0
      cases.push({
        name: `${target}${runId}`,
        classname: cls,
        timeSec: Math.max(0, ms) / 1000,
        failed: status !== 'passed',
        message:
          typeof item.error === 'string' && item.error
            ? item.error
            : status !== 'passed'
              ? `status=${status}`
              : undefined,
      })
    }
  } else {
    const run = (obj.run && typeof obj.run === 'object' ? obj.run : {}) as Record<string, unknown>
    const cls = String(run.targetName ?? run.targetId ?? run.id ?? suiteName)
    const steps = Array.isArray(run.steps) ? (run.steps as Array<Record<string, unknown>>) : []
    if (steps.length > 0) {
      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i] ?? {}
        const status = String(step.status ?? 'passed')
        const ms = typeof step.durationMs === 'number' ? step.durationMs : typeof step.ms === 'number' ? step.ms : 0
        const failed = status === 'failed' || status === 'error'
        cases.push({
          name: String(step.name ?? step.title ?? step.label ?? `step-${i + 1}`),
          classname: cls,
          timeSec: Math.max(0, ms) / 1000,
          failed,
          message: typeof step.error === 'string' && step.error ? step.error : failed ? `status=${status}` : undefined,
        })
      }
    } else {
      const status = String(run.status ?? (isRunResultFailed(payload) ? 'failed' : 'passed'))
      const ms = typeof run.durationMs === 'number' ? run.durationMs : typeof run.ms === 'number' ? run.ms : 0
      const failed = isRunResultFailed(payload)
      cases.push({
        name: cls,
        classname: suiteName,
        timeSec: Math.max(0, ms) / 1000,
        failed,
        message:
          typeof run.error === 'string' && run.error
            ? run.error
            : typeof run.summary === 'string' && run.summary && failed
              ? run.summary
              : failed
                ? `status=${status}`
                : undefined,
      })
    }
  }

  const failures = cases.filter((c) => c.failed).length
  const totalTime = cases.reduce((sum, c) => sum + c.timeSec, 0)
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="${escapeXml(suiteName)}" tests="${cases.length}" failures="${failures}" time="${totalTime.toFixed(3)}">`,
    `  <testsuite name="${escapeXml(suiteName)}" tests="${cases.length}" failures="${failures}" time="${totalTime.toFixed(3)}">`,
  ]
  for (const c of cases) {
    if (c.failed) {
      lines.push(
        `    <testcase classname="${escapeXml(c.classname)}" name="${escapeXml(c.name)}" time="${c.timeSec.toFixed(3)}">`,
        `      <failure message="${escapeXml(c.message ?? 'test failed')}"/>`,
        '    </testcase>',
      )
    } else {
      lines.push(
        `    <testcase classname="${escapeXml(c.classname)}" name="${escapeXml(c.name)}" time="${c.timeSec.toFixed(3)}"/>`,
      )
    }
  }
  lines.push('  </testsuite>', '</testsuites>', '')
  return lines.join('\n')
}

function finalizeRunOutput(suiteName: string, payload: unknown, flags: Record<string, string>): void {
  printJson(payload, flags)
  if (flags.junit) {
    const outPath = resolve(flags.junit)
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, buildJunitXml(suiteName, payload), 'utf8')
  }
  if (flags['fail-on-error'] === 'true' && isRunResultFailed(payload)) {
    process.exit(2)
  }
}

function parseOptionalJson(raw: string | undefined, label: string): unknown {
  if (!raw) return undefined
  try {
    return JSON.parse(raw)
  } catch (err) {
    failJson({
      code: 'INVALID_JSON',
      error: `${label} 不是合法 JSON：${toErrorMessage(err)}`,
    })
  }
}

function printHelp(topic?: string): void {
  const sections: Record<string, string[]> = {
    general: [
      'DSH TestPilot CLI (tp) — CLI-first 统一操作通道',
      '',
      '通用资产命令:',
      '  tp query <resource> [--id <id>] [--q <kw>] [--status <s>] [--module <id>] [--limit <n>] [--offset <n>] [--sort <f:asc|desc>] [--fields a,b]',
      '  tp draft <resource> (--data <json> | --file <path> | --stdin) [--batch <id>] [--skill <name>]',
      '  tp update <resource> --id <id> (--data <json> | --file <path> | --stdin) [--version <n>]',
      '  tp status <resource> --id <id> --to <draft|confirmed|deprecated> [--version <n>]',
      '',
      '领域动作命令:',
      '  tp doctor                                       检查宿主连接、鉴权与当前工作区映射',
      '  tp overview                                     查看当前工作区测试概览',
      '  tp resources                                    列出所有支持的资源别名与接口路径',
      '  tp doc read <docId>                             读取文档全文与规范化内容',
      '  tp doc normalize <docId> (--data|--file|--stdin) 保存文档规范化草稿',
      '  tp source overview                              查看源码仓库与变更概览',
      '  tp api import (--file <path>|--data|--stdin) [--mode preview|apply]  导入 OpenAPI/Postman 接口',
      '  tp api extract (--file <path>|--data|--stdin)                    提取 PDF/Word/Markdown/文本接口文档文本',
      '  tp api run <interfaceId> [--env <envId>] [--vars <json>]             单接口试运行',
      '  tp api inventory                                                  只读盘点接口、依赖、业务流程、夹具与用例摘要',
      '  tp api match-scenario --text <自然语言场景>                        匹配已有业务流程并推荐相关接口',
      '  tp api deps-draft (--data|--file|--stdin)                       提交依赖映射草稿（数组或 {"items":[...]}），保持待确认',
      '  tp api deps-parse                                               独立解析接口字段，生成依赖映射草稿',
      '  tp cases generate (--interface <id> | --scenario <id>) [--data|--stdin] 自动生成草稿用例',
      '  tp run get <runId>                              查看运行详情、请求/响应与步骤日志',
      '  tp run analyze <runId>                          AI 失败归因分析',
      '  tp run scenario <scenarioId> [--env <envId>] [--async] [--fail-on-error] [--junit <path>] 执行接口节点流',
      '  tp run web <scriptId> [--env <envId>] [--browser chromium|firefox|webkit] [--async] [--fail-on-error] [--junit <path>] 执行 Web 自动化脚本',
      '  tp run app <scriptId> [--device <devId>] [--app-profile <id>] [--fail-on-error] [--junit <path>] 执行 APP 自动化脚本',
      '  tp run suite <suiteId> [--env <envId>] [--vars <json>] [--browsers chromium,firefox,webkit] [--device <devId>] [--app-profile <id>] [--fail-on-error] [--junit <path>] 执行测试套件',
      '  tp db connections                               列出已配置的数据库连接',
      '  tp db schema <connId> [--table <name>]          查看数据库表清单或指定表字段结构',
      '  tp db sql <connId> (--sql <text>|--file|--stdin) [--params <json>] [--limit <n>] 执行只读 SQL',
      '  tp db snippet-save (--data|--file|--stdin)      保存公共 SQL 模板',
      '  tp db field-mappings <connId> (--data|--stdin)  保存表字段业务含义映射草稿（L1）',
      '  tp defect list [--open] [--milestone <name>]    按状态或里程碑查询缺陷清单',
      '  tp defect status <defectId> --to <status> [--assignee <name>] [--note <text>] 流转缺陷状态',
      '  tp defect dedup (--data|--file|--stdin)         缺陷查重预检',
      '  tp defect sync <defectId>                       向关联 GitHub Issue 同步状态',
      '  tp milestone status [--milestone <name>] [--markdown <path>] [--fail-on-blocked] 评估里程碑发版质量门禁',
      '  tp app devices [--detect]                       列出或实时探测 Android 设备',
      '  tp app ui-tree <deviceId>                       抓取 Android 实时控件树',
      '  tp batch create --skill <name> --object-type <type> --count <n> [--credential <id>]',
      '  tp batch list                                   列出 AI 写入批次',
      '  tp audit list [--actor ai|human] [--batch <id>] [--q <kw>]',
      '',
      '全局选项:',
      '  --pretty            缩进格式化输出 JSON（默认单行紧凑 JSON 以省 Token）',
      '  --fields a,b,c      仅输出指定字段（适用于 item / items[]）',
      '  --workspace <id>    显式指定测试工作区（默认按当前目录 cwd 自动识别）',
      '  --base-url / --token  覆盖 runtime.json 自动发现配置',
      '  --timeout <ms>      请求超时毫秒数（默认普通请求 120000，run 命令 600000；也可设 TP_TIMEOUT_MS）',
      '  环境变量: TP_BASE_URL, TP_TOKEN, TP_TIMEOUT_MS, TP_WORKSPACE_ID, TP_PROJECT_ID, TP_BATCH_ID, TP_SKILL, TP_SESSION_ID, DSH_SESSION_ID, TESTPILOT_CACHE_DIR',
    ],
    query: [
      '用法: tp query <resource> [筛选参数]',
      '常用参数: --id <id>, --q <kw>, --status <s>, --module <moduleId>, --interface <apiId>, --scenario <scnId>, --priority <P0..P3>, --severity <s>, --type <t>, --kind <k>, --limit <n>, --offset <n>, --sort <field:asc|desc>, --param k=v, --fields a,b, --pretty',
      '示例: tp query cases --module MOD-001 --status draft --fields id,title,priority,status --limit 20',
    ],
    draft: [
      '用法: tp draft <resource> (--data <json> | --file <path> | --stdin) [--batch <id>] [--skill <name>]',
      '说明: 对 testpoints / cases / rules / clarifications 传入数组或 {"items":[...]} 时自动走批量接口 /batch。',
    ],
    update: [
      '用法: tp update <resource> --id <id> (--data <json> | --file <path> | --stdin) [--version <n>]',
      '说明: 传入 --version <n> 自动附加 expectedVersion 触发乐观锁保护。',
    ],
    db: [
      '用法:',
      '  tp db connections',
      '  tp db schema <connId> [--table <name>]',
      '  tp db sql <connId> (--sql <text> | --file <path> | --stdin) [--params <json>] [--limit <n>]',
      '  tp db snippet-save (--data <json> | --file <path> | --stdin)',
      '  tp db field-mappings <connId> (--data <json> | --file <path> | --stdin)',
    ],
  }
  const lines = (topic && sections[topic]) || sections.general
  console.log(lines.join('\n'))
}

function buildQueryString(flags: Record<string, string>, params: Array<[string, string]>): string {
  const sp = new URLSearchParams()
  const mapped: Array<[string, string]> = [
    ['q', 'q'],
    ['status', 'status'],
    ['module', 'moduleId'],
    ['module-id', 'moduleId'],
    ['interface', 'interfaceId'],
    ['interface-id', 'interfaceId'],
    ['scenario', 'scenarioId'],
    ['scenario-id', 'scenarioId'],
    ['priority', 'priority'],
    ['severity', 'severity'],
    ['type', 'type'],
    ['kind', 'kind'],
    ['limit', 'limit'],
    ['offset', 'offset'],
    ['sort', 'sort'],
    ['actor', 'actor'],
    ['batch', 'batchId'],
    ['days', 'days'],
  ]
  for (const [flagKey, queryKey] of mapped) {
    const val = flags[flagKey]
    if (val !== undefined && val !== '' && val !== 'true') {
      sp.set(queryKey, val)
    }
  }
  for (const [k, v] of params) {
    sp.set(k, v)
  }
  const text = sp.toString()
  return text ? `?${text}` : ''
}

function requireResource(resource: string | undefined): string {
  if (!resource) {
    failJson({
      code: 'MISSING_RESOURCE',
      error: '缺少资源类型参数',
      hint: '运行 tp resources 查看所有支持的资源别名。',
    })
  }
  const base = RESOURCE_PATH[resource]
  if (!base) {
    failJson({
      code: 'UNKNOWN_RESOURCE',
      error: `未知资源类型：${resource}`,
      hint: `可用资源：${Object.keys(RESOURCE_PATH).join(', ')}`,
    })
  }
  return base
}

async function main(): Promise<void> {
  const { args, flags, params } = parseArgs(process.argv.slice(2))
  const cmd = args[0]

  if (!cmd || cmd === 'help' || flags.help === 'true') {
    printHelp(cmd === 'help' ? args[1] : cmd)
    return
  }

  if (cmd === 'resources') {
    printJson({ ok: true, resources: RESOURCE_PATH }, flags)
    return
  }

  const discovery = readRuntimeDiscovery()
  const baseUrl = (
    flags['base-url'] ??
    process.env.TP_BASE_URL ??
    discovery.data?.baseUrl ??
    'http://127.0.0.1:7801'
  ).replace(/\/+$/, '')
  const token = flags.token ?? process.env.TP_TOKEN ?? discovery.data?.token ?? ''
  const workspaceId = flags.workspace ?? flags.project ?? process.env.TP_WORKSPACE_ID ?? process.env.TP_PROJECT_ID ?? ''
  const batchId = flags.batch ?? process.env.TP_BATCH_ID ?? ''
  const skill = flags.skill ?? process.env.TP_SKILL ?? ''
  const sessionId = flags.session ?? process.env.TP_SESSION_ID ?? process.env.DSH_SESSION_ID ?? ''
  const rawTimeout = flags.timeout ?? process.env.TP_TIMEOUT_MS
  const parsedTimeout = rawTimeout !== undefined ? Number(rawTimeout) : Number.NaN
  const defaultTimeoutMs = cmd === 'run' ? 600_000 : 120_000
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? Math.floor(parsedTimeout) : defaultTimeoutMs

  if (!token) {
    failJson({
      code: 'CLI_NO_RUNTIME',
      error: '未找到有效的 TestPilot 本机连接令牌',
      hint: `请确认 DSH 宿主正在运行（发现文件：${discovery.path}），或显式设置 TP_BASE_URL 与 TP_TOKEN。`,
      recoverable: true,
    })
  }

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-tp-cli': '1',
    'x-tp-actor': 'ai',
    'x-tp-token': token,
    'x-tp-cwd': process.cwd(),
  }
  if (workspaceId) headers['x-tp-workspace'] = workspaceId
  if (batchId) headers['x-tp-batch-id'] = batchId
  if (skill) headers['x-tp-skill'] = skill
  if (sessionId) headers['x-tp-session'] = sessionId

  const requestRaw = async (
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{
    ok: boolean
    status: number
    code: string
    error: string
    hint?: string
    data: unknown
  }> => {
    let res: Response
    try {
      res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
      failJson(
        {
          code: isTimeout ? 'HOST_TIMEOUT' : 'HOST_UNREACHABLE',
          error: isTimeout
            ? `请求 TestPilot 宿主超时（${timeoutMs}ms）：${method} ${path}`
            : `无法连接 TestPilot 宿主（${baseUrl}）：${toErrorMessage(err)}`,
          hint: isTimeout
            ? '任务耗时较长时可通过 --timeout <ms> 或 TP_TIMEOUT_MS 提高超时上限。'
            : '请确认 DSH 宿主处于运行状态后执行 tp doctor 检查。',
          recoverable: true,
        },
        token,
      )
    }
    const text = await res.text()
    let data: unknown = text
    let parsedJson = !text.trim()
    if (text.trim()) {
      try {
        data = JSON.parse(text)
        parsedJson = true
      } catch {
        /* 保留原始文本 */
      }
    }
    if (!res.ok) {
      const obj = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
      const code = typeof obj.code === 'string' && obj.code ? obj.code : `HTTP_${res.status}`
      const msg =
        typeof obj.error === 'string' && obj.error
          ? obj.error
          : typeof obj.message === 'string' && obj.message
            ? obj.message
            : `请求失败（HTTP ${res.status}）`
      const hint = typeof obj.hint === 'string' ? obj.hint : undefined
      return { ok: false, status: res.status, code, error: msg, hint, data }
    }
    if (!parsedJson) {
      const contentType = res.headers.get('content-type') ?? 'unknown'
      return {
        ok: false,
        status: res.status,
        code: 'INVALID_HOST_RESPONSE',
        error: `TestPilot 宿主返回了非 JSON 响应（HTTP ${res.status}，Content-Type: ${contentType}，URL: ${baseUrl}${path}）`,
        hint: '请确认 --base-url 指向的是 TestPilot 宿主而非被测系统地址；指定被测环境请使用 --env <ENV-ID>。',
        data: { preview: text.slice(0, 200) },
      }
    }
    return { ok: true, status: res.status, code: 'OK', error: '', data }
  }

  const request = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const res = await requestRaw(method, path, body)
    if (!res.ok) {
      failJson(
        {
          status: res.status,
          code: res.code,
          error: res.error,
          hint: res.hint,
          recoverable: res.status >= 400 && res.status < 500,
          data: typeof res.data === 'object' ? res.data : undefined,
        },
        token,
      )
    }
    return res.data
  }

  /* ---------------- 诊断与概览 ---------------- */

  if (cmd === 'doctor') {
    const [health, whoami] = await Promise.all([request('GET', '/tp/api/health'), request('GET', '/tp/api/whoami')])
    const hObj = (health ?? {}) as Record<string, unknown>
    const wObj = (whoami ?? {}) as Record<string, unknown>
    printJson(
      {
        ok: true,
        baseUrl,
        runtimeFile: discovery.path,
        runtimeLoaded: Boolean(discovery.data),
        cwd: process.cwd(),
        version: wObj.version ?? hObj.version ?? null,
        projectId: wObj.projectId ?? null,
        workspaceTitle: wObj.workspaceTitle ?? '',
        workspaceSource: wObj.workspaceSource ?? 'default',
        actor: wObj.actor ?? 'ai',
        hostPid: wObj.pid ?? null,
        storageOk: hObj.storage ?? null,
      },
      flags,
    )
    return
  }

  if (cmd === 'overview') {
    printJson(await request('GET', '/tp/api/overview'), flags)
    return
  }

  /* ---------------- 通用 CRUD：query / draft / update / status ---------------- */

  if (cmd === 'query') {
    const resource = args[1]
    const base = requireResource(resource)
    if (flags.id) {
      const targetId = flags.id
      const direct = await requestRaw('GET', `${base}/${encodeURIComponent(targetId)}`)
      if (direct.ok) {
        const directObj =
          direct.data && typeof direct.data === 'object' ? (direct.data as Record<string, unknown>) : null
        // 少数路由（如 /tp/api/audit-logs/:id）会匹配前缀并返回 { items: [...] } 列表，此处按 ID 精确提取单条
        if (directObj && !('item' in directObj) && Array.isArray(directObj.items)) {
          const hit = directObj.items.find(
            (row) => row && typeof row === 'object' && String((row as Record<string, unknown>).id ?? '') === targetId,
          )
          if (hit) {
            printJson({ ok: true, item: hit }, flags)
            return
          }
          failJson(
            {
              status: 404,
              code: 'NOT_FOUND',
              error: `未找到记录：${resource}/${targetId}`,
              hint: '请确认 ID 是否正确且属于当前工作区。',
              recoverable: true,
            },
            token,
          )
        }
        printJson(direct.data, flags)
        return
      }
      const isRouteMissing = direct.status === 404 && /无此路由|未知的.*路由/.test(direct.error)
      if (!isRouteMissing) {
        failJson(
          {
            status: direct.status,
            code: direct.code,
            error: direct.error,
            hint: direct.hint,
            recoverable: direct.status >= 400 && direct.status < 500,
            data: typeof direct.data === 'object' ? direct.data : undefined,
          },
          token,
        )
      }
      // 部分宿主路由仅提供列表接口与 PATCH/DELETE /:id，此处按分页列表精确查找单条记录
      const pageSize = 200
      const maxPages = 50
      let offset = 0
      for (let page = 0; page < maxPages; page += 1) {
        const listUrl = `${base}?limit=${pageSize}&offset=${offset}`
        const listRes = await requestRaw('GET', listUrl)
        if (!listRes.ok) {
          failJson(
            {
              status: listRes.status,
              code: listRes.code,
              error: listRes.error,
              hint: listRes.hint,
              recoverable: listRes.status >= 400 && listRes.status < 500,
              data: typeof listRes.data === 'object' ? listRes.data : undefined,
            },
            token,
          )
        }
        const payload =
          listRes.data && typeof listRes.data === 'object' ? (listRes.data as Record<string, unknown>) : {}
        const items = Array.isArray(payload.items) ? payload.items : Array.isArray(listRes.data) ? listRes.data : []
        const hit = items.find(
          (row) => row && typeof row === 'object' && String((row as Record<string, unknown>).id ?? '') === targetId,
        )
        if (hit) {
          printJson({ ok: true, item: hit }, flags)
          return
        }
        const hasMore = payload.hasMore === true
        if (!hasMore || items.length === 0) break
        const nextOffset = offset + items.length
        if (nextOffset <= offset) break
        offset = nextOffset
      }
      failJson(
        {
          status: 404,
          code: 'NOT_FOUND',
          error: `未找到记录：${resource}/${targetId}`,
          hint: '请确认 ID 是否正确且属于当前工作区。',
          recoverable: true,
        },
        token,
      )
    } else {
      const qs = buildQueryString(flags, params)
      printJson(await request('GET', `${base}${qs}`), flags)
    }
    return
  }

  if (cmd === 'draft') {
    const resource = args[1]
    const base = requireResource(resource)
    const payload = readJsonInput(flags)
    if (resource && BATCH_DRAFT_RESOURCES.has(resource)) {
      if (Array.isArray(payload)) {
        printJson(await request('POST', `${base}/batch`, { items: payload }), flags)
        return
      }
      if (payload && typeof payload === 'object' && Array.isArray((payload as Record<string, unknown>).items)) {
        printJson(await request('POST', `${base}/batch`, payload), flags)
        return
      }
    }
    if (resource === 'fixtures') {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        failJson({ code: 'INVALID_INPUT', error: '夹具草稿必须提供 JSON 对象' })
      }
      // A13：AI/CLI 生成的公共夹具强制为草稿，确认必须由人工在界面完成。
      printJson(await request('POST', base, { ...(payload as Record<string, unknown>), status: 'draft' }), flags)
      return
    }
    printJson(await request('POST', base, payload), flags)
    return
  }

  if (cmd === 'update') {
    const base = requireResource(args[1])
    const id = flags.id ?? args[2]
    if (!id) {
      failJson({ code: 'MISSING_ID', error: '请通过 --id 指定待更新的资源 ID' })
    }
    const payload = readJsonInput(flags)
    const body =
      flags.version !== undefined && payload && typeof payload === 'object' && !Array.isArray(payload)
        ? { ...(payload as Record<string, unknown>), expectedVersion: Number(flags.version) }
        : payload
    printJson(await request('PATCH', `${base}/${encodeURIComponent(id)}`, body), flags)
    return
  }

  if (cmd === 'status') {
    const base = requireResource(args[1])
    const id = flags.id ?? args[2]
    const to = flags.to ?? flags.status
    if (!id || !to) {
      failJson({
        code: 'MISSING_ARGS',
        error: '用法：tp status <resource> --id <id> --to <draft|confirmed|deprecated> [--version <n>]',
      })
    }
    const body: Record<string, unknown> = { status: to }
    if (flags.version !== undefined) body.expectedVersion = Number(flags.version)
    printJson(await request('PATCH', `${base}/${encodeURIComponent(id)}`, body), flags)
    return
  }

  /* ---------------- 文档与源码 ---------------- */

  if (cmd === 'doc') {
    const sub = args[1]
    const docId = args[2] ?? flags.id
    if (sub === 'read') {
      if (!docId) failJson({ code: 'MISSING_ID', error: '用法：tp doc read <docId>' })
      printJson(await request('GET', `/tp/api/docs/${encodeURIComponent(docId)}`), flags)
      return
    }
    if (sub === 'normalize') {
      if (!docId) failJson({ code: 'MISSING_ID', error: '用法：tp doc normalize <docId> (--data|--file|--stdin)' })
      const raw = readJsonInput(flags)
      const body =
        raw && typeof raw === 'object' && !Array.isArray(raw) && 'normalized' in (raw as Record<string, unknown>)
          ? raw
          : { normalized: raw }
      printJson(await request('POST', `/tp/api/docs/${encodeURIComponent(docId)}/normalize`, body), flags)
      return
    }
    failJson({ code: 'UNKNOWN_SUBCOMMAND', error: `未知 doc 子命令：${sub ?? ''}`, hint: '支持：read, normalize' })
  }

  if (cmd === 'source') {
    const sub = args[1]
    if (sub === 'overview') {
      printJson(await request('GET', '/tp/api/source/overview'), flags)
      return
    }
    failJson({ code: 'UNKNOWN_SUBCOMMAND', error: `未知 source 子命令：${sub ?? ''}`, hint: '支持：overview' })
  }

  /* ---------------- 接口导入 / 单测 / 用例生成 ---------------- */

  if (cmd === 'api') {
    const sub = args[1]
    if (sub === 'import') {
      const mode = flags.mode === 'preview' ? 'preview' : 'apply'
      if (flags.file && !flags.data && flags.stdin !== 'true') {
        const absPath = resolve(flags.file)
        printJson(
          await request('POST', '/tp/api/interfaces/import', {
            filePath: absPath,
            fileName: basename(absPath),
            mode,
          }),
          flags,
        )
        return
      }
      const raw = readRawInput(flags, 'data')
      let body: Record<string, unknown>
      try {
        const parsed = JSON.parse(raw) as unknown
        if (
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed) &&
          ('content' in parsed || 'filePath' in parsed)
        ) {
          body = { mode, ...(parsed as Record<string, unknown>) }
        } else {
          body = { content: raw, mode }
        }
      } catch {
        body = { content: raw, mode }
      }
      printJson(await request('POST', '/tp/api/interfaces/import', body), flags)
      return
    }
    if (sub === 'run') {
      const id = args[2] ?? flags.id
      if (!id) failJson({ code: 'MISSING_ID', error: '用法：tp api run <interfaceId> [--env <envId>] [--vars <json>]' })
      const body: Record<string, unknown> = { interfaceId: id }
      if (flags.env) body.environmentId = flags.env
      const vars = parseOptionalJson(flags.vars, '--vars')
      if (vars && typeof vars === 'object') body.variables = vars
      printJson(await request('POST', '/tp/api/execute', body), flags)
      return
    }
    if (sub === 'extract') {
      const body: Record<string, unknown> = {}
      if (flags.file) {
        const absPath = resolve(flags.file)
        body.filePath = absPath
        body.fileName = basename(absPath)
      } else {
        const raw = readRawInput(flags, 'data')
        if (!raw)
          failJson({
            code: 'MISSING_INPUT',
            error: '用法：tp api extract --file <path> | (--data <text> | --stdin) [--name <fileName>]',
          })
        body.content = raw
        body.fileName = typeof flags.name === 'string' && flags.name.trim() ? flags.name.trim() : 'pasted.txt'
      }
      printJson(await request('POST', '/tp/api/interfaces/extract', body), flags)
      return
    }
    if (sub === 'inventory') {
      printJson(await request('GET', '/tp/api/scenarios/inventory', undefined), flags)
      return
    }
    if (sub === 'match-scenario') {
      const text = typeof flags.text === 'string' ? flags.text.trim() : ''
      if (!text) {
        failJson({
          code: 'MISSING_TEXT',
          error: '用法：tp api match-scenario --text <自然语言场景>',
        })
      }
      printJson(await request('POST', '/tp/api/scenarios/match', { text }), flags)
      return
    }
    if (sub === 'deps-draft') {
      const parsed = readJsonInput(flags)
      const body = Array.isArray(parsed) ? { items: parsed } : parsed
      printJson(await request('POST', '/tp/api/dependencies/drafts', body), flags)
      return
    }
    if (sub === 'deps-parse') {
      printJson(await request('POST', '/tp/api/dependencies/parse', {}), flags)
      return
    }
    failJson({
      code: 'UNKNOWN_SUBCOMMAND',
      error: `未知 api 子命令：${sub ?? ''}`,
      hint: '支持：import, extract, run, inventory, match-scenario, deps-draft, deps-parse',
    })
  }

  if (cmd === 'cases') {
    const sub = args[1]
    if (sub === 'generate') {
      const rawExtra = flags.data || flags.file || flags.stdin === 'true' ? readJsonInput(flags) : {}
      const extra =
        rawExtra && typeof rawExtra === 'object' && !Array.isArray(rawExtra)
          ? { ...(rawExtra as Record<string, unknown>), ...(flags.env ? { environmentId: flags.env } : {}) }
          : {}
      const hasEnv = typeof extra.environmentId === 'string' && extra.environmentId.trim().length > 0
      if (flags.interface) {
        const suffix = hasEnv ? 'generate-and-run' : 'generate-cases'
        printJson(
          await request('POST', `/tp/api/interfaces/${encodeURIComponent(flags.interface)}/${suffix}`, extra),
          flags,
        )
        return
      }
      if (flags.scenario) {
        const suffix = hasEnv ? 'generate-and-run' : 'generate-cases'
        printJson(
          await request('POST', `/tp/api/scenarios/${encodeURIComponent(flags.scenario)}/${suffix}`, extra),
          flags,
        )
        return
      }
      failJson({
        code: 'MISSING_TARGET',
        error:
          '用法：tp cases generate (--interface <API-001> | --scenario <SCN-001>) [--env <envId>] [--data|--stdin]',
      })
    }
    failJson({ code: 'UNKNOWN_SUBCOMMAND', error: `未知 cases 子命令：${sub ?? ''}`, hint: '支持：generate' })
  }

  /* ---------------- 运行与归因 ---------------- */

  if (cmd === 'run') {
    const sub = args[1]
    const targetId = args[2] ?? flags.id
    if (sub === 'get') {
      if (!targetId) failJson({ code: 'MISSING_ID', error: '用法：tp run get <runId>' })
      printJson(await request('GET', `/tp/api/runs/${encodeURIComponent(targetId)}`), flags)
      return
    }
    if (sub === 'analyze') {
      if (!targetId) failJson({ code: 'MISSING_ID', error: '用法：tp run analyze <runId>' })
      printJson(await request('POST', `/tp/api/runs/${encodeURIComponent(targetId)}/analyze`, {}), flags)
      return
    }
    if (sub === 'scenario') {
      if (!targetId)
        failJson({
          code: 'MISSING_ID',
          error: '用法：tp run scenario <scenarioId> [--env <envId>] [--async] [--fail-on-error] [--junit <path>]',
        })
      const body: Record<string, unknown> = {}
      if (flags.env) body.environmentId = flags.env
      if (flags.async === 'true') body.async = true
      const res = await request('POST', `/tp/api/scenarios/${encodeURIComponent(targetId)}/execute`, body)
      finalizeRunOutput(`scenario:${targetId}`, res, flags)
      return
    }
    if (sub === 'web') {
      if (!targetId)
        failJson({
          code: 'MISSING_ID',
          error:
            '用法：tp run web <scriptId> [--env <envId>] [--browser chromium|firefox|webkit] [--async] [--fail-on-error] [--junit <path>]',
        })
      const body: Record<string, unknown> = {}
      if (flags.env) body.environmentId = flags.env
      if (flags.browser) body.browser = flags.browser.trim().toLowerCase()
      if (flags.async === 'true') body.async = true
      const res = await request('POST', `/tp/api/webscripts/${encodeURIComponent(targetId)}/execute`, body)
      finalizeRunOutput(`web:${targetId}`, res, flags)
      return
    }
    if (sub === 'app') {
      if (!targetId)
        failJson({
          code: 'MISSING_ID',
          error:
            '用法：tp run app <scriptId> [--device <devId>] [--app-profile <id>] [--fail-on-error] [--junit <path>]',
        })
      const body: Record<string, unknown> = {}
      if (flags.device) body.deviceId = flags.device
      if (flags['app-profile']) body.appProfileId = flags['app-profile']
      const res = await request('POST', `/tp/api/appscripts/${encodeURIComponent(targetId)}/run`, body)
      finalizeRunOutput(`app:${targetId}`, res, flags)
      return
    }
    if (sub === 'suite') {
      if (!targetId)
        failJson({
          code: 'MISSING_ID',
          error:
            '用法：tp run suite <suiteId> [--env <envId>] [--vars <json>] [--browsers chromium,firefox,webkit] [--device <devId>] [--app-profile <id>] [--fail-on-error] [--junit <path>]',
        })
      const body: Record<string, unknown> = {}
      if (flags.env) body.environmentId = flags.env
      const vars = parseOptionalJson(flags.vars, '--vars')
      if (vars && typeof vars === 'object') body.variables = vars
      if (flags.browsers) {
        const list = flags.browsers
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
        if (list.length > 0) body.browsers = Array.from(new Set(list))
      }
      if (flags.device) body.deviceId = flags.device
      if (flags['app-profile']) body.appProfileId = flags['app-profile']
      const res = await request('POST', `/tp/api/suites/${encodeURIComponent(targetId)}/run`, body)
      finalizeRunOutput(`suite:${targetId}`, res, flags)
      return
    }
    failJson({
      code: 'UNKNOWN_SUBCOMMAND',
      error: `未知 run 子命令：${sub ?? ''}`,
      hint: '支持：get, analyze, scenario, web, app, suite',
    })
  }

  /* ---------------- 数据库只读助手 ---------------- */

  if (cmd === 'db') {
    const sub = args[1]
    if (sub === 'connections') {
      printJson(await request('GET', '/tp/api/db/connections'), flags)
      return
    }
    if (sub === 'schema') {
      const connId = args[2] ?? flags.id ?? flags.connection
      if (!connId) failJson({ code: 'MISSING_ID', error: '用法：tp db schema <connId> [--table <name>]' })
      const table = flags.table
      const url = table
        ? `/tp/api/db/connections/${encodeURIComponent(connId)}/tables/${encodeURIComponent(table)}`
        : `/tp/api/db/connections/${encodeURIComponent(connId)}/tables`
      printJson(await request('GET', url), flags)
      return
    }
    if (sub === 'sql') {
      const connId = args[2] ?? flags.connection ?? flags.id
      if (!connId)
        failJson({
          code: 'MISSING_ID',
          error: '用法：tp db sql <connId> (--sql <text>|--file|--stdin) [--params <json>] [--limit <n>]',
        })
      const sql = readRawInput(flags, 'sql').trim()
      if (!sql) failJson({ code: 'EMPTY_SQL', error: 'SQL 语句为空' })
      const body: Record<string, unknown> = { connectionId: connId, sql }
      const qParams = parseOptionalJson(flags.params, '--params')
      if (qParams !== undefined) body.params = qParams
      if (flags.limit !== undefined) body.limit = Number(flags.limit)
      printJson(await request('POST', '/tp/api/db/query', body), flags)
      return
    }
    if (sub === 'snippet-save') {
      printJson(await request('POST', '/tp/api/sqlsnippets', readJsonInput(flags)), flags)
      return
    }
    if (sub === 'field-mappings') {
      const connId = args[2] ?? flags.id ?? flags.connection
      if (!connId)
        failJson({
          code: 'MISSING_ID',
          error: '用法：tp db field-mappings <connId> (--data <json> | --file <path> | --stdin)',
        })
      printJson(
        await request(
          'POST',
          `/tp/api/db/connections/${encodeURIComponent(connId)}/field-mappings/draft`,
          readJsonInput(flags),
        ),
        flags,
      )
      return
    }
    failJson({
      code: 'UNKNOWN_SUBCOMMAND',
      error: `未知 db 子命令：${sub ?? ''}`,
      hint: '支持：connections, schema, sql, snippet-save, field-mappings',
    })
  }

  /* ---------------- 缺陷流转与查重 ---------------- */

  if (cmd === 'defect') {
    const sub = args[1]
    if (sub === 'list') {
      const res = (await request('GET', '/tp/api/defects')) as { items?: Array<Record<string, unknown>> }
      const CLOSED = new Set(['closed', 'resolved', 'verified', 'wontfix', 'duplicate'])
      let items = Array.isArray(res?.items) ? res.items : []
      if (flags.open === 'true') {
        items = items.filter((d) => !CLOSED.has(String(d.status ?? '')))
      }
      if (flags.severity) {
        const sev = flags.severity.toLowerCase()
        items = items.filter((d) => String(d.severity ?? '').toLowerCase() === sev)
      }
      if (flags.milestone) {
        const ms = flags.milestone.trim()
        items = items.filter((d) => String(d.milestone ?? '').trim() === ms)
      }
      printJson({ ok: true, total: items.length, items }, flags)
      return
    }
    if (sub === 'status') {
      const id = args[2] ?? flags.id
      const to = flags.to ?? flags.status
      if (!id || !to) {
        failJson({
          code: 'MISSING_ARGS',
          error: '用法：tp defect status <defectId> --to <status> [--assignee <name>] [--note <text>]',
        })
      }
      const body: Record<string, unknown> = { status: to }
      if (flags.assignee !== undefined) body.assignee = flags.assignee
      if (flags.note !== undefined) body.note = flags.note
      if (flags.version !== undefined) body.expectedVersion = Number(flags.version)
      printJson(await request('PATCH', `/tp/api/defects/${encodeURIComponent(id)}`, body), flags)
      return
    }
    if (sub === 'dedup') {
      printJson(await request('POST', '/tp/api/defects/dedup-check', readJsonInput(flags)), flags)
      return
    }
    if (sub === 'sync') {
      const id = args[2] ?? flags.id
      if (!id) {
        failJson({
          code: 'MISSING_ARGS',
          error: '用法：tp defect sync <defectId> [--repo owner/repo] [--mode auto|push|pull]',
        })
      }
      const body: Record<string, unknown> = {}
      if (flags.repo) body.repo = flags.repo
      if (flags.mode) body.mode = flags.mode
      printJson(await request('POST', `/tp/api/defects/${encodeURIComponent(id)}/sync-github`, body), flags)
      return
    }
    failJson({
      code: 'UNKNOWN_SUBCOMMAND',
      error: `未知 defect 子命令：${sub ?? ''}`,
      hint: '支持：list, status, dedup, sync',
    })
  }

  /* ---------------- 里程碑发版质量门禁 ---------------- */

  if (cmd === 'milestone') {
    const sub = args[1] ?? 'status'
    if (sub === 'status') {
      const ms = (args[2] ?? flags.milestone ?? '').trim()
      const qs = ms ? `?milestone=${encodeURIComponent(ms)}` : ''
      const res = (await request('GET', `/tp/api/release-readiness${qs}`)) as {
        ok?: boolean
        report?: { decision?: string; milestone?: string | null; reasons?: string[] }
      }
      if (flags.markdown) {
        const mdRes = (await request(
          'GET',
          `/tp/api/release-readiness?format=markdown&envelope=1${ms ? `&milestone=${encodeURIComponent(ms)}` : ''}`,
        )) as { content?: string }
        const outPath = resolve(flags.markdown)
        mkdirSync(dirname(outPath), { recursive: true })
        writeFileSync(outPath, String(mdRes?.content ?? ''), 'utf8')
      }
      if (flags.html) {
        const htmlRes = (await request(
          'GET',
          `/tp/api/release-readiness?format=html&envelope=1${ms ? `&milestone=${encodeURIComponent(ms)}` : ''}`,
        )) as { content?: string }
        const outPath = resolve(flags.html)
        mkdirSync(dirname(outPath), { recursive: true })
        writeFileSync(outPath, String(htmlRes?.content ?? ''), 'utf8')
      }
      printJson(res, flags)
      const failOnBlocked = flags['fail-on-blocked'] === 'true' || flags['fail-on-error'] === 'true'
      if (failOnBlocked && res?.report?.decision === 'BLOCKED') {
        process.exit(2)
      }
      return
    }
    failJson({ code: 'UNKNOWN_SUBCOMMAND', error: `未知 milestone 子命令：${sub}`, hint: '支持：status' })
  }

  /* ---------------- APP 设备与控件树 ---------------- */

  if (cmd === 'app') {
    const sub = args[1]
    if (sub === 'devices') {
      printJson(await request('GET', flags.detect === 'true' ? '/tp/api/devices/detect' : '/tp/api/devices'), flags)
      return
    }
    if (sub === 'ui-tree') {
      const deviceId = args[2] ?? flags.id ?? flags.device
      if (!deviceId) failJson({ code: 'MISSING_ID', error: '用法：tp app ui-tree <deviceId>' })
      printJson(await request('GET', `/tp/api/app/devices/${encodeURIComponent(deviceId)}/ui-tree`), flags)
      return
    }
    failJson({ code: 'UNKNOWN_SUBCOMMAND', error: `未知 app 子命令：${sub ?? ''}`, hint: '支持：devices, ui-tree' })
  }

  /* ---------------- 批次与审计（含旧别名兼容） ---------------- */

  if (cmd === 'batch' || cmd === 'batch-create') {
    const sub = cmd === 'batch-create' ? 'create' : args[1]
    if (sub === 'list') {
      printJson(await request('GET', '/tp/api/ai-batches'), flags)
      return
    }
    if (sub === 'create') {
      printJson(
        await request('POST', '/tp/api/ai-batches', {
          skill: flags.skill ?? 'requirement-design',
          objectType: flags['object-type'] ?? 'case',
          totalCount: Number(flags.count ?? '0'),
          credentialId: flags.credential,
        }),
        flags,
      )
      return
    }
    failJson({ code: 'UNKNOWN_SUBCOMMAND', error: `未知 batch 子命令：${sub ?? ''}`, hint: '支持：create, list' })
  }

  if (cmd === 'audit' || cmd === 'audit-list') {
    const sub = cmd === 'audit-list' ? 'list' : (args[1] ?? 'list')
    if (sub === 'list') {
      const qs = buildQueryString(flags, params)
      printJson(await request('GET', `/tp/api/audit-logs${qs}`), flags)
      return
    }
    failJson({ code: 'UNKNOWN_SUBCOMMAND', error: `未知 audit 子命令：${sub}`, hint: '支持：list' })
  }

  failJson({
    code: 'UNKNOWN_COMMAND',
    error: `未知命令：${cmd}`,
    hint: `支持命令：${Object.keys(CLI_SUBCOMMANDS).join(', ')}；运行 tp help 查看完整用法。`,
  })
}

main().catch((err) => {
  failJson({
    code: 'CLI_INTERNAL_ERROR',
    error: toErrorMessage(err),
    recoverable: false,
  })
})
