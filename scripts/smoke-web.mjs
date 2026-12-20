/**
 * Web 执行真实冒烟：起演示靶场 + 用 DSH subprocess 契约拉起 dist/runner/web.cjs，
 * 由系统 Chrome（playwright-core channel:'chrome'）执行脚本，验证通过/失败两条链路
 * 以及截图、trace.zip 证据可读取。
 *
 * 运行：node scripts/smoke-web.mjs（需要本机 Chrome；不需要 DSH 宿主）
 */

import { spawn as spawnChild } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../dist/host/index.js'

const targetPort = 4193
const targetBase = `http://127.0.0.1:${targetPort}`
const artifactsDir = join(tmpdir(), `dsh-tp-web-smoke-${process.pid}`)
process.env.TP_ARTIFACTS_DIR = artifactsDir

const expect = (condition, message) => {
  if (!condition) throw new Error(message)
}

/* ---------- 假存储域（只验证 Web 链路） ---------- */
const tables = new Map()
const domain = {
  table(name) {
    if (!tables.has(name)) tables.set(name, new Map())
    const map = tables.get(name)
    return {
      get size() {
        return map.size
      },
      async get(key) {
        return map.get(key)
      },
      entries: () => map.entries(),
      async put(key, value) {
        map.set(key, value)
      },
    }
  },
  async close() {},
}

/* ---------- 按 DSH subprocess 契约实现 spawn（真实子进程） ---------- */
const webSpawns = []
const subprocess = {
  async resolveExecutable(command) {
    if (command !== 'node') throw new Error(`unexpected executable: ${command}`)
    return process.execPath
  },
  spawn(spec) {
    webSpawns.push(spec)
    const [command, ...args] = spec.argv
    const child = spawnChild(command, args, {
      cwd: spec.cwd,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr?.on('data', (chunk) => {
      stderr += chunk
    })
    const done = new Promise((resolve) => {
      child.on('close', (exitCode, signal) => resolve({ exitCode, signal, stdout, stderr }))
    })
    return { done }
  },
}

let route
let base = ''
const ctx = {
  storageDomain: { async open() { return domain } },
  webServer: {
    register(value) {
      route = value
      return () => {}
    },
    getOrigin() {
      return base
    },
  },
  subprocess,
  effect() {},
}
apply(ctx)
expect(route && route.kind === 'prefix', 'host 路由未注册')

/* ---------- 起靶场 ---------- */
const target = spawnChild(process.execPath, ['examples/target/server.mjs'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(targetPort) },
  stdio: ['ignore', 'pipe', 'pipe'],
})
target.stderr?.on('data', (chunk) => process.stderr.write(`[target] ${chunk}`))

try {
  await waitHealthy(targetBase)

  /* ---------- 起假宿主 HTTP ---------- */
  const server = createServer((req, res) => {
    void route.handler(req, res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  base = `http://127.0.0.1:${port}`
  const boot = await fetch(`${base}/tp/api/bootstrap`).then((r) => r.json())
  const token = boot.token
  const api = async (path, init = {}) => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init.headers ?? {}), 'x-tp-token': token },
    })
    return { status: res.status, body: await res.json() }
  }

  /* ---------- 通过脚本 ---------- */
  const okScript = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: '靶场健康检查',
      description: '打开 /health 并断言页面含 MuSen',
      source: `export default async function ({ page, baseUrl, step, assert }) {
  await step('打开首页', async () => {
    const response = await page.goto(baseUrl + '/')
    assert(response && response.ok(), '页面响应应成功')
  })
  await step('检查页面标题', async () => {
    assert((await page.title()).includes('MuSen'), '页面标题应包含 MuSen')
  })
}
`,
    }),
  })
  expect(okScript.status === 201, `脚本创建失败：${JSON.stringify(okScript.body)}`)
  const okRun = await api(`/tp/api/webscripts/${okScript.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ baseUrl: targetBase, timeoutMs: 60_000 }),
  })
  expect(
    okRun.status === 200 && okRun.body.run.status === 'passed' && okRun.body.run.steps.length === 2,
    `Web 通过用例执行失败：${JSON.stringify(okRun.body)}`,
  )
  expect(/^\d+\.\d+/.test(okRun.body.result.browser), `浏览器信息异常：${okRun.body.result.browser}`)
  expect(
    okRun.body.result.networkAccessed === true &&
      okRun.body.run.webAudit?.networkAccessed === true &&
      okRun.body.run.webAudit?.scriptId === okScript.body.item.id &&
      okRun.body.run.webAudit?.permissionMode === 'vm-isolated',
    `真实 runner 应记录网络访问与沙箱审计：${JSON.stringify(okRun.body.run.webAudit)} result=${JSON.stringify(okRun.body.result.networkAccessed)}`,
  )
  const passedRun = okRun.body.run
  const pngPath = join(artifactsDir, 'runs', passedRun.id, 'screenshots', 'final.png')
  const tracePath = join(artifactsDir, 'runs', passedRun.id, 'trace.zip')
  expect(existsSync(pngPath) && existsSync(tracePath), '通过运行的截图/trace 未落盘')
  const artifactImage = await fetch(
    `${base}/tp/api/artifacts/${passedRun.id}/screenshots/final.png?token=${encodeURIComponent(token)}`,
  )
  expect(artifactImage.status === 200, `证据图片读取失败：${artifactImage.status}`)
  const imageBytes = Buffer.from(await artifactImage.arrayBuffer())
  expect(imageBytes.length > 1000 && imageBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), '截图不是有效 PNG')
  expect(webSpawns.length === 1, `runner 应仅 spawn 一次，实际 ${webSpawns.length}`)

  /* ---------- 失败脚本（断言失败给证据） ---------- */
  const failScript = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: '会失败的脚本',
      description: '故意断言失败，验证失败证据',
      source: `export default async function ({ page, baseUrl, step, assert }) {
  await step('打开首页', async () => {
    await page.goto(baseUrl + '/health')
  })
  await step('故意失败', async () => {
    assert(false, '预期内的失败')
  })
}
`,
    }),
  })
  const failRun = await api(`/tp/api/webscripts/${failScript.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ baseUrl: targetBase }),
  })
  expect(failRun.status === 200 && failRun.body.run.status === 'failed', `失败脚本应 failed：${JSON.stringify(failRun.body)}`)
  expect(failRun.body.run.error.includes('预期内的失败'), `失败原因缺失：${failRun.body.run.error}`)
  expect(
    failRun.body.result.networkAccessed === true && failRun.body.run.webAudit?.networkAccessed === true,
    `失败前已访问网络的运行也应记录 networkAccessed=true：${JSON.stringify(failRun.body.run.webAudit)}`,
  )
  const failDir = join(artifactsDir, 'runs', failRun.body.run.id)
  expect(existsSync(join(failDir, 'screenshots', 'failure.png')), '失败运行缺少 failure.png')
  expect(existsSync(join(failDir, 'trace.zip')), '失败运行缺少 trace.zip')
  const failSteps = failRun.body.run.steps
  expect(failSteps.length === 2 && failSteps[0].status === 'passed' && failSteps[1].status === 'failed', '失败步骤状态不对')

  /* ---------- PDF 报告导出（系统 Chrome 渲染） ---------- */
  const pdf = await api(`/tp/api/runs/${passedRun.id}/report?format=pdf`)
  expect(pdf.status === 200 && pdf.body.format === 'pdf', `PDF 报告应 200/pdf：${JSON.stringify(pdf.body).slice(0, 200)}`)
  const pdfBytes = Buffer.from(String(pdf.body.contentBase64 ?? ''), 'base64')
  expect(pdfBytes.length > 1000 && pdfBytes.subarray(0, 5).toString() === '%PDF-', 'PDF 文件头无效')
  console.log(`- pdf: ${passedRun.id} bytes=${pdfBytes.length}`)

  /* ---------- 历史查询 ---------- */
  const runs = await api('/tp/api/runs?limit=10')
  const webRuns = runs.body.items.filter((item) => item.kind === 'web')
  expect(webRuns.length === 2, `运行记录应有 2 条 web：${webRuns.length}`)
  const audit = await api('/tp/api/audit-logs?q=web.execute')
  expect(
    audit.body.items.some(
      (item) =>
        item.action === 'web.execute.start' &&
        item.target === okScript.body.item.id &&
        item.detail.includes(`运行=${passedRun.id}`),
    ) &&
      audit.body.items.some(
        (item) =>
          item.action === 'web.execute' &&
          item.target === okScript.body.item.id &&
          item.detail.includes(`运行=${passedRun.id}`) &&
          item.detail.includes('网络访问=是'),
      ),
    '真实 Web 执行缺少前后审计记录',
  )

  await new Promise((resolve) => server.close(resolve))
  console.log('web smoke ok')
  console.log(`- passed: ${passedRun.id} browser=${okRun.body.result.browser} artifacts=${passedRun.artifacts.join(',')}`)
  console.log(`- failed: ${failRun.body.run.id} error=${failRun.body.run.error.slice(0, 20)}… artifacts=${failRun.body.run.artifacts.join(',')}`)
  console.log(`- artifacts: ${artifactsDir}/runs/<runId>/{screenshots,trace.zip} 可经 /tp/api/artifacts 读取`)
} finally {
  target.kill('SIGTERM')
  rmSync(artifactsDir, { recursive: true, force: true })
}

/* ---------- 等待靶场 ---------- */
async function waitHealthy(base) {
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(500) })
      if (res.ok) return
    } catch {
      // 尚未就绪
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('演示靶场未在 5s 内就绪')
}
