#!/usr/bin/env node
/**
 * DSH TestPilot 纯 Node 本地命令行操作通道（零原生依赖，PRD 5.3）。
 * 统一承接 8 大技能的只读查询、草稿写入与批量编排，复用 Host 校验、工作区隔离、脱敏与审计机制。
 * 永不替代界面人工 L2/L3 确认。
 */

import { readFileSync } from 'node:fs'

function parseArgs(argv: string[]) {
  const args: string[] = []
  const flags: Record<string, string> = {}
  for (let i = 0; i < argv.length; i += 1) {
    const cur = argv[i]
    if (cur.startsWith('--')) {
      const key = cur.slice(2)
      const next = argv[i + 1]
      if (next && !next.startsWith('--')) {
        flags[key] = next
        i += 1
      } else {
        flags[key] = 'true'
      }
    } else {
      args.push(cur)
    }
  }
  return { args, flags }
}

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
  appscripts: '/tp/api/appscripts',
  app: '/tp/api/appscripts',
  suites: '/tp/api/suites',
  plans: '/tp/api/plans',
  runs: '/tp/api/runs',
  defects: '/tp/api/defects',
  db: '/tp/api/db/connections',
  sql: '/tp/api/sqlsnippets',
  perf: '/tp/api/perf/scenarios',
  audit: '/tp/api/audit-logs',
  batches: '/tp/api/ai-batches',
}

async function main(): Promise<void> {
  const { args, flags } = parseArgs(process.argv.slice(2))
  const cmd = args[0]
  if (!cmd || cmd === 'help' || flags.help === 'true') {
    console.log(
      [
        'DSH TestPilot CLI (tp.cjs)',
        '用法:',
        '  tp query <resource> [--id <id>] [--q <keyword>]',
        '  tp draft <resource> (--data <json> | --file <path>) [--batch <batchId>]',
        '  tp update <resource> --id <id> (--data <json> | --file <path>) [--batch <batchId>]',
        '  tp batch-create --skill <name> --object-type <type> --count <n> [--credential <credId>]',
        '  tp audit-list [--actor ai|human]',
        '环境变量: TP_BASE_URL, TP_TOKEN, TP_PROJECT_ID',
      ].join('\n'),
    )
    return
  }

  const baseUrl = (flags['base-url'] ?? process.env.TP_BASE_URL ?? 'http://127.0.0.1:7801').replace(/\/+$/, '')
  const token = flags.token ?? process.env.TP_TOKEN ?? ''
  const projectId = flags.project ?? process.env.TP_PROJECT_ID ?? ''

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-tp-cli': '1',
    'x-tp-actor': 'ai',
  }
  if (token) headers['x-tp-token'] = token
  if (projectId) headers['x-tp-project'] = projectId
  if (flags.batch) headers['x-tp-batch-id'] = flags.batch

  const request = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let data: unknown = text
    try {
      data = JSON.parse(text)
    } catch {
      // keep raw
    }
    if (!res.ok) {
      console.error(JSON.stringify({ ok: false, status: res.status, data }, null, 2))
      process.exit(1)
    }
    console.log(JSON.stringify(data, null, 2))
  }

  if (cmd === 'query') {
    const resource = args[1]
    const base = RESOURCE_PATH[resource]
    if (!base) throw new Error(`未知资源类型：${resource}`)
    const suffix = flags.id ? `/${encodeURIComponent(flags.id)}` : flags.q ? `?q=${encodeURIComponent(flags.q)}` : ''
    await request('GET', `${base}${suffix}`)
    return
  }

  if (cmd === 'draft') {
    const resource = args[1]
    const base = RESOURCE_PATH[resource]
    if (!base) throw new Error(`未知资源类型：${resource}`)
    const raw = flags.file ? readFileSync(flags.file, 'utf8') : flags.data
    if (!raw) throw new Error('请通过 --data 或 --file 提供 JSON 草稿数据')
    await request('POST', base, JSON.parse(raw))
    return
  }

  if (cmd === 'update') {
    const resource = args[1]
    const base = RESOURCE_PATH[resource]
    if (!base) throw new Error(`未知资源类型：${resource}`)
    if (!flags.id) throw new Error('请通过 --id 指定待更新的资源 ID')
    const raw = flags.file ? readFileSync(flags.file, 'utf8') : flags.data
    if (!raw) throw new Error('请通过 --data 或 --file 提供 JSON 更新数据')
    await request('PATCH', `${base}/${encodeURIComponent(flags.id)}`, JSON.parse(raw))
    return
  }

  if (cmd === 'batch-create') {
    await request('POST', '/tp/api/ai-batches', {
      skill: flags.skill ?? 'requirement-design',
      objectType: flags['object-type'] ?? 'case',
      totalCount: Number(flags.count ?? '0'),
      credentialId: flags.credential,
    })
    return
  }

  if (cmd === 'audit-list') {
    const q = flags.actor ? `?actor=${encodeURIComponent(flags.actor)}` : ''
    await request('GET', `/tp/api/audit-logs${q}`)
    return
  }

  throw new Error(`未知命令：${cmd}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
