#!/usr/bin/env node
/**
 * TestPilot CLI (`dist/cli/tp.cjs`) 独立端到端冒烟测试（#475）。
 *
 * 零宿主依赖：在本地随机端口启动轻量模拟 HTTP 服务，真实通过子进程调用 `dist/cli/tp.cjs`，
 * 验证套件执行（通过/失败）、--fail-on-error 退出码 0/2、--junit XML 报告、--browsers 透传、
 * milestone status 发版门禁（READY/BLOCKED）、defect list 过滤与参数错误退出码。
 */

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(new URL('..', import.meta.url).pathname)
const CLI_PATH = join(ROOT, 'dist/cli/tp.cjs')
const TEST_TOKEN = 'tp-smoke-cli-token'

assert.ok(existsSync(CLI_PATH), `缺少 CLI 构建产物 ${CLI_PATH}，请先执行 pnpm build`)

const recordedRequests = []

function readBody(req) {
  return new Promise((resolveBody) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      try {
        resolveBody(text ? JSON.parse(text) : {})
      } catch {
        resolveBody(text)
      }
    })
  })
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const tokenHeader = req.headers['x-tp-token'] || ''
  if (tokenHeader !== TEST_TOKEN || req.headers['x-tp-cli'] !== '1') {
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: 'UNAUTHORIZED' }))
    return
  }

  const body = req.method === 'POST' || req.method === 'PATCH' ? await readBody(req) : null
  recordedRequests.push({ method: req.method, path: url.pathname, query: url.search, body })

  if (req.method === 'POST' && url.pathname === '/tp/api/suites/SUT-001/run') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        ok: true,
        suite: { id: 'SUT-001', name: '核心冒烟套件' },
        batchRun: { id: 'BR-001', status: 'passed', durationMs: 420 },
        results: [
          { id: 'RUN-001', name: '登录接口校验', status: 'passed', durationMs: 180 },
          { id: 'RUN-002', name: '订单创建校验', status: 'passed', durationMs: 240 },
        ],
      }),
    )
    return
  }

  if (req.method === 'POST' && url.pathname === '/tp/api/suites/SUT-FAIL/run') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        ok: true,
        suite: { id: 'SUT-FAIL', name: '失败回归套件' },
        batchRun: { id: 'BR-002', status: 'failed', durationMs: 310 },
        results: [
          { id: 'RUN-003', name: '健康检查', status: 'passed', durationMs: 50 },
          {
            id: 'RUN-004',
            name: '支付回调校验',
            status: 'failed',
            durationMs: 260,
            error: 'HTTP 500 Internal Server Error',
          },
        ],
      }),
    )
    return
  }

  if (req.method === 'GET' && url.pathname === '/tp/api/release-readiness') {
    const ms = url.searchParams.get('milestone') || ''
    const fmt = url.searchParams.get('format') || ''
    if (fmt === 'markdown') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          ok: true,
          content: `# 发版质量评估（${ms || '全部'}）\n\n- 结论：${ms === 'v-blocked' ? 'BLOCKED' : 'READY'}\n`,
        }),
      )
      return
    }
    const decision = ms === 'v-blocked' ? 'BLOCKED' : 'READY'
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        ok: true,
        report: {
          decision,
          milestone: ms || null,
          reasons: decision === 'BLOCKED' ? ['存在 1 个未关闭阻断缺陷'] : [],
        },
      }),
    )
    return
  }

  if (req.method === 'POST' && url.pathname === '/tp/api/webscripts/WEB-HTML/execute') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><body>Not TestPilot Host</body></html>')
    return
  }

  if (req.method === 'GET' && url.pathname === '/tp/api/defects') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        ok: true,
        items: [
          { id: 'DEF-001', title: '支付超时', status: 'open', severity: 'critical', milestone: 'v1.22' },
          { id: 'DEF-002', title: '文案拼写', status: 'open', severity: 'minor', milestone: 'v1.22' },
          { id: 'DEF-003', title: '旧问题已关闭', status: 'closed', severity: 'critical', milestone: 'v1.22' },
        ],
      }),
    )
    return
  }

  res.writeHead(404, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: false, error: `NOT_FOUND: ${req.method} ${url.pathname}` }))
})

function runCli(args) {
  return new Promise((resolveRun) => {
    execFile(process.execPath, [CLI_PATH, ...args], { encoding: 'utf8' }, (err, stdout, stderr) => {
      if (!err) {
        resolveRun({ code: 0, stdout: String(stdout || ''), stderr: String(stderr || '') })
        return
      }
      resolveRun({
        code: typeof err.code === 'number' ? err.code : 1,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
      })
    })
  })
}

const workDir = mkdtempSync(join(tmpdir(), 'tp-smoke-cli-'))
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
const addr = server.address()
const baseUrl = `http://127.0.0.1:${addr.port}`
const authFlags = ['--base-url', baseUrl, '--token', TEST_TOKEN]

try {
  // 1. --help
  const helpRes = await runCli(['--help'])
  assert.equal(helpRes.code, 0, '--help 应返回退出码 0')
  assert.ok(helpRes.stdout.includes('DSH TestPilot CLI'), '--help 应包含标题')

  // 2. 套件通过 + --browsers 透传 + --junit
  const passJunit = join(workDir, 'pass.xml')
  const passRes = await runCli([
    'run',
    'suite',
    'SUT-001',
    '--env',
    'ENV-001',
    '--browsers',
    'chromium,firefox',
    '--fail-on-error',
    '--junit',
    passJunit,
    ...authFlags,
  ])
  assert.equal(passRes.code, 0, `通过套件应退出 0: ${passRes.stderr}`)
  assert.ok(existsSync(passJunit), '应生成通过 JUnit XML')
  const passXml = readFileSync(passJunit, 'utf8')
  assert.ok(passXml.includes('<testsuite') && !passXml.includes('<failure'), '通过 JUnit XML 不应包含 failure')
  const suiteReq = recordedRequests.find((r) => r.path === '/tp/api/suites/SUT-001/run')
  assert.equal(suiteReq?.body?.environmentId, 'ENV-001', '应透传 environmentId')
  assert.deepEqual(suiteReq?.body?.browsers, ['chromium', 'firefox'], '应透传 browsers 数组')

  // 3. 套件失败 + --fail-on-error 退出码 2 + JUnit failure
  const failJunit = join(workDir, 'fail.xml')
  const failRes = await runCli([
    'run',
    'suite',
    'SUT-FAIL',
    '--env',
    'ENV-001',
    '--fail-on-error',
    '--junit',
    failJunit,
    ...authFlags,
  ])
  assert.equal(failRes.code, 2, `失败套件 --fail-on-error 应返回退出码 2，实际 ${failRes.code}`)
  assert.ok(existsSync(failJunit), '失败套件仍应写出 JUnit XML')
  const failXml = readFileSync(failJunit, 'utf8')
  assert.ok(failXml.includes('<failure'), '失败 JUnit XML 应包含 <failure> 节点')

  // 4. 发版质量门禁：READY（0 + Markdown 落盘）与 BLOCKED（退出码 2）
  const mdPath = join(workDir, 'readiness.md')
  const readyRes = await runCli([
    'milestone',
    'status',
    'v1.22',
    '--markdown',
    mdPath,
    '--fail-on-blocked',
    ...authFlags,
  ])
  assert.equal(readyRes.code, 0, `READY 门禁应退出 0: ${readyRes.stderr}`)
  assert.ok(existsSync(mdPath), '应写出 Markdown 评估报告')
  assert.ok(readFileSync(mdPath, 'utf8').includes('READY'), 'Markdown 报告应包含 READY')

  const blockedRes = await runCli(['milestone', 'status', 'v-blocked', '--fail-on-blocked', ...authFlags])
  assert.equal(blockedRes.code, 2, `BLOCKED 门禁 --fail-on-blocked 应返回退出码 2，实际 ${blockedRes.code}`)

  // 5. 开放缺陷过滤
  const defectRes = await runCli([
    'defect',
    'list',
    '--open',
    '--severity',
    'critical',
    '--milestone',
    'v1.22',
    ...authFlags,
  ])
  assert.equal(defectRes.code, 0, `defect list 应退出 0: ${defectRes.stderr}`)
  const defectJson = JSON.parse(defectRes.stdout)
  assert.equal(defectJson.total, 1, '应仅返回 1 条开放 critical 缺陷')
  assert.equal(defectJson.items[0].id, 'DEF-001')

  // 6. 缺少参数校验
  const missingRes = await runCli(['run', 'suite', ...authFlags])
  assert.equal(missingRes.code, 1, '缺少 suiteId 应返回退出码 1')
  assert.ok((missingRes.stdout + missingRes.stderr).includes('MISSING_ID'), '应返回 MISSING_ID 错误码')

  // 7. 宿主返回 200 非 JSON（如误传被测 SPA 地址到 --base-url）应返回 INVALID_HOST_RESPONSE 且退出码 1
  const htmlRes = await runCli(['run', 'web', 'WEB-HTML', ...authFlags])
  assert.equal(htmlRes.code, 1, `200 非 JSON 响应应返回退出码 1，实际 ${htmlRes.code}`)
  assert.ok((htmlRes.stdout + htmlRes.stderr).includes('INVALID_HOST_RESPONSE'), '应返回 INVALID_HOST_RESPONSE 错误码')

  console.log(
    'smoke-cli ok: help / run-suite(pass+browsers+junit) / run-suite(fail=2) / milestone(READY+BLOCKED=2) / defect-list / arg-error / non-json-host all verified',
  )
} finally {
  server.close()
  rmSync(workDir, { recursive: true, force: true })
}
