/**
 * Host 集成冒烟：用假 ctx + 真实 HTTP 跑通 /tp/api 全链路（不依赖 DSH 宿主）。
 *
 * 覆盖：bootstrap 令牌、health、文档/测试点/用例创建→确认、overview 计数、
 * 鉴权失败、参数校验失败；M2：OpenAPI 导入去重、环境、接口执行（通过/断言失败/
 * 非回环拒绝）、运行记录与 CLI-first 主通道。运行：node scripts/smoke-host.mjs
 */

import { execFile, execFileSync, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, cronNext, ensureCliShims, inject, migrateLegacyDefaultWorkspaceMap, migrateLegacyScopedSettingKeys, name, wrapValidatedDomain } from '../dist/host/index.js'

/** 版本号唯一来源：package.json；host health 与测试断言都从这里取值。 */
const packageVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

const tables = new Map()
/** 宿主工作区注册表桩：记录 new_workspace 自动建出的工作区，供后续断言。 */
const createdWorkspaces = []
/** #125：并发编号测试用来放大「读-改-写」窗口的模拟延迟，默认关闭。 */
let projectWriteDelayMs = 0
/** #126：一次性把项目计数器伪装成「另一个宿主的旧副本」，验证分配会顺延而不是复用编号。 */
let staleCounterOnce = false

function tableOf(name) {
  if (!tables.has(name)) tables.set(name, new Map())
  const map = tables.get(name)
  return {
    get size() {
      return map.size
    },
    get(key) {
      // #126：伪装成「另一个宿主进程持有的旧计数器副本」——一次性返回被改小的计数，
      // 编号分配若只信这份旧值就会复用已有编号、覆盖别人的记录。
      if (staleCounterOnce && name === 'projects' && typeof key === 'string' && key.startsWith('PROJ-') && map.get(key)) {
        staleCounterOnce = false
        const current = map.get(key)
        return { ...current, counters: { ...current.counters, api: 0 } }
      }
      return map.get(key)
    },
    entries() {
      return map.entries()
    },
    async put(key, value) {
      // 模拟真实 DSH storageDomain（per-record 文件布局）对 key 字符集与 settings 表 settingSchema 的强校验，
      // 避免包含 `:` 或裸对象的写入在真实宿主报 500。
      if (typeof key !== 'string' || !/^[A-Za-z0-9._-]+$/.test(key)) {
        throw new Error(`storageDomain key 包含非法字符（仅允许 [A-Za-z0-9._-]）: table=${name}, key=${key}`)
      }
      if (name === 'settings') {
        if (!value || typeof value !== 'object' || typeof value.key !== 'string' || !('value' in value)) {
          throw new Error(`settings 表写入违反 settingSchema ({ key, value }): key=${key}`)
        }
      }
      // #125：模拟真实存储的写延迟。读立即返回、写延后，三个并发请求会读到同一个旧计数，
      // 不串行化编号分配就会拿到重复编号；串行化后每次都读到上一次写入的值。
      if (name === 'projects' && projectWriteDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, projectWriteDelayMs))
      }
      map.set(key, value)
    },
    async delete(key) {
      map.delete(key)
    },
  }
}

let capturedDomainTables = null
const domain = { table: (name) => tableOf(name), async close() {} }

// Web 执行证据与 CLI 发现缓存写到临时目录，冒烟结束后删除，不污染开发机真实 ~/.cache/dsh-testpilot。
const artifactsDir = join(tmpdir(), `dsh-tp-smoke-${process.pid}`)
const cliCacheDir = join(artifactsDir, 'cache')
process.env.TP_ARTIFACTS_DIR = artifactsDir
process.env.TESTPILOT_CACHE_DIR = cliCacheDir
// #126：跨进程共享的编号序号文件同样隔离到临时目录，避免冒烟把开发机的共享序号推高。
process.env.TP_COUNTER_FILE = join(artifactsDir, 'counters.json')
// #152：在宿主启动前模拟 kill -9 留下的 Web job（含 vars.enc），启动初始化应自行清理。
const crashedWebJobDir = join(artifactsDir, 'jobs', 'job-smoke-crashed')
mkdirSync(crashedWebJobDir, { recursive: true })
writeFileSync(join(crashedWebJobDir, 'job.json'), '{}')
writeFileSync(join(crashedWebJobDir, 'vars.enc'), '{"encrypted":"orphan"}')

let route
let disposed = false
let originRef = ''
const registeredTools = new Map()
const webSpawns = []
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
// 预设由 cordis.patch.yml 声明，宿主侧只应读取注册表；mock 里给最小 roster。
const presetRoster = [
  {
    id: 'test-mode',
    name: '测试模式',
    description: '软件测试工程师视角：需求理解、测试设计、接口与 UI 自动化、缺陷与质量报告。',
    order: 40,
  },
]
const llmCalls = []
let sourceAnalyzeFailOnce = true
const credentials = new Map()
const ctx = {
  credentials: {
    async resolve(ref) {
      const value = credentials.get(ref)
      return value === undefined ? undefined : { value, source: 'stored' }
    },
    async describe(ref) {
      const configured = credentials.has(ref)
      return {
        configured,
        source: 'stored',
        writable: true,
        masked: configured ? `••••${String(credentials.get(ref)).slice(-2)}` : null,
      }
    },
    async set(ref, value) {
      credentials.set(ref, value)
    },
    async unset(ref) {
      credentials.delete(ref)
    },
  },
  storageDomain: {
    async open(opts) {
      capturedDomainTables = opts?.tables ?? null
      return domain
    },
  },
  webServer: {
    register(value) {
      route = value
      return () => {
        disposed = true
      }
    },
    getOrigin() {
      return originRef
    },
  },
  tools: {
    register(definition) {
      registeredTools.set(definition.name, definition)
      return () => registeredTools.delete(definition.name)
    },
  },
  agentPresets: {
    async list() {
      return presetRoster
    },
  },
  // 仅用于回归：会话 cwd 经 DSH 工作区登记反查为测试工作区 id（issue #27）。
  workspaceRegistry: {
    async resolveByPath(path) {
      if (path === '/tmp/tp-smoke-ws-a' || path === '/private/tmp/tp-smoke-ws-a') return { id: 'ws-a', title: '冒烟工作区 A' }
      return undefined
    },
    async create(path, title) {
      const workspace = { id: `ws-import-${createdWorkspaces.length + 1}`, title: title || `导入工作区 ${createdWorkspaces.length + 1}`, path }
      createdWorkspaces.push(workspace)
      return workspace
    },
    async get(id) {
      return createdWorkspaces.find((item) => item.id === id)
    },
    async list() {
      return [...createdWorkspaces]
    },
  },
  llm: {
    stream(options) {
      llmCalls.push(options)
      const system = String(options.system ?? '')
      if (system.includes('内嵌助手')) {
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: '这是内嵌助手的冒烟回答：请先在接口模块完成导入。' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      }
      if (system.includes('测试负责人')) {
        if (sourceAnalyzeFailOnce) {
          sourceAnalyzeFailOnce = false
          return (async function* () {
            yield { type: 'text-delta', index: 0, text: '这次先不输出 JSON，稍后再修正。' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        }
        return (async function* () {
          yield {
            type: 'text-delta',
            index: 0,
            text: JSON.stringify({
              summary: '冒烟：变更影响分析成功',
              risks: ['冒烟风险：执行计划环境来源'],
              testSuggestions: ['冒烟建议：覆盖立即执行回退'],
            }),
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      }
      if (system.includes('用例规范')) {
        const text = JSON.stringify({
          title: '团队用例规范（AI 解析）',
          notes: '冒烟：由样例文件归纳',
          confidence: 0.82,
          fields: {
            title: { rule: '用例标题以「验证」开头', sample: '验证登录成功' },
            steps: { rule: '步骤使用祈使句并逐条编号', sample: '1. 打开登录页' },
          },
          evidence: [{ field: 'title', file: 'sample.md', excerpt: '验证登录成功' }],
        })
        return (async function* () {
          yield { type: 'text-delta', index: 0, text }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      }
      if (system.includes('测试用例草稿')) {
        const text = JSON.stringify({
          cases: [
            {
              title: '验证正常请求返回成功并包含预期字段',
              priority: 'P1',
              kind: 'api',
              steps: ['携带合法参数请求接口', '断言状态码为 200', '断言响应包含约定字段'],
              summary: '冒烟生成用例 1',
            },
            {
              title: '验证缺少必填参数时返回参数错误',
              priority: 'P0',
              kind: 'api',
              steps: ['构造缺少必填参数的请求', '断言返回 4xx 与错误提示'],
              summary: '冒烟生成用例 2',
            },
          ],
          notes: '冒烟：按接口定义生成',
        })
        return (async function* () {
          yield { type: 'text-delta', index: 0, text }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      }
      const text = JSON.stringify({
        summary: '健康检查返回 200，但断言期望 201',
        cause: 'product',
        rootCause: '断言期望值与接口实际状态码不一致，属于用例编写错误而非被测系统缺陷',
        evidence: ['响应状态码 200 与断言期望 201 不一致', '接口 /health 行为符合其文档'],
        suggestions: ['确认断言期望值改为 200', '重新执行该用例确认通过'],
      })
      return (async function* () {
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  },
  agentDefaultModel: {
    currentSelection() {
      return { provider: 'fake', model: 'fake-model' }
    },
  },
  subprocess: {
    async resolveExecutable(command) {
      if (command !== 'node') throw new Error(`unexpected executable: ${command}`)
      return process.execPath
    },
    spawn(spec) {
      webSpawns.push(spec)
      if (spec.argv.includes('codegen')) {
        const outIdx = spec.argv.indexOf('--output')
        const outFile = outIdx >= 0 ? spec.argv[outIdx + 1] : ''
        const targetUrl = spec.argv[spec.argv.length - 1] ?? 'http://127.0.0.1:18082/login'
        if (outFile) {
          writeFileSync(
            outFile,
            [
              "const { chromium } = require('playwright');",
              '(async () => {',
              '  const browser = await chromium.launch({ headless: false });',
              '  const context = await browser.newContext();',
              '  const page = await context.newPage();',
              `  await page.goto(${JSON.stringify(targetUrl)});`,
              "  await page.getByRole('button', { name: '登录' }).click();",
              '  await context.close();',
              '  await browser.close();',
              '})();',
            ].join('\n'),
          )
        }
        return {
          done: Promise.resolve({ exitCode: 0 }),
          collected: { stdout: { text: '' }, stderr: { text: '' } },
        }
      }
      const jobText = readFileSync(spec.argv[2], 'utf8')
      const jobMode = statSync(spec.argv[2]).mode & 0o777
      const job = JSON.parse(jobText)
      if (spec.argv.some((arg) => arg.endsWith('/web.cjs') || arg.endsWith('\\web.cjs'))) {
        const varsEncPath = join(job.outDir, 'vars.enc')
        spec.smokeSnapshot = {
          jobDir: job.outDir,
          jobDirMode: statSync(job.outDir).mode & 0o777,
          jobMode,
          jobText,
          varsEncText: readFileSync(varsEncPath, 'utf8'),
          varsEncMode: statSync(varsEncPath).mode & 0o777,
        }
      }
      if (jobMode !== 0o600) throw new Error(`job.json 权限应为 0o600，实际 ${jobMode.toString(8)}`)
      if ('variables' in job) throw new Error('job.json 不应包含 variables 明文')
      mkdirSync(join(job.outDir, 'screenshots'), { recursive: true })
      writeFileSync(join(job.outDir, 'screenshots', 'final.png'), PNG_BYTES)
      writeFileSync(join(job.outDir, 'trace.zip'), Buffer.from('PK-fake-trace'))
      const shouldFail = String(job.script ?? '').includes('FAIL_STEP')
      writeFileSync(
        join(job.outDir, 'result.json'),
        JSON.stringify(
          shouldFail
            ? {
                status: 'failed',
                steps: [
                  { name: '打开首页', status: 'passed', ms: 120, error: null },
                  { name: '检查标题', status: 'failed', ms: 30, error: '标题应含 FAIL_STEP' },
                ],
                error: '标题应含 FAIL_STEP',
                artifacts: ['screenshots/final.png', 'trace.zip'],
                durationMs: 150,
                browser: 'fake-chrome/1.0',
                networkAccessed: false,
              }
            : {
                status: 'passed',
                steps: [
                  { name: '打开首页', status: 'passed', ms: 120, error: null },
                  { name: '检查标题', status: 'passed', ms: 30, error: null },
                ],
                error: null,
                artifacts: ['screenshots/final.png', 'trace.zip'],
                durationMs: 150,
                browser: 'fake-chrome/1.0',
                networkAccessed: true,
              },
        ),
      )
      return { done: Promise.resolve({ exitCode: 0, signal: null }), stdout: '', stderr: '' }
    },
  },
  effect() {},
}

// 更名迁移（dsh-tp-suite → dsh-testpilot）：预置带旧包名路径与旧凭据键的存量记录，
// 启动时应当改写记录内绝对路径、剔除临时目录里的悬空上传引用，并把密钥搬到新凭据键。
const legacyBundlePath = '/Users/demo/Projects/dsh-plugins/dsh-tp-suite/artifacts'
const currentBundlePath = legacyBundlePath.replace('dsh-tp-suite', 'dsh-testpilot')
const deadUploadPath = join(tmpdir(), 'dsh-tp-suite-uploads', 'missing-doc.md')
await tableOf('docs').put('DOC-LEGACY-1', {
  projectId: 'PROJ-LEGACY',
  id: 'DOC-LEGACY-1',
  title: '更名前的旧文档',
  content: '',
  format: 'text',
  source: 'upload',
  status: 'draft',
  sourceFiles: [legacyBundlePath + '/上传原件.md', deadUploadPath],
  version: 0,
})
await tableOf('settings').put('migration-probe', {
  key: 'migration-probe',
  value: { androidSdkRoot: '/Users/demo/.cache/dsh-tp-suite/android-sdk' },
})
await tableOf('environments').put('ENV-LEGACY-1', {
  projectId: 'PROJ-LEGACY',
  id: 'ENV-LEGACY-1',
  name: '更名前的密钥环境',
  baseUrl: 'http://127.0.0.1:4173',
  variables: [{ key: 'token', value: '', secret: true }],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  createdBy: 'human',
})
credentials.set('TP_SUITE_ENV_LEGACY_1_TOKEN', 'legacy-secret')
// #279：预置只有旧版字符串步骤的历史用例；启动时应幂等补出结构化步骤且不改原编号/原字段。
await tableOf('cases').put('CASE-LEGACY-1', {
  id: 'CASE-LEGACY-1',
  projectId: 'PROJ-LEGACY',
  testPointId: null,
  moduleId: null,
  title: '更名前的旧步骤用例',
  kind: 'manual',
  priority: 'P2',
  steps: ['打开旧页面', '点击保存'],
  status: 'draft',
  review: 'pending',
  reviewStage: 'draft',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  createdBy: 'human',
})

apply(ctx)

if (name !== 'testpilot') throw new Error(`unexpected host name: ${name}`)
if (!route || route.kind !== 'prefix' || route.path !== '/tp/api') throw new Error('route not registered correctly')

const server = createServer((req, res) => {
  try {
    void route.handler(req, res)
  } catch (error) {
    res.writeHead(500)
    res.end(String(error))
  }
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const base = `http://127.0.0.1:${port}`
originRef = base

// 若 127.0.0.1:4173 演示靶场未启动，自动拉起并在进程退出时清理，保证 pnpm test 零前置依赖。
let ownedTargetProc = null
const isDemoTargetReady = async () => {
  try {
    const r = await fetch('http://127.0.0.1:4173/health')
    return r.ok
  } catch {
    return false
  }
}
if (!(await isDemoTargetReady())) {
  ownedTargetProc = spawn(process.execPath, [new URL('../examples/target/server.mjs', import.meta.url).pathname], {
    stdio: 'ignore',
  })
  const stopOwnedTarget = () => {
    try {
      ownedTargetProc?.kill()
    } catch {
      /* ignore */
    }
  }
  process.on('exit', stopOwnedTarget)
  let ready = false
  for (let i = 0; i < 40; i += 1) {
    if (await isDemoTargetReady()) {
      ready = true
      break
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  if (!ready) throw new Error('自动拉起演示靶场 examples/target/server.mjs (127.0.0.1:4173) 失败')
}

// 媒体靶场：回显请求体（校验 multipart / urlencoded）并返回 PNG，用于二进制响应与文件上传冒烟。
const mediaServer = createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    if ((req.url ?? '').startsWith('/binary.png')) {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(PNG_BYTES)
      return
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    const note = raw.match(/name="note"\r\n\r\n([^\r]*)/)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      contentType: String(req.headers['content-type'] ?? ''),
      length: raw.length,
      hasFilename: raw.includes('filename="'),
      note: note ? note[1] : '',
    }))
  })
})
await new Promise((resolve) => mediaServer.listen(0, '127.0.0.1', resolve))
const mediaBase = `http://127.0.0.1:${mediaServer.address().port}`

// #113 靶场：校验 Authorization 头与 JSON 请求体，用于压测场景自定义请求头/变量注入冒烟。
let authHits = 0
let authLastBody = ''
const authServer = createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    authHits += 1
    const raw = Buffer.concat(chunks).toString('utf8')
    authLastBody = raw
    const auth = String(req.headers.authorization ?? '')
    let payload = null
    try {
      payload = JSON.parse(raw || '{}')
    } catch {
      payload = null
    }
    if (auth !== 'Bearer smoke-token-113') {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'unauthorized' }))
      return
    }
    if (req.method === 'POST' && (!payload || typeof payload.product_id !== 'string')) {
      res.writeHead(422, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'product_id required' }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, id: 'P-1' }))
  })
})
await new Promise((resolve) => authServer.listen(0, '127.0.0.1', resolve))
const authBase = `http://127.0.0.1:${authServer.address().port}`
let token = ''
let uiNonce = ''

const api = async (path, init = {}) => {
  const headers = {
    'content-type': 'application/json',
    'x-tp-token': token,
    ...(uiNonce ? { 'x-tp-ui-nonce': uiNonce } : {}),
    ...(init.headers ?? {}),
  }
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers,
  })
  return { status: res.status, body: await res.json() }
}

const expect = (condition, message) => {
  if (!condition) throw new Error(message)
}

const bareBoot = await fetch(`${base}/tp/api/bootstrap`).then((r) => r.json())
expect(typeof bareBoot.token === 'string' && bareBoot.token.length > 20, 'bootstrap 未返回令牌')
expect(!bareBoot.uiNonce, `无浏览器同源头 bootstrap 不应返回 uiNonce：${JSON.stringify(bareBoot)}`)

const boot = await fetch(`${base}/tp/api/bootstrap`, {
  headers: {
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    origin: base,
    referer: `${base}/`,
  },
}).then((r) => r.json())
token = boot.token
uiNonce = boot.uiNonce ?? ''
expect(typeof token === 'string' && token.length > 20, 'bootstrap 未返回令牌')
expect(typeof uiNonce === 'string' && uiNonce.length > 20, 'bootstrap 未返回 uiNonce')

const noToken = await fetch(`${base}/tp/api/overview`)
expect(noToken.status === 401, `无令牌应 401，实际 ${noToken.status}`)

const health = await api('/tp/api/health')
expect(health.status === 200 && health.body.storage.state === 'open', 'health 异常')
expect(health.body.storage.tables.projects === 1, '默认项目未创建')
expect(health.body.tools?.count === 0 && health.body.tools?.mode === 'cli-first', `CLI-first 应注册 0 个内置工具：${JSON.stringify(health.body.tools)}`)
for (let i = 0; i < 40 && existsSync(crashedWebJobDir); i += 1) await new Promise((resolveWait) => setTimeout(resolveWait, 50))
expect(!existsSync(crashedWebJobDir), '#152 宿主启动应清理崩溃残留的 Web job 目录与 vars.enc')

// #347/#348：校验 Host 已生成 0o600 runtime.json（绝不含 uiNonce）与跨工作区 bin/{tp,tp.cjs} shim
const runtimeFile = join(cliCacheDir, 'runtime.json')
const tpShimFile = join(cliCacheDir, 'bin', 'tp')
const tpCjsShimFile = join(cliCacheDir, 'bin', 'tp.cjs')
expect(existsSync(runtimeFile) && existsSync(tpShimFile) && existsSync(tpCjsShimFile), 'CLI 发现文件或跨工作区 shim 未生成')
const runtimeJson = JSON.parse(readFileSync(runtimeFile, 'utf8'))
expect(runtimeJson.baseUrl === base && runtimeJson.token === token && !('uiNonce' in runtimeJson), `runtime.json 内容异常：${JSON.stringify(runtimeJson)}`)
if (process.platform !== 'win32') {
  expect((statSync(runtimeFile).mode & 0o777) === 0o600, `runtime.json 权限应为 0600，实际 ${(statSync(runtimeFile).mode & 0o777).toString(8)}`)
}
const cliRun = (args, opts = {}) =>
  new Promise((resolveRun, rejectRun) => {
    const cleanEnv = { ...process.env, TESTPILOT_CACHE_DIR: cliCacheDir, ...(opts.env ?? {}) }
    if (!opts.keepEnvBase) {
      delete cleanEnv.TP_BASE_URL
      delete cleanEnv.TP_TOKEN
      delete cleanEnv.TP_WORKSPACE_ID
      delete cleanEnv.TP_PROJECT_ID
    }
    const child = spawn(process.execPath, [tpCjsShimFile, ...args], {
      cwd: opts.cwd ?? tmpdir(),
      env: cleanEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d) => { stdout += d })
    child.stderr.on('data', (d) => { stderr += d })
    child.on('error', rejectRun)
    child.on('close', (code) => resolveRun({ code, stdout, stderr }))
    if (opts.stdin !== undefined) child.stdin.write(opts.stdin)
    child.stdin.end()
  })
const cliJson = async (args, opts = {}) => {
  const res = await cliRun(args, opts)
  if (res.code !== 0) {
    throw new Error(`CLI 失败 (${args.join(' ')}): code=${res.code} stderr=${res.stderr} stdout=${res.stdout}`)
  }
  return JSON.parse(res.stdout)
}
const doctorOut = await cliJson(['doctor'])
expect(
  doctorOut.ok === true && doctorOut.runtimeLoaded === true && doctorOut.baseUrl === base && doctorOut.actor === 'ai',
  `跨目录零配置 tp doctor 失败：${JSON.stringify(doctorOut)}`,
)
// #351：验证 Host 已将 bin 目录注入 process.env.PATH，可直接调用裸命令 `tp` 与 `testpilot`
expect((process.env.PATH ?? '').includes(join(cliCacheDir, 'bin')), 'Host 启动未将 CLI bin 注入 process.env.PATH')
const execFileAsyncGlobal = promisify(execFile)
const { stdout: bareTpOut } = await execFileAsyncGlobal('tp', ['doctor'], {
  cwd: tmpdir(),
  env: { ...process.env, TESTPILOT_CACHE_DIR: cliCacheDir },
  encoding: 'utf8',
})
const bareTpDoctor = JSON.parse(bareTpOut)
expect(bareTpDoctor.ok === true && bareTpDoctor.baseUrl === base, `直接调用全局裸命令 tp doctor 失败：${JSON.stringify(bareTpDoctor)}`)
const { stdout: bareAliasOut } = await execFileAsyncGlobal('testpilot', ['doctor'], {
  cwd: tmpdir(),
  env: { ...process.env, TESTPILOT_CACHE_DIR: cliCacheDir },
  encoding: 'utf8',
})
const bareAliasDoctor = JSON.parse(bareAliasOut)
expect(bareAliasDoctor.ok === true && bareAliasDoctor.baseUrl === base, `直接调用别名命令 testpilot doctor 失败：${JSON.stringify(bareAliasDoctor)}`)
// #351：验证用户级 ~/.local/bin 软链注册与同名文件防覆盖保护
const tempUserBinClean = join(artifactsDir, 'user-bin-clean')
const regClean = ensureCliShims(runtimeJson.cliPath, { userBinDir: tempUserBinClean })
expect(
  regClean.userLinks.some((l) => l.name === 'tp' && l.status === 'linked') &&
    regClean.userLinks.some((l) => l.name === 'testpilot' && l.status === 'linked'),
  `用户目录软链注册失败：${JSON.stringify(regClean)}`,
)
const tempUserBinConflict = join(artifactsDir, 'user-bin-conflict')
mkdirSync(tempUserBinConflict, { recursive: true })
const customTpFile = join(tempUserBinConflict, 'tp')
writeFileSync(customTpFile, '#!/bin/sh\necho custom-tp\n', 'utf8')
const regConflict = ensureCliShims(runtimeJson.cliPath, { userBinDir: tempUserBinConflict })
expect(
  regConflict.userLinks.some((l) => l.name === 'tp' && l.status === 'skipped_conflict') &&
    regConflict.userLinks.some((l) => l.name === 'testpilot' && l.status === 'linked') &&
    readFileSync(customTpFile, 'utf8').includes('custom-tp'),
  `防冲突保护失效：${JSON.stringify(regConflict)}`,
)
const cliClarResources = await cliJson(['resources'])
expect(
  cliClarResources.ok === true && cliClarResources.resources?.clarifications === '/tp/api/clarifications',
  `#99 CLI 应支持 clarifications 资源：${JSON.stringify(cliClarResources)}`,
)

// 更名迁移断言：旧包名路径改写、悬空上传引用剔除、凭据键前缀迁移且不残留旧键。
const migratedDoc = tables.get('docs').get('DOC-LEGACY-1')
expect(
  Array.isArray(migratedDoc?.sourceFiles) && migratedDoc.sourceFiles.length === 1 && migratedDoc.sourceFiles[0] === currentBundlePath + '/上传原件.md',
  `更名迁移未改写文档路径：${JSON.stringify(migratedDoc?.sourceFiles)}`,
)
const migratedSetting = tables.get('settings').get('migration-probe')
expect(
  migratedSetting?.value?.androidSdkRoot === '/Users/demo/.cache/dsh-testpilot/android-sdk',
  `更名迁移未改写设置路径：${JSON.stringify(migratedSetting?.value)}`,
)
expect(tables.get('settings').get('migration-rename-testpilot')?.value?.at, '更名迁移标记未写入')
expect(
  credentials.get('TESTPILOT_ENV_LEGACY_1_TOKEN') === 'legacy-secret' && !credentials.has('TP_SUITE_ENV_LEGACY_1_TOKEN'),
  `凭据键未迁移：${JSON.stringify([...credentials.keys()])}`,
)
const migratedCase = tables.get('cases').get('CASE-LEGACY-1')
expect(
  migratedCase?.steps?.length === 2 &&
    migratedCase.structuredSteps?.length === 2 &&
    migratedCase.structuredSteps[0]?.seq === 1 &&
    migratedCase.structuredSteps[0]?.action === '打开旧页面' &&
    migratedCase.structuredSteps[0]?.expected === '' &&
    migratedCase.structuredSteps[1]?.seq === 2 &&
    migratedCase.structuredSteps[1]?.action === '点击保存' &&
    migratedCase.title === '更名前的旧步骤用例',
  `#279 旧步骤迁移失败：${JSON.stringify(migratedCase?.structuredSteps)}`,
)
// 迁移断言完成后清掉种子，避免影响后续工作区计数断言。
for (const [table, key] of [['docs', 'DOC-LEGACY-1'], ['settings', 'migration-probe'], ['environments', 'ENV-LEGACY-1'], ['cases', 'CASE-LEGACY-1']]) {
  tables.get(table)?.delete(key)
}

const doc = await api('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: '演示 PRD', content: '登录需求…' }) })
expect(doc.status === 201 && doc.body.item.id === 'DOC-001', `文档创建失败：${JSON.stringify(doc.body)}`)
expect(doc.body.item.status === 'draft', '新文档应为 draft')
expect(doc.body.item.sourceType === 'paste' && doc.body.item.version === 0 && doc.body.item.normalizeStatus === 'draft', `文档规范化默认值异常：${JSON.stringify(doc.body.item).slice(0, 300)}`)

const confirmed = await api(`/tp/api/docs/${doc.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
expect(confirmed.status === 200 && confirmed.body.item.status === 'confirmed', '文档确认失败')

const bad = await api('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: '' }) })
expect(bad.status === 422, `空标题应 422，实际 ${bad.status}`)

const tp = await api('/tp/api/testpoints', { method: 'POST', body: JSON.stringify({ title: '错误密码返回 401', category: 'api', priority: 'P0', docId: doc.body.item.id }) })
expect(tp.status === 201 && tp.body.item.id === 'TP-001', '测试点创建失败')

const cs = await api('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: '错误密码登录', kind: 'api', priority: 'P0', steps: ['请求登录', '断言 401'], testPointId: tp.body.item.id }) })
expect(cs.status === 201 && cs.body.item.id === 'CASE-001', '用例创建失败')

// v1.19 #98：需求文档规范化（章节+原文引用、草稿确认与版本递增）
const normSave = await api(`/tp/api/docs/${doc.body.item.id}/normalize`, {
  method: 'POST',
  body: JSON.stringify({ normalized: { background: { text: '登录需求', refs: ['登录需求…'] }, rules: { text: '账号密码登录' } } }),
})
expect(normSave.status === 200 && normSave.body.item.normalizeStatus === 'draft', `规范化保存失败：${JSON.stringify(normSave.body).slice(0, 300)}`)
expect(normSave.body.item.normalized.background.refs[0] === '登录需求…', '原文片段引用未保留')
const normBad = await api(`/tp/api/docs/${doc.body.item.id}/normalize`, { method: 'POST', body: JSON.stringify({ normalized: { background: { text: 1 } } }) })
expect(normBad.status === 422, `非法规范化内容应 422，实际 ${normBad.status}`)
const normConfirm1 = await api(`/tp/api/docs/${doc.body.item.id}/normalize/confirm`, { method: 'POST', body: '{}' })
expect(normConfirm1.status === 200 && normConfirm1.body.item.normalizeStatus === 'confirmed' && normConfirm1.body.item.version === 1, `首次确认失败：${JSON.stringify(normConfirm1.body).slice(0, 300)}`)
const normConfirmAgain = await api(`/tp/api/docs/${doc.body.item.id}/normalize/confirm`, { method: 'POST', body: '{}' })
expect(normConfirmAgain.status === 409, `已确认后重复确认应 409，实际 ${normConfirmAgain.status}`)
const normEdit = await api(`/tp/api/docs/${doc.body.item.id}/normalize`, {
  method: 'POST',
  body: JSON.stringify({ normalized: { background: { text: '登录需求（修订）', refs: [] }, rules: { text: '账号密码 + 短信验证码登录' } } }),
})
expect(normEdit.status === 200 && normEdit.body.item.normalizeStatus === 'draft' && normEdit.body.item.version === 1, '修订后应回到草稿且版本不变')
const normConfirm2 = await api(`/tp/api/docs/${doc.body.item.id}/normalize/confirm`, { method: 'POST', body: '{}' })
expect(normConfirm2.status === 200 && normConfirm2.body.item.version === 2, `二次确认应升到 v2：${JSON.stringify(normConfirm2.body).slice(0, 300)}`)
const iterPatch = await api(`/tp/api/docs/${doc.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ isIteration: true }) })
expect(iterPatch.status === 200 && iterPatch.body.item.isIteration === true, '迭代需求标记未保存')
const emptyDoc = await api('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: '空规范化文档' }) })
const emptyConfirm = await api(`/tp/api/docs/${emptyDoc.body.item.id}/normalize/confirm`, { method: 'POST', body: '{}' })
expect(emptyConfirm.status === 422 && String(emptyConfirm.body.error ?? '').includes('规范化结果为空'), `空规范化确认应 422：${JSON.stringify(emptyConfirm.body)}`)
await api(`/tp/api/docs/${emptyDoc.body.item.id}`, { method: 'DELETE' })
console.log(`- v1.19 #98: 文档规范化=${doc.body.item.id} 版本=${normConfirm2.body.item.version} 原文引用=ok 迭代标记=ok`)

// #100 团队用例规范：草稿→编辑→确认→版本递增→旧版本保留→已确认不可改→工作区隔离
const spec = await api('/tp/api/case-specs', { method: 'POST', body: JSON.stringify({ title: '团队用例规范', notes: '来自样例归纳', fields: { title: { required: true, rule: '以「验证」开头', sample: '验证登录成功' } } }) })
expect(spec.status === 201 && spec.body.item.id === 'CSPEC-001', `用例规范创建失败：${JSON.stringify(spec.body)}`)
expect(spec.body.item.status === 'draft' && spec.body.item.version === 1 && spec.body.item.lineage === 'CSPEC-001', '用例规范初始版本错误')
expect(spec.body.item.fields.title.required === true && spec.body.item.fields.title.rule === '以「验证」开头', '用例规范字段规则未保存')
expect(spec.body.item.fields.steps.rule === '' && spec.body.item.fields.forbidden.required === false, '用例规范默认字段错误')
const specPatched = await api('/tp/api/case-specs/CSPEC-001', { method: 'PATCH', body: JSON.stringify({ notes: '补充清理步骤要求', fields: { cleanup: { required: true, rule: '必须清理测试数据' }, expected: { rule: '断言返回 200 与约定字段' } } }) })
expect(specPatched.status === 200 && specPatched.body.item.fields.cleanup.required === true && specPatched.body.item.fields.expected.rule === '断言返回 200 与约定字段', '用例规范草稿编辑失败')
expect(specPatched.body.item.fields.title.sample === '验证登录成功', '用例规范编辑丢失既有字段')
const specConfirmed = await api('/tp/api/case-specs/CSPEC-001/confirm', { method: 'POST', body: '{}' })
expect(specConfirmed.status === 200 && specConfirmed.body.item.status === 'confirmed', '用例规范确认失败')
const specEditConfirmed = await api('/tp/api/case-specs/CSPEC-001', { method: 'PATCH', body: JSON.stringify({ notes: '不应生效' }) })
expect(specEditConfirmed.status === 409, `已确认规范应拒绝编辑，实际 ${specEditConfirmed.status}`)
const specV2 = await api('/tp/api/case-specs', { method: 'POST', body: JSON.stringify({ title: '团队用例规范', lineage: 'CSPEC-001' }) })
expect(specV2.status === 201 && specV2.body.item.id === 'CSPEC-002' && specV2.body.item.version === 2, `规范新版本创建失败：${JSON.stringify(specV2.body)}`)
expect(specV2.body.item.status === 'draft', '规范新版本应为草稿')
const specV2Patched = await api('/tp/api/case-specs/CSPEC-002', { method: 'PATCH', body: JSON.stringify({ fields: { title: { required: true, rule: '标题需包含业务域与验证点' } } }) })
expect(specV2Patched.status === 200 && specV2Patched.body.item.fields.title.rule === '标题需包含业务域与验证点', `规范新版本草稿编辑失败：${JSON.stringify(specV2Patched.body)}`)
const specList = await api('/tp/api/case-specs?lineage=CSPEC-001')
expect(specList.status === 200 && specList.body.items.length === 2, '规范版本列表错误')
const specOld = await api('/tp/api/case-specs/CSPEC-001')
expect(specOld.status === 200 && specOld.body.item.status === 'confirmed' && specOld.body.item.version === 1, '旧版本应保留且可查询')
const specBadTitle = await api('/tp/api/case-specs', { method: 'POST', body: JSON.stringify({ title: 'x'.repeat(200) }) })
expect(specBadTitle.status === 422, `超长标题应 422，实际 ${specBadTitle.status}`)
const specBadLineage = await api('/tp/api/case-specs', { method: 'POST', body: JSON.stringify({ title: '示例', lineage: 'CSPEC-999' }) })
expect(specBadLineage.status === 422, `不存在的谱系应 422，实际 ${specBadLineage.status}`)
const specOtherWs = await api('/tp/api/case-specs', { headers: { 'x-tp-workspace': 'WS-OTHER-100' } })
expect(specOtherWs.status === 200 && specOtherWs.body.items.length === 0, '用例规范未按工作区隔离')
const specNoId = await api('/tp/api/case-specs/CSPEC-999')
expect(specNoId.status === 404, `不存在的规范应 404，实际 ${specNoId.status}`)
// #101 AI 解析：样例内容 → 规范草案（不落库），提示词携带字段契约
const specParse = await api('/tp/api/case-specs/parse', {
  method: 'POST',
  body: JSON.stringify({
    files: [{ name: 'sample.md', content: '# 团队样例\n验证登录成功\n1. 打开登录页' }],
  }),
})
expect(specParse.status === 200 && specParse.body.ok === true, `用例规范解析失败：${JSON.stringify(specParse.body)}`)
expect(specParse.body.draft.title === '团队用例规范（AI 解析）' && specParse.body.draft.confidence === 0.82, '用例规范解析草案内容错误')
expect(specParse.body.draft.fields.title.rule === '用例标题以「验证」开头', '用例规范解析字段规则缺失')
expect(Array.isArray(specParse.body.draft.evidence) && specParse.body.draft.evidence.length === 1, '用例规范解析证据缺失')
expect(specParse.body.model === 'fake/fake-model', '用例规范解析模型标记错误')
expect(llmCalls[llmCalls.length - 1].system.includes('用例规范'), '用例规范解析提示词缺失')
const specParseBad = await api('/tp/api/case-specs/parse', { method: 'POST', body: JSON.stringify({ files: [] }) })
expect(specParseBad.status === 422, `空文件解析应 422，实际 ${specParseBad.status}`)



// #102 生成用例应用团队用例规范：CLI 批量写入自动锁定已确认版本并写入用例
const specCases = await cliJson(['draft', 'cases', '--stdin'], {
  stdin: JSON.stringify({
    caseSpecId: 'CSPEC-001',
    items: [{ title: '验证规范来源盖章', priority: 'P2', steps: ['打开登录页', '输入错误密码并提交'] }],
  }),
})
expect(
  specCases.items.length === 1 &&
    specCases.items[0].caseSpecId === 'CSPEC-001' &&
    specCases.items[0].caseSpecVersion === 1 &&
    JSON.stringify(specCases.items[0].caseSpecCoveredFields) === JSON.stringify(['title', 'expected', 'cleanup']),
  `CLI 生成的用例未应用团队规范或覆盖字段错误：${JSON.stringify(specCases.items[0])}`,
)
const draftSpecRes = await cliRun(['draft', 'cases', '--stdin'], {
  stdin: JSON.stringify({ caseSpecId: 'CSPEC-002', items: [{ title: '验证未确认规范', steps: ['步骤'] }] }),
})
expect(draftSpecRes.code !== 0 && draftSpecRes.stderr.includes('CASE_SPEC_UNCONFIRMED'), `未确认规范不应可用于生成用例：${draftSpecRes.stderr}`)
const specCasesDefault = await cliJson(['draft', 'cases', '--stdin'], {
  stdin: JSON.stringify([{ title: '验证默认规范兜底', steps: ['步骤'] }]),
})
expect(
  specCasesDefault.items[0].caseSpecId === 'CSPEC-001' &&
    specCasesDefault.items[0].caseSpecVersion === 1 &&
    JSON.stringify(specCasesDefault.items[0].caseSpecCoveredFields) === JSON.stringify(['title', 'expected', 'cleanup']),
  '未显式指定时未使用已确认的最新规范',
)
console.log(`- #102: 规范生成用例=${specCases.items[0].id} 版本=${specCases.items[0].caseSpecVersion}`)

console.log(`- #100: 用例规范=${spec.body.item.id} 版本=${specV2.body.item.version} 工作区隔离=ok`)

const overview = await api('/tp/api/overview')
expect(overview.status === 200, 'overview 失败')
expect(overview.body.counts.docs === 1 && overview.body.counts.testpoints === 1 && overview.body.counts.cases === 3, `overview 计数错误：${JSON.stringify(overview.body.counts)}`)
expect(overview.body.recentDocs.length === 1 && overview.body.recentDocs[0].title === '演示 PRD', 'recentDocs 错误')

const docSearchHit = await api('/tp/api/docs?q=' + encodeURIComponent('登录需求'))
expect(docSearchHit.status === 200 && docSearchHit.body.items.length >= 1, '文档全文检索未命中')
const docSearchMiss = await api('/tp/api/docs?q=' + encodeURIComponent('不存在的关键字zzz'))
expect(docSearchMiss.status === 200 && docSearchMiss.body.items.length === 0, '文档全文检索误命中')
const aiChat = await api('/tp/api/ai/chat', { method: 'POST', body: JSON.stringify({ prompt: '帮我梳理登录测试点' }) })
expect(aiChat.status === 200 && String(aiChat.body.text ?? '').includes('内嵌助手的冒烟回答'), 'AI 对话回答异常')
expect(aiChat.body.model === 'fake/fake-model', 'AI 对话模型标识异常')
const aiChatEmpty = await api('/tp/api/ai/chat', { method: 'POST', body: JSON.stringify({ prompt: '' }) })
expect(aiChatEmpty.status === 422, `AI 空问题应返回 422，实际 ${aiChatEmpty.status}`)
console.log(`- v1.8: 文档检索=${docSearchHit.body.items.length} AI对话=ok`)

const notFound = await api('/tp/api/docs/NOPE')
expect(notFound.status === 404, '未知文档应 404')

// CLI-first：确认内置工具彻底清零，并验证通过跨目录 CLI 通道完成读/写闭环与 L2 拦截
expect(registeredTools.size === 0, `CLI-first 应注册 0 个 TestPilot 工具，实际 ${registeredTools.size}`)
// preset-agent：只注入测试模式提示词；8 个测试技能由 skill-filesystem 在 preset 作用域加载
const presetMod = await import('../dist/host/preset-agent.js')
const promptSections = []
presetMod.apply({
  systemPrompt: { section: (s) => { promptSections.push(s); return () => {} } },
  effect: (fn) => { fn() },
})
expect(promptSections.length === 1, `preset-agent 应注册 1 段 systemPrompt，实际 ${promptSections.length}`)
expect(promptSections[0]?.name === 'test-mode-rules' && String(promptSections[0]?.text).includes('测试工程师'), 'preset-agent 测试模式提示词异常')
expect(
  ['工作区文件约定', 'artifacts/RUN-xxx/', 'notes/YYYYMMDD-<topic>.md', 'AGENTS.md'].every((token) =>
    String(promptSections[0]?.text).includes(token),
  ),
  'preset-agent 缺少工作区文件落地规范',
)
const listed = await cliJson(['query', 'docs', '--limit', '10', '--fields', 'id,title,status'])
expect(Array.isArray(listed.items) && listed.items.length === 1 && Object.keys(listed.items[0]).length <= 3, `CLI query docs 异常：${JSON.stringify(listed)}`)
const read = await cliJson(['doc', 'read', doc.body.item.id])
expect(read.item.content.includes('登录需求'), `CLI doc read 正文错误：${JSON.stringify(read)}`)
const points = await cliJson(['draft', 'testpoints', '--stdin'], {
  stdin: JSON.stringify({ items: [{ docId: doc.body.item.id, title: '连续错误密码触发锁定', priority: 'P1' }] }),
})
expect(points.items.length === 1 && points.items[0].status === 'draft' && points.items[0].id === 'TP-002', 'CLI draft testpoints 应创建草稿 TP-002')
const cliConfirmBlocked = await cliRun(['status', 'testpoints', '--id', 'TP-002', '--to', 'confirmed'])
expect(cliConfirmBlocked.code !== 0 && cliConfirmBlocked.stderr.includes('L2_FORBIDDEN'), `CLI 应拦截直接确认测试点：${cliConfirmBlocked.stderr}`)
const moved = await api('/tp/api/testpoints/TP-002', { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
expect(moved.status === 200 && moved.body.item.status === 'confirmed', '人工确认 TP-002 未生效')
// ---------- M2：OpenAPI 导入 / 环境 / 执行 / 运行记录 ----------

const openapiYaml = `openapi: 3.0.0
info: { title: smoke api, version: '1.0' }
paths:
  /tp/api/health:
    get: { summary: 健康检查 }
  /tp/api/overview:
    get: { summary: 概览 }
`

const imported = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: openapiYaml }) })
expect(imported.status === 200 && imported.body.imported === 2, `导入应新增 2 个接口：${JSON.stringify(imported.body)}`)
expect(imported.body.items[0].id === 'API-001' && imported.body.items[0].source === 'openapi', '导入接口编号/来源错误')

const again = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: openapiYaml }) })
expect(again.body.imported === 0 && again.body.skippedExisting === 2, '重复导入应全部跳过')

// #120：导入结果回流——每次导入落一条记录，数字与响应同口径，可按工作区回看。
expect(
  imported.body.record && imported.body.record.imported === 2 && imported.body.record.enriched === 0 && imported.body.record.skippedExisting === 0,
  `首次导入应返回导入记录且数字与响应一致：${JSON.stringify(imported.body.record)}`,
)
expect(
  again.body.record && again.body.record.imported === 0 && again.body.record.skippedExisting === 2,
  `重复导入的记录应全部记为已存在：${JSON.stringify(again.body.record)}`,
)
const importHistory = await api('/tp/api/imports?limit=5')
expect(importHistory.status === 200 && importHistory.body.items.length >= 2, '导入历史应可回看')
expect(importHistory.body.items[0].id === again.body.record.id, '导入历史应按时间倒序，最新记录在前')

const env = await api('/tp/api/environments', { method: 'POST', body: JSON.stringify({ name: '本地冒烟', baseUrl: base }) })
expect(env.status === 201 && env.body.item.id === 'ENV-001', '环境创建失败')

const badFormatEnv = await api('/tp/api/environments', { method: 'POST', body: JSON.stringify({ name: '非法地址', baseUrl: 'notaurl' }) })
expect(
  badFormatEnv.status === 422 && String(badFormatEnv.body.error).includes('格式不正确'),
  `非法 base_url 应返回中文 422：${JSON.stringify(badFormatEnv.body)}`,
)

const badProtocolEnv = await api('/tp/api/environments', { method: 'POST', body: JSON.stringify({ name: '非法协议', baseUrl: 'ftp://127.0.0.1' }) })
expect(
  badProtocolEnv.status === 422 && String(badProtocolEnv.body.error).includes('http/https'),
  `非 http(s) base_url 应返回中文 422：${JSON.stringify(badProtocolEnv.body)}`,
)

const outOfScopeEnv = await api('/tp/api/environments', { method: 'POST', body: JSON.stringify({ name: '外部地址', baseUrl: 'http://example.com' }) })
expect(
  outOfScopeEnv.status === 422 && outOfScopeEnv.body.code === 'ALLOWLIST_BLOCKED',
  `非白名单 base_url 应返回 ALLOWLIST_BLOCKED 422：${JSON.stringify(outOfScopeEnv.body)}`,
)

const badPatchEnv = await api('/tp/api/environments/ENV-001', { method: 'PATCH', body: JSON.stringify({ baseUrl: 'ftp://127.0.0.1' }) })
expect(
  badPatchEnv.status === 422 && String(badPatchEnv.body.error).includes('http/https'),
  `PATCH 非法 base_url 应返回中文 422：${JSON.stringify(badPatchEnv.body)}`,
)

const passed = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001' }) })
expect(passed.status === 200 && passed.body.run.status === 'passed' && passed.body.run.response.status === 200, `执行应通过：${JSON.stringify(passed.body)}`)
expect(passed.body.run.id === 'RUN-001', '运行编号应为 RUN-001')

const withAssert = await api('/tp/api/interfaces', { method: 'POST', body: JSON.stringify({ name: '错误断言', method: 'GET', path: '/tp/api/health', assertions: [{ type: 'status', expected: 201 }] }) })
expect(withAssert.status === 201 && withAssert.body.item.id === 'API-003', '手建接口失败')

const failed = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ interfaceId: 'API-003', environmentId: 'ENV-001' }) })
expect(failed.body.run.status === 'failed', `断言失败应 failed：${JSON.stringify(failed.body)}`)
expect(failed.body.result.assertions[0].ok === false, '断言结果应为不通过')

const blocked = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ method: 'GET', url: 'http://example.com/' }) })
expect(blocked.body.result.ok === false && blocked.body.result.error.includes('白名单'), `非回环地址应被拒绝：${JSON.stringify(blocked.body)}`)

// #133：面向用户的错误为中文主文案，底层英文原文单独保留为 detail，供 UI 折叠展示。
const invalidDebugUrl = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ method: 'GET', url: 'not-a-url' }) })
expect(
  invalidDebugUrl.status === 422 &&
    invalidDebugUrl.body.error === '请求地址格式不正确，请检查协议（http/https）与主机名' &&
    invalidDebugUrl.body.detail === 'Invalid URL',
  `#133 非法 URL 应返回中文 422 + 原始 detail：${JSON.stringify(invalidDebugUrl.body)}`,
)
const networkDebug = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ method: 'GET', url: 'http://127.0.0.1:1/unreachable', timeoutMs: 1000 }) })
expect(
  networkDebug.status === 200 &&
    networkDebug.body.run.status === 'error' &&
    networkDebug.body.run.error.includes('无法连接到目标服务') &&
    !networkDebug.body.run.error.includes('fetch failed') &&
    typeof networkDebug.body.run.errorDetail === 'string' &&
    networkDebug.body.run.errorDetail.length > 0 &&
    networkDebug.body.result.errorDetail === networkDebug.body.run.errorDetail,
  `#133 网络失败应保留中文主文案与原始 errorDetail：${JSON.stringify(networkDebug.body)}`,
)

const runsList = await api('/tp/api/runs')
expect(runsList.status === 200 && runsList.body.items.length >= 3, `运行记录应 >=3：${runsList.status}`)

const toolInterfaces = await cliJson(['query', 'interfaces', '--limit', '50'])
expect(toolInterfaces.items.length === 3, `CLI query interfaces 应返回 3 个：${toolInterfaces.items.length}`)
const createdApiOne = await cliJson(['draft', 'interfaces', '--stdin'], {
  stdin: JSON.stringify({ name: 'AI 登记接口', method: 'GET', path: '/tp/api/runs' }),
})
expect(createdApiOne.item?.id === 'API-004', `CLI draft interfaces 应创建 API-004：${JSON.stringify(createdApiOne)}`)
const runTool = await cliJson(['api', 'run', 'API-001', '--env', 'ENV-001'])
expect(runTool.ok === true && runTool.result.ok === true, 'CLI api run 应执行成功')

const jsonpathApi = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({
    name: '五种断言 + 提取',
    method: 'GET',
    path: '/tp/api/health',
    assertions: [
      { type: 'status', expected: 200 },
      { type: 'jsonpath', path: '$.storage.state', expected: 'open' },
      { type: 'contains', expected: 'testpilot' },
      { type: 'max_ms', expected: 5000 },
      { type: 'schema', expected: { type: 'object', required: ['ok', 'storage'] } },
    ],
    extracts: [{ name: 'domain', from: 'jsonpath', expr: '$.storage.domain' }, { name: 'name', from: 'regex', expr: '"name":"([a-z-]+)"' }],
  }),
})
expect(jsonpathApi.status === 201 && jsonpathApi.body.item.id === 'API-005', '五种断言接口创建失败')
const jp = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ interfaceId: 'API-005', environmentId: 'ENV-001' }) })
expect(jp.body.run.status === 'passed' && jp.body.result.assertions.every((item) => item.ok), `全部示例断言应通过：${JSON.stringify(jp.body.result)}`)
expect(jp.body.run.extracted.domain === 'testpilot' && jp.body.run.extracted.name === 'testpilot', `变量提取错误：${JSON.stringify(jp.body.run.extracted)}`)

const targetSpec = readFileSync(new URL('../examples/target/openapi.json', import.meta.url), 'utf8')
const targetImport = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: targetSpec }) })
expect(targetImport.status === 200 && targetImport.body.imported === 20 && targetImport.body.items[0].id === 'API-006', `靶场 OpenAPI 导入失败：${JSON.stringify(targetImport.body)}`)
expect(
  targetImport.body.items.every((item) => item.params.length > 0 || item.responseFields.length > 0),
  `靶场接口应解析出参数/响应字段：${JSON.stringify(targetImport.body.items)}`,
)
const importedLogin = targetImport.body.items.find((item) => item.method === 'POST' && item.path === '/api/auth/login')
expect(
  importedLogin &&
    typeof importedLogin.body === 'string' &&
    importedLogin.body.includes('"username": "demo"') &&
    importedLogin.body.includes('"password": ""') &&
    !importedLogin.body.includes('demo123'),
  `OpenAPI 请求体示例未导入或未脱敏：${JSON.stringify(importedLogin)}`,
)
const importedBodyFields = (importedLogin.params ?? []).filter((param) => param.in === 'body')
expect(
  importedBodyFields.some((param) => param.name === 'username' && param.type === 'string' && param.required === true) &&
    importedBodyFields.some((param) => param.name === 'password' && param.type === 'string' && param.required === true),
  `OpenAPI 请求体字段类型/必填未解析：${JSON.stringify(importedBodyFields)}`,
)
const reimport = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: targetSpec }) })
expect(reimport.body.imported === 0 && reimport.body.skippedExisting === 20, `重复导入应全部跳过：${JSON.stringify(reimport.body)}`)
const clearedBody = await api(`/tp/api/interfaces/${importedLogin.id}`, { method: 'PATCH', body: JSON.stringify({ body: '' }) })
expect(clearedBody.body.item.body === '', '清空请求体失败')
const refill = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: targetSpec }) })
const refilledBody = await api(`/tp/api/interfaces/${importedLogin.id}`)
expect(
  refill.body.imported === 0 && refill.body.enriched >= 1 && refilledBody.body.item.body.includes('"username": "demo"'),
  `重复导入应补全空请求体：${JSON.stringify(refill.body)}`,
)

const deps = await api('/tp/api/dependencies')
expect(deps.status === 200 && deps.body.ok === true, `依赖图谱接口失败：${deps.status}`)
const dep = deps.body
expect(dep.stats.registeredInterfaces === 25, `依赖图谱登记接口数错误：${JSON.stringify(dep.stats)}`)
expect(dep.stats.mappingCount >= 6, `依赖映射过少：${JSON.stringify(dep.stats)}`)
expect(dep.stats.pendingCount === dep.stats.mappingCount && dep.stats.verifiedCount === 0, `待验证映射计数错误：${JSON.stringify(dep.stats)}`)
expect(
  dep.mappings.some((item) => item.sourceInterfaceId === 'API-009' && item.targetInterfaceId === 'API-010' && item.targetParam === 'product_id'),
  `缺少商品列表→商品详情的 product_id 映射：${JSON.stringify(dep.mappings.map((item) => item.basis))}`,
)
expect(
  dep.mappings.some((item) => item.sourceInterfaceId === 'API-007' && item.targetInterfaceId === 'API-008' && item.targetParam === 'token'),
  `缺少登录 token→用户信息 header 映射：${JSON.stringify(dep.mappings.map((item) => item.basis))}`,
)
expect(
  dep.nodes.length === 25 && dep.nodes.filter((node) => node.linked).length === dep.stats.linkedInterfaces,
  `依赖图谱节点错误：${JSON.stringify(dep.nodes)}`,
)

/* ---------- 生成用例（v1.1，ADR-0023） ---------- */

const generate = await api('/tp/api/interfaces/API-006/generate-cases', {
  method: 'POST',
  body: JSON.stringify({ count: 2, focus: '优先覆盖异常与边界' }),
})
expect(
  generate.status === 201 &&
    generate.body.created.length === 2 &&
    generate.body.created.every(
      (item) =>
        item.interfaceId === 'API-006' &&
        item.status === 'draft' &&
        item.review === 'pending' &&
        item.testPointId === null &&
        item.kind === 'api' &&
        item.createdBy === 'ai' &&
        item.steps.length >= 2 &&
        JSON.stringify(item.caseSpecCoveredFields) === JSON.stringify(['title', 'expected', 'cleanup']),
    ) &&
    generate.body.model === 'fake/fake-model',
  `AI 生成用例失败：${JSON.stringify(generate.body)}`,
)
expect(
  llmCalls.some((item) => String(item.system).includes('测试用例草稿')),
  `生成用例应使用生成提示：${JSON.stringify(llmCalls.map((item) => item.system))}`,
)
const generatedIds = generate.body.created.map((item) => item.id)
expect(generatedIds.every((id) => /^CASE-\d{3,}$/.test(id)), `生成用例编号错误：${generatedIds.join(',')}`)

const scenario = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '健康检查节点流',
    description: '冒烟：5 步串行（前置 → 等待 → 断言 → 复核 → 收尾）',
    steps: [
      { kind: 'request', interfaceId: 'API-005', name: '前置：健康检查' },
      { kind: 'wait', waitMs: 20, name: '等待 20ms' },
      { kind: 'request', interfaceId: 'API-005', name: '断言：再查一次' },
      { kind: 'request', interfaceId: 'API-005', name: '复核：第三次' },
      { kind: 'wait', waitMs: 10, name: '收尾等待 10ms' },
    ],
  }),
})
expect(scenario.status === 200 && scenario.body.item.id === 'SCN-001', `节点流创建失败：${JSON.stringify(scenario.body)}`)
expect(
  scenario.body.item.steps.length === 5 && scenario.body.item.steps[0].nodeId === 'N1',
  `节点流步骤规范化错误：${JSON.stringify(scenario.body.item.steps)}`,
)
await api('/tp/api/scenarios/SCN-001', { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const scenarioRun = await api('/tp/api/scenarios/SCN-001/execute', {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
expect(scenarioRun.status === 200 && /^RUN-\d{3,}$/.test(scenarioRun.body.run.id), `节点流执行失败：${JSON.stringify(scenarioRun.body)}`)
expect(
  scenarioRun.body.run.status === 'passed' &&
    scenarioRun.body.run.steps.length === 5 &&
    scenarioRun.body.run.steps.every((item) => item.status === 'passed') &&
    scenarioRun.body.run.steps[0].statusCode === 200,
  `节点流逐节点结果错误：${JSON.stringify(scenarioRun.body.run.steps)}`,
)
expect(scenarioRun.body.run.extracted.domain === 'testpilot', `节点流变量传递错误：${JSON.stringify(scenarioRun.body.run.extracted)}`)

// 单步明细：request / response 必须完整落库，供运行详情抽屉的「请求详情 / 响应详情」标签展示。
const healthStep = scenarioRun.body.run.steps[0]
expect(
  healthStep.request &&
    healthStep.request.method === 'GET' &&
    /^http:\/\/127\.0\.0\.1:\d+\/tp\/api\/health$/.test(healthStep.request.url) &&
    healthStep.request.headers &&
    typeof healthStep.request.headers === 'object' &&
    healthStep.request.body === null,
  `节点流单步请求明细错误：${JSON.stringify(healthStep.request)}`,
)
expect(
  healthStep.response &&
    healthStep.response.status === 200 &&
    /application\/json/i.test(healthStep.response.headers['content-type'] ?? '') &&
    healthStep.response.bodyPreview.includes('"ok":true'),
  `节点流单步响应明细错误：${JSON.stringify(healthStep.response)}`,
)
expect(
  scenarioRun.body.run.steps[1].kind === 'wait' &&
    scenarioRun.body.run.steps[1].request == null &&
    scenarioRun.body.run.steps[1].response == null,
  `等待步骤不应记录 HTTP 请求/响应明细：${JSON.stringify(scenarioRun.body.run.steps[1])}`,
)

const scenarioGenerate = await api('/tp/api/scenarios/SCN-001/generate-cases', {
  method: 'POST',
  body: JSON.stringify({ count: 2, focus: '覆盖主流程与失败中断' }),
})
expect(
  scenarioGenerate.status === 201 &&
    scenarioGenerate.body.created.length === 2 &&
    scenarioGenerate.body.created.every(
      (item) =>
        item.scenarioId === 'SCN-001' &&
        item.interfaceId === null &&
        item.status === 'draft' &&
        item.testPointId === null &&
        JSON.stringify(item.caseSpecCoveredFields) === JSON.stringify(['title', 'expected', 'cleanup']),
    ),
  `按场景生成用例失败：${JSON.stringify(scenarioGenerate.body)}`,
)

const interfaceRun = await api('/tp/api/interfaces/API-001/generate-and-run', {
  method: 'POST',
  body: JSON.stringify({ count: 1, environmentId: 'ENV-001' }),
})
expect(
  interfaceRun.status === 201 &&
    interfaceRun.body.created.length === 1 &&
    interfaceRun.body.scenario?.status === 'draft' &&
    interfaceRun.body.scenario?.steps?.[0]?.interfaceId === 'API-001' &&
    interfaceRun.body.run?.status === 'passed' &&
    interfaceRun.body.run?.kind === 'scenario',
  `接口生成并运行失败：${JSON.stringify(interfaceRun.body)}`,
)

const scenarioGenerateRun = await api('/tp/api/scenarios/SCN-001/generate-and-run', {
  method: 'POST',
  body: JSON.stringify({ count: 1, environmentId: 'ENV-001', focus: '主流程冒烟' }),
})
expect(
  scenarioGenerateRun.status === 201 && scenarioGenerateRun.body.run?.status === 'passed' && scenarioGenerateRun.body.created.length === 1,
  `场景生成并运行失败：${JSON.stringify(scenarioGenerateRun.body)}`,
)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const pollRun = async (runId) => {
  for (let i = 0; i < 50; i += 1) {
    const got = await api(`/tp/api/runs/${runId}`)
    if (got.body.item && !['queued', 'running'].includes(got.body.item.status)) return got.body.item
    await sleep(100)
  }
  throw new Error(`运行 ${runId} 轮询超时`)
}
const asyncScenario = await api('/tp/api/scenarios/SCN-001/execute?async=1', {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
expect(
  asyncScenario.status === 202 && asyncScenario.body.run.status === 'queued',
  `异步节点流应 202 queued：${JSON.stringify(asyncScenario.body)}`,
)
const asyncScenarioDone = await pollRun(asyncScenario.body.run.id)
expect(asyncScenarioDone.status === 'passed' && asyncScenarioDone.steps.length === 5, `异步节点流未通过：${JSON.stringify(asyncScenarioDone)}`)

const slowScenario = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '可取消节点流',
    steps: [
      { kind: 'wait', waitMs: 1500, name: '等待 1.5s' },
      { kind: 'request', interfaceId: 'API-005', name: '健康检查' },
    ],
  }),
})
expect(slowScenario.status === 200 && /^SCN-\d{3,}$/.test(slowScenario.body.item.id), `可取消节点流创建失败：${JSON.stringify(slowScenario.body)}`)
const slowScenarioId = slowScenario.body.item.id
await api(`/tp/api/scenarios/${slowScenarioId}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const cancelTarget = await api(`/tp/api/scenarios/${slowScenarioId}/execute?async=1`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
expect(cancelTarget.status === 202, `可取消节点流异步启动失败：${JSON.stringify(cancelTarget.body)}`)
const canceled = await api(`/tp/api/runs/${cancelTarget.body.run.id}/cancel`, { method: 'POST' })
expect(
  canceled.status === 200 && canceled.body.item.status === 'canceled',
  `取消运行失败：${JSON.stringify(canceled.body)}`,
)
const canceledAgain = await api(`/tp/api/runs/${cancelTarget.body.run.id}/cancel`, { method: 'POST' })
expect(canceledAgain.status === 200 && canceledAgain.body.alreadyCanceled === true && canceledAgain.body.item.status === 'canceled', `重复取消应幂等返回 200，实际 ${canceledAgain.status}`)
const canceledList = await api('/tp/api/runs?status=canceled&limit=10')
expect(
  canceledList.body.items.some((item) => item.id === cancelTarget.body.run.id),
  `按状态筛选未返回取消运行：${JSON.stringify(canceledList.body.items.map((item) => item.id))}`,
)
const scenarioList = await api('/tp/api/scenarios?limit=10')
expect(
  scenarioList.body.items.length >= 3 &&
    scenarioList.body.items.some((item) => item.id === 'SCN-001') &&
    scenarioList.body.items.some((item) => item.id === slowScenarioId),
  `节点流列表错误：${JSON.stringify(scenarioList.body)}`,
)
const badScenario = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '坏节点流', steps: [{ kind: 'request' }] }),
})
expect(badScenario.status === 422, `缺少 interfaceId 应 422，实际 ${badScenario.status}`)

const fm = await api('/tp/api/function-modules', {
  method: 'POST',
  body: JSON.stringify({ name: '账号认证', description: '注册/登录/找回密码' }),
})
expect(fm.status === 201 && fm.body.item.id === 'MOD-001', `功能模块创建失败：${JSON.stringify(fm.body)}`)
const fmConfirm = await api('/tp/api/function-modules/MOD-001', {
  method: 'PATCH',
  body: JSON.stringify({ status: 'confirmed' }),
})
expect(fmConfirm.status === 200 && fmConfirm.body.item.status === 'confirmed', '功能模块确认失败')
const br = await api('/tp/api/business-rules', {
  method: 'POST',
  body: JSON.stringify({ moduleId: 'MOD-001', title: '密码错误 5 次锁定 15 分钟', content: '错误次数按账号累计' }),
})
expect(br.status === 201 && br.body.item.id === 'BR-001' && br.body.item.moduleId === 'MOD-001', `业务规则创建失败：${JSON.stringify(br.body)}`)
const brList = await api('/tp/api/business-rules?moduleId=MOD-001')
expect(brList.body.items.length === 1, `业务规则过滤错误：${JSON.stringify(brList.body)}`)
const funcCase = await api('/tp/api/cases', {
  method: 'POST',
  body: JSON.stringify({ title: '错误密码 5 次后锁定', moduleId: 'MOD-001', priority: 'P0', steps: ['输入错误密码', '断言锁定提示'] }),
})
expect(funcCase.status === 201 && funcCase.body.item.moduleId === 'MOD-001' && funcCase.body.item.review === 'pending', '功能用例创建失败')
const funcCasePass = await api(`/tp/api/cases/${funcCase.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ review: 'passed' }),
})
expect(funcCasePass.body.item.review === 'passed', '用例评审状态更新失败')
const funcCaseLink = await api(`/tp/api/cases/${funcCase.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({
    testPointId: tp.body.item.id,
    title: '错误密码 5 次后锁定（已补充测试点）',
    steps: ['输入错误密码', '断言锁定提示', '检查账号解锁时间'],
  }),
})
expect(funcCaseLink.status === 200 && funcCaseLink.body.item.testPointId === tp.body.item.id, `用例关联测试点失败：${JSON.stringify(funcCaseLink.body)}`)
expect(funcCaseLink.body.item.steps.length === 3 && funcCaseLink.body.item.title.includes('已补充测试点'), '用例编辑内容未落库')
const funcCaseUnlink = await api(`/tp/api/cases/${funcCase.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ testPointId: null }),
})
expect(funcCaseUnlink.body.item.testPointId === null, `用例解除关联测试点失败：${JSON.stringify(funcCaseUnlink.body)}`)
const funcCaseLinkAgain = await api(`/tp/api/cases/${funcCase.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ testPointId: tp.body.item.id }),
})
expect(funcCaseLinkAgain.body.item.testPointId === tp.body.item.id, '用例重新关联测试点失败')
const tempCase = await api('/tp/api/cases', {
  method: 'POST',
  body: JSON.stringify({ title: '待删除的功能用例', priority: 'P3' }),
})
const tempCaseDel = await api(`/tp/api/cases/${tempCase.body.item.id}`, { method: 'DELETE' })
expect(tempCaseDel.status === 200 && tempCaseDel.body.ok === true, `用例删除失败：${JSON.stringify(tempCaseDel.body)}`)
const tempCaseDelAgain = await api(`/tp/api/cases/${tempCase.body.item.id}`, { method: 'DELETE' })
expect(tempCaseDelAgain.status === 404, `重复删除用例应返回 404，实际 ${tempCaseDelAgain.status}`)
const caseListAfterDelete = await api('/tp/api/cases')
expect(caseListAfterDelete.body.items.every((item) => item.id !== tempCase.body.item.id), '已删除用例仍在列表中')
const fmList = await api('/tp/api/function-modules')
const fmItem = fmList.body.items.find((item) => item.id === 'MOD-001')
expect(fmItem && fmItem.ruleCount === 1 && fmItem.caseCount === 1, `功能模块计数错误：${JSON.stringify(fmItem)}`)

// PRD v3.3：7 大业务模块默认全部可见。
const settingsDefault = await api('/tp/api/settings')
const defaultModules = settingsDefault.body.settings.modules
expect(
  ['functional', 'api', 'web', 'app', 'perf', 'db', 'defect'].every((key) => defaultModules[key] === true),
  `默认设置错误：${JSON.stringify(settingsDefault.body.settings)}`,
)
const settingsDisableDefect = await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { defect: false } }) })
expect(settingsDisableDefect.body.settings.modules.defect === false, `缺陷管理应可在设置中关闭：${JSON.stringify(settingsDisableDefect.body)}`)
const settingsEnableDefect = await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { defect: true } }) })
expect(settingsEnableDefect.body.settings.modules.defect === true, `缺陷管理应可在设置中手动开启：${JSON.stringify(settingsEnableDefect.body)}`)
const settingsPatch = await api('/tp/api/settings', {
  method: 'PATCH',
  body: JSON.stringify({ modules: { web: true, functional: false }, submenus: { 'testsuite:overview': false } }),
})
expect(
  settingsPatch.status === 200 &&
    settingsPatch.body.settings.modules.functional === true &&
    settingsPatch.body.settings.modules.web === true &&
    settingsPatch.body.settings.submenus['testsuite:overview'] === false,
  `设置更新错误：${JSON.stringify(settingsPatch.body)}`,
)
const settingsUnknownSubmenu = await api('/tp/api/settings', {
  method: 'PATCH',
  body: JSON.stringify({ submenus: { 'testsuite:quickstart': false } }),
})
expect(
  settingsUnknownSubmenu.status === 422 && String(settingsUnknownSubmenu.body.error).includes('未知的子菜单键'),
  `未知子菜单键应返回 422：${JSON.stringify(settingsUnknownSubmenu.body)}`,
)

// 测试工作区登记清单：初始未初始化，PUT 去重落库，空清单被拒，且不随工作区头隔离。
const registryEmpty = await api('/tp/api/workspace-registry')
expect(registryEmpty.body.initialized === false && registryEmpty.body.workspaceIds.length === 0, `登记清单初始状态错误：${JSON.stringify(registryEmpty.body)}`)
const registryPut = await api('/tp/api/workspace-registry', { method: 'PUT', body: JSON.stringify({ workspaceIds: ['ws-a', 'ws-b', 'ws-a'] }) })
expect(registryPut.status === 200 && registryPut.body.workspaceIds.join(',') === 'ws-a,ws-b', `登记清单保存错误：${JSON.stringify(registryPut.body)}`)
const registryOther = await api('/tp/api/workspace-registry', { headers: { 'x-tp-workspace': 'ws-other' } })
expect(registryOther.body.initialized === true && registryOther.body.workspaceIds.join(',') === 'ws-a,ws-b', `登记清单应全局共享：${JSON.stringify(registryOther.body)}`)
const registryReject = await api('/tp/api/workspace-registry', { method: 'PUT', body: JSON.stringify({ workspaceIds: [] }) })
expect(registryReject.status === 422, `空清单应被拒绝：${registryReject.status}`)

const failRun = await api('/tp/api/execute', {
  method: 'POST',
  body: JSON.stringify({
    interfaceId: 'API-005',
    environmentId: 'ENV-001',
    assertions: [{ type: 'status', expected: 201 }],
  }),
})
expect(failRun.status === 200 && failRun.body.run.status === 'failed', `失败运行构造失败：${JSON.stringify(failRun.body.run)}`)
const llmBeforeAnalyze = llmCalls.length
const analysis = await api(`/tp/api/runs/${failRun.body.run.id}/analyze`, { method: 'POST' })
expect(
  analysis.status === 200 &&
    analysis.body.analysis.model === 'fake/fake-model' &&
    analysis.body.analysis.evidence.length === 2 &&
    llmCalls.length === llmBeforeAnalyze + 1 &&
    llmCalls[llmCalls.length - 1].provider === 'fake',
  `AI 失败归因错误：${JSON.stringify(analysis.body)}`,
)
const analyzePassed = await api(`/tp/api/runs/${scenarioRun.body.run.id}/analyze`, { method: 'POST' })
expect(analyzePassed.status === 422, `通过的运行不应归因，实际 ${analyzePassed.status}`)
const sourceLlmBefore = llmCalls.length
const sourceAnalyze = await api('/tp/api/source/analyze', { method: 'POST', body: JSON.stringify({ hint: '冒烟：验证模型输出重试' }) })
expect(
  sourceAnalyze.status === 200 &&
    sourceAnalyze.body.ok === true &&
    String(sourceAnalyze.body.summary).includes('冒烟') &&
    llmCalls.length === sourceLlmBefore + 2,
  `变更分析重试异常：status=${sourceAnalyze.status} calls=${llmCalls.length - sourceLlmBefore} body=${JSON.stringify(sourceAnalyze.body).slice(0, 300)}`,
)

const defect = await api('/tp/api/defects', {
  method: 'POST',
  body: JSON.stringify({ runId: failRun.body.run.id, severity: 'critical', description: '冒烟：状态码断言不一致' }),
})
expect(
  defect.status === 201 &&
    defect.body.item.id === 'BUG-001' &&
    defect.body.item.runId === failRun.body.run.id &&
    defect.body.item.expected === '201' &&
    defect.body.item.steps.length >= 2 &&
    defect.body.run.defectId === 'BUG-001',
  `缺陷创建错误：${JSON.stringify(defect.body)}`,
)
const defectDup = await api('/tp/api/defects', {
  method: 'POST',
  body: JSON.stringify({ runId: failRun.body.run.id }),
})
expect(defectDup.status === 409, `重复建缺陷应 409，实际 ${defectDup.status}`)
const defectList = await api('/tp/api/defects')
expect(
  defectList.body.items.length === 1 &&
    defectList.body.counts.open === 1 &&
    defectList.body.items[0].status === 'open',
  `缺陷列表错误：${JSON.stringify(defectList.body)}`,
)
const defectInProgress = await api('/tp/api/defects/BUG-001', {
  method: 'PATCH',
  body: JSON.stringify({ status: 'in_progress' }),
})
expect(defectInProgress.body.item.status === 'in_progress', '缺陷进入处理中失败')
const defectSkip = await api('/tp/api/defects/BUG-001', {
  method: 'PATCH',
  body: JSON.stringify({ status: 'closed' }),
})
expect(defectSkip.status === 422, `in_progress → closed 应 422，实际 ${defectSkip.status}`)
const defectResolved = await api('/tp/api/defects/BUG-001', {
  method: 'PATCH',
  body: JSON.stringify({ status: 'resolved' }),
})
const defectClosed = await api('/tp/api/defects/BUG-001', {
  method: 'PATCH',
  body: JSON.stringify({ status: 'closed' }),
})
expect(defectResolved.body.item.status === 'resolved' && defectClosed.body.item.status === 'closed', '缺陷关闭失败')
const defectEdited = await api('/tp/api/defects/BUG-001', {
  method: 'PATCH',
  body: JSON.stringify({
    title: '冒烟：缺陷编辑验证',
    severity: 'blocker',
    description: '编辑后的描述',
    expected: '编辑后的预期',
    actual: '编辑后的实际',
    steps: ['打开页面', '点击按钮'],
    assignee: 'poco',
  }),
})
expect(
  defectEdited.status === 200 &&
    defectEdited.body.item.title === '冒烟：缺陷编辑验证' &&
    defectEdited.body.item.severity === 'blocker' &&
    defectEdited.body.item.description === '编辑后的描述' &&
    defectEdited.body.item.expected === '编辑后的预期' &&
    defectEdited.body.item.actual === '编辑后的实际' &&
    defectEdited.body.item.steps.length === 2 &&
    defectEdited.body.item.assignee === 'poco' &&
    defectEdited.body.item.status === 'closed',
  `缺陷编辑保存错误：${JSON.stringify(defectEdited.body)}`,
)
const defectEditEmpty = await api('/tp/api/defects/BUG-001', { method: 'PATCH', body: JSON.stringify({ title: '  ' }) })
expect(defectEditEmpty.status === 422, `缺陷标题为空应 422，实际 ${defectEditEmpty.status}`)

/* ---------- v1.1：运行报告导出（Markdown / JSON / HTML） ---------- */
const reportMd = await api(`/tp/api/runs/${failRun.body.run.id}/report?format=md`)
expect(
  reportMd.status === 200 &&
    reportMd.body.format === 'md' &&
    reportMd.body.filename === `${failRun.body.run.id}.md` &&
    String(reportMd.body.contentType).startsWith('text/markdown'),
  `报告导出（md）错误：${JSON.stringify({ status: reportMd.status, body: reportMd.body && reportMd.body.filename })}`,
)
const reportMdText = String(reportMd.body.content)
for (const expected of ['# 运行报告', failRun.body.run.id, '## 断言（0/1 通过）', '## AI 失败归因', '## 关联缺陷', 'BUG-001', '## 提取变量']) {
  expect(reportMdText.includes(expected), `Markdown 报告缺少 ${JSON.stringify(expected)}`)
}
const reportJson = await api(`/tp/api/runs/${failRun.body.run.id}/report?format=json`)
const reportJsonText = String(reportJson.body.content)
let reportParsed = null
try {
  reportParsed = JSON.parse(reportJsonText)
} catch {
  reportParsed = null
}
expect(
  reportJson.status === 200 &&
    reportJson.body.filename === `${failRun.body.run.id}.json` &&
    String(reportJson.body.contentType).startsWith('application/json') &&
    reportParsed !== null &&
    reportParsed.run.id === failRun.body.run.id &&
    reportParsed.defect.id === 'BUG-001',
  'JSON 报告导出错误',
)
const reportHtml = await api(`/tp/api/runs/${failRun.body.run.id}/report?format=html`)
const reportHtmlText = String(reportHtml.body.content)
expect(
  reportHtml.status === 200 &&
    reportHtml.body.filename === `${failRun.body.run.id}.html` &&
    reportHtmlText.includes('<!doctype html>') === reportHtmlText.toLowerCase().includes('<!doctype html>') &&
    reportHtmlText.includes('运行报告') &&
    reportHtmlText.includes('BUG-001') &&
    !reportHtmlText.includes('undefined'),
  'HTML 报告导出错误',
)
const reportDefault = await api(`/tp/api/runs/${failRun.body.run.id}/report?format=docx`)
expect(reportDefault.status === 200 && reportDefault.body.format === 'md', '非法 format 应回退为 Markdown')
const reportMissing = await api('/tp/api/runs/RUN-999/report')
expect(reportMissing.status === 404, `不存在的运行导出应 404，实际 ${reportMissing.status}`)

/* ---------- v1.1：运行汇总报告（近 N 天，Markdown/JSON/HTML） ---------- */
const summaryMd = await api('/tp/api/reports/summary?days=7&format=md')
expect(
  summaryMd.status === 200 && summaryMd.body.format === 'md' && String(summaryMd.body.filename).startsWith('runs-summary-'),
  `汇总报告（md）错误：${JSON.stringify({ status: summaryMd.status })}`,
)
const summaryText = String(summaryMd.body.content)
for (const expected of ['# 运行汇总报告（近 7 天）', '## 状态分布', '## 类型分布', '## 每日趋势', '## 失败与取消明细（前 10 条）', '## 通过率'.replace('## ', '')]) {
  expect(summaryText.includes(expected), `汇总报告缺少 ${JSON.stringify(expected)}`)
}
const summaryJson = await api('/tp/api/reports/summary?days=30&format=json')
let summaryParsed = null
try {
  summaryParsed = JSON.parse(String(summaryJson.body.content))
} catch {
  summaryParsed = null
}
expect(
  summaryJson.status === 200 &&
    summaryParsed !== null &&
    summaryParsed.days === 30 &&
    summaryParsed.stats.total >= 1 &&
    typeof summaryParsed.stats.byStatus.passed === 'number' &&
    Array.isArray(summaryParsed.daily) &&
    summaryParsed.daily.length === 30,
  '汇总报告（JSON）错误',
)
const summaryHtml = await api('/tp/api/reports/summary?format=html')
expect(
  summaryHtml.status === 200 &&
    String(summaryHtml.body.content).includes('运行汇总报告') &&
    String(summaryHtml.body.content).includes('每日趋势') &&
    !String(summaryHtml.body.content).includes('undefined'),
  '汇总报告（HTML）错误',
)
const summaryFallback = await api('/tp/api/reports/summary?format=docx')
expect(summaryFallback.status === 200 && summaryFallback.body.format === 'md', '汇总报告非法 format 应回退 md')

const toolGenerateScenario = await cliJson(['cases', 'generate', '--scenario', 'SCN-001', '--data', JSON.stringify({ count: 1 })])
expect(
  toolGenerateScenario.created.length === 1 && toolGenerateScenario.created[0].scenarioId === 'SCN-001',
  `CLI cases generate --scenario 失败：${JSON.stringify(toolGenerateScenario)}`,
)

const toolGenerateRun = await cliJson([
  'cases',
  'generate',
  '--interface',
  'API-001',
  '--data',
  JSON.stringify({ count: 1, environmentId: 'ENV-001' }),
])
expect(
  toolGenerateRun.created.length === 1 && toolGenerateRun.run?.status === 'passed',
  `CLI 生成并运行失败：${JSON.stringify(toolGenerateRun)}`,
)

const toolGenerate = await cliJson([
  'cases',
  'generate',
  '--interface',
  'API-006',
  '--data',
  JSON.stringify({ count: 1, focus: '冒烟：CLI生成' }),
])
expect(
  toolGenerate.created.length === 1 && toolGenerate.created[0].interfaceId === 'API-006' && toolGenerate.created[0].status === 'draft',
  `CLI cases generate --interface 失败：${JSON.stringify(toolGenerate)}`,
)

const toolDefect = await cliJson(['draft', 'defects', '--stdin'], {
  stdin: JSON.stringify({ title: '人工登记缺陷', severity: 'minor' }),
})
expect(toolDefect.item.id === 'BUG-002' && toolDefect.item.runId === null, `CLI draft defects 错误：${JSON.stringify(toolDefect)}`)
const toolDefectList = await cliJson(['query', 'defects', '--limit', '10'])
expect(toolDefectList.items.length === 2, `CLI query defects 应返回 2 个：${JSON.stringify(toolDefectList)}`)
const toolDefectMoved = await cliJson(['defect', 'status', 'BUG-002', '--to', 'resolved'])
expect(toolDefectMoved.item.status === 'resolved', 'CLI defect status 错误')

/* ---------- M3：Web 自动化（fake runner 子进程） ---------- */
const ws = await api('/tp/api/webscripts', {
  method: 'POST',
  body: JSON.stringify({
    name: '靶场冒烟',
    description: '打开靶场首页并检查标题',
    source:
      "export default async function ({ page, baseUrl, step, assert }) {\n  await step('打开首页', async () => { await page.goto(baseUrl + '/health') })\n  await step('检查标题', async () => { assert((await page.content()).includes('MuSen')) })\n}\n",
  }),
})
expect(ws.status === 201 && ws.body.item.id === 'WEB-001', `Web 脚本创建失败：${JSON.stringify(ws.body)}`)
const wsList = await api('/tp/api/webscripts')
expect(wsList.body.items.length === 1, 'Web 脚本列表应 1 条')
const wsPatched = await api('/tp/api/webscripts/WEB-001', { method: 'PATCH', body: JSON.stringify({ headless: true }) })
expect(wsPatched.status === 200 && wsPatched.body.item.headless === true, 'Web 脚本 PATCH 失败')
const webNonLoopback = await api('/tp/api/webscripts/WEB-001/execute', {
  method: 'POST',
  body: JSON.stringify({ baseUrl: 'http://example.com' }),
})
expect(webNonLoopback.status === 422, `Web 非回环执行应 422，实际 ${webNonLoopback.status}`)
const webRun = await api('/tp/api/webscripts/WEB-001/execute', {
  method: 'POST',
  body: JSON.stringify({ baseUrl: 'http://127.0.0.1:4173' }),
})
expect(
  webRun.status === 200 &&
    webRun.body.run.kind === 'web' &&
    webRun.body.run.status === 'passed' &&
    webRun.body.run.steps.length === 2 &&
    webRun.body.run.artifacts.length === 2 &&
    webRun.body.result.browser === 'fake-chrome/1.0',
  `Web 执行失败：${JSON.stringify(webRun.body)}`,
)
expect(webSpawns.length === 1 && webSpawns[0].argv.length === 4, `runner 未按预期 spawn：${JSON.stringify(webSpawns)}`)
const webRunId = webRun.body.run.id
const webAudit = webRun.body.run.webAudit
expect(
  webAudit &&
    webAudit.scriptId === 'WEB-001' &&
    webAudit.scriptName === '靶场冒烟' &&
    webAudit.scriptCreator === 'human' &&
    webAudit.permissionMode === 'vm-isolated' &&
    webAudit.networkAccessed === true,
  `同步 Web 运行应落盘完整沙箱审计：${JSON.stringify(webAudit)}`,
)
const webAuditLogs = await api('/tp/api/audit-logs?q=web.execute')
const webStartAudit = webAuditLogs.body.items.find((item) => item.action === 'web.execute.start' && item.target === 'WEB-001')
const webFinishAudit = webAuditLogs.body.items.find((item) => item.action === 'web.execute' && item.target === 'WEB-001')
expect(
  webStartAudit &&
    webStartAudit.detail.includes('脚本来源=WEB-001 靶场冒烟（人工创建）') &&
    webStartAudit.detail.includes('权限模式=vm-isolated') &&
    webStartAudit.detail.includes(`运行=${webRunId}`) &&
    webStartAudit.detail.includes('网络访问=待执行') &&
    webFinishAudit &&
    webFinishAudit.detail.includes(`运行=${webRunId}`) &&
    webFinishAudit.detail.includes('网络访问=是') &&
    webFinishAudit.detail.includes('状态=passed'),
  `Web 执行前后审计缺失：${JSON.stringify({ start: webStartAudit, finish: webFinishAudit })}`,
)
const wsAfter = await api('/tp/api/webscripts/WEB-001')
expect(wsAfter.body.item.lastRunId === webRunId, 'lastRunId 未回填')
const artifactPng = await fetch(`${base}/tp/api/artifacts/${webRunId}/screenshots/final.png?token=${encodeURIComponent(token)}`)
expect(
  artifactPng.status === 200 && artifactPng.headers.get('content-type') === 'image/png',
  `证据图片读取失败：${artifactPng.status}`,
)
const artifactTraversal = await fetch(
  `${base}/tp/api/artifacts/${webRunId}/..%2F..%2F..%2Fetc%2Fpasswd?token=${encodeURIComponent(token)}`,
)
expect(artifactTraversal.status >= 400, `路径穿越应被拒绝，实际 ${artifactTraversal.status}`)

// Web 失败运行可派生 Web 语义的缺陷（步骤名 / 失败原因，而不是 HTTP 状态码）。
const wsFail = await api('/tp/api/webscripts', {
  method: 'POST',
  body: JSON.stringify({
    name: '失败脚本',
    description: '用于验证失败运行派生缺陷',
    source:
      "export default async function ({ step, assert }) {\n  await step('打开首页', async () => {})\n  await step('检查标题', async () => { assert(false, '标题应含 FAIL_STEP') })\n}\n",
  }),
})
expect(wsFail.status === 201 && wsFail.body.item.id === 'WEB-002', `失败脚本创建失败：${JSON.stringify(wsFail.body)}`)
const webFailRun = await api('/tp/api/webscripts/WEB-002/execute', {
  method: 'POST',
  body: JSON.stringify({ baseUrl: 'http://127.0.0.1:4173' }),
})
expect(webFailRun.status === 200 && webFailRun.body.run.status === 'failed', `失败 Web 执行未失败：${JSON.stringify(webFailRun.body)}`)
expect(webFailRun.body.run.webAudit?.networkAccessed === false, `未联网的失败运行应记录 networkAccessed=false：${JSON.stringify(webFailRun.body.run.webAudit)}`)
const webDefect = await api('/tp/api/defects', {
  method: 'POST',
  body: JSON.stringify({ runId: webFailRun.body.run.id }),
})
expect(webDefect.status === 201, `Web 运行派生缺陷失败：${JSON.stringify(webDefect.body)}`)
const webDefectItem = webDefect.body.item
expect(
  webDefectItem.title.includes('Web 用例') && webDefectItem.title.includes('检查标题'),
  `Web 缺陷标题应包含脚本与失败步骤：${webDefectItem.title}`,
)
expect(webDefectItem.expected === '步骤「检查标题」执行通过', `Web 缺陷预期错误：${webDefectItem.expected}`)
expect(webDefectItem.actual.includes('标题应含 FAIL_STEP'), `Web 缺陷实际错误：${webDefectItem.actual}`)
expect(
  webDefectItem.steps.some((step) => step.includes('步骤2「检查标题」')),
  `Web 缺陷复现步骤应包含失败步骤：${JSON.stringify(webDefectItem.steps)}`,
)

const webAsync = await api('/tp/api/webscripts/WEB-001/execute?async=1', {
  method: 'POST',
  body: JSON.stringify({ baseUrl: 'http://127.0.0.1:4173' }),
})
expect(webAsync.status === 202 && webAsync.body.run.status === 'queued', `异步 Web 执行应 202 queued：${JSON.stringify(webAsync.body)}`)
const webAsyncDone = await pollRun(webAsync.body.run.id)
expect(
  webAsyncDone.status === 'passed' &&
    webAsyncDone.artifacts.length === 2 &&
    webAsyncDone.webAudit?.networkAccessed === true &&
    webAsyncDone.webAudit?.permissionMode === 'vm-isolated',
  `异步 Web 执行未通过：${JSON.stringify(webAsyncDone)}`,
)

/* ---------- F10：环境密钥、运行记录脱敏、并发上限 ---------- */
const secretEnv = await api('/tp/api/environments', {
  method: 'POST',
  body: JSON.stringify({
    name: '密钥环境',
    baseUrl: 'http://127.0.0.1:4173',
    variables: [
      { key: 'username', value: 'demo', secret: false },
      { key: 'secretToken', value: 'sekret-123', secret: true },
    ],
  }),
})
expect(secretEnv.status === 201 && secretEnv.body.item.id === 'ENV-002', `带密钥环境创建失败：${JSON.stringify(secretEnv.body)}`)
const secretVar = secretEnv.body.item.variables.find((item) => item.key === 'secretToken')
expect(
  secretVar && secretVar.value === '' && JSON.stringify(secretEnv.body.item).includes('sekret-123') === false,
  `密钥明文不应返回：${JSON.stringify(secretEnv.body.item)}`,
)
const maskedList = await api('/tp/api/environments')
const maskedVar = maskedList.body.items
  .find((item) => item.id === 'ENV-002')
  .variables.find((item) => item.key === 'secretToken')
expect(
  maskedVar.value === '' && maskedVar.masked === '已配置' && JSON.stringify(maskedList.body).includes('sekret-123') === false,
  `密钥变量只应回传「已配置」事实、不得含任何凭据字符：${JSON.stringify(maskedVar)}`,
)
expect(credentials.get('TESTPILOT_ENV_002_SECRETTOKEN') === 'sekret-123', '密钥未写入 DSH 凭证')

// 局部 PATCH 环境（不传 variables）不得清空已有变量与 DSH 凭证
const partialEnvPatch = await api('/tp/api/environments/ENV-002', {
  method: 'PATCH',
  body: JSON.stringify({ authConfig: { type: 'api_key', headerName: 'X-Api-Key', tokenRef: 'secretToken' } }),
})
expect(
  partialEnvPatch.status === 200 &&
    partialEnvPatch.body.item.variables.length === 2 &&
    credentials.get('TESTPILOT_ENV_002_SECRETTOKEN') === 'sekret-123',
  `局部 PATCH 环境不应清空变量与密钥：${JSON.stringify(partialEnvPatch.body)}`,
)
await api('/tp/api/environments/ENV-002', {
  method: 'PATCH',
  body: JSON.stringify({ authConfig: { type: 'none' } }),
})
const secretWebRun = await api('/tp/api/webscripts/WEB-001/execute', {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-002' }),
})
const secretWebSnapshot = webSpawns[webSpawns.length - 1]?.smokeSnapshot
expect(
  secretWebRun.status === 200 &&
    secretWebRun.body.run.status === 'passed' &&
    secretWebRun.body.run.webAudit?.networkAccessed === true &&
    secretWebRun.body.run.webAudit?.scriptId === 'WEB-001',
  `带密钥环境 Web 执行失败：${JSON.stringify(secretWebRun.body)}`,
)
expect(
  secretWebSnapshot &&
    secretWebSnapshot.jobMode === 0o600 &&
    secretWebSnapshot.jobDirMode === 0o700 &&
    secretWebSnapshot.varsEncMode === 0o600 &&
    !secretWebSnapshot.jobText.includes('sekret-123') &&
    !secretWebSnapshot.varsEncText.includes('sekret-123') &&
    !webSpawns[webSpawns.length - 1].argv.join(' ').includes('sekret-123'),
  `Web 密钥不得明文落入 job/argv：${JSON.stringify(secretWebSnapshot && { ...secretWebSnapshot, jobText: undefined, varsEncText: undefined })}`,
)
expect(!existsSync(secretWebSnapshot.jobDir), 'Web 运行结束后应清理临时 job 目录')

const duplicateEnv = await api('/tp/api/environments', { method: 'POST', body: JSON.stringify({ name: '密钥环境', baseUrl: 'http://127.0.0.1:4173' }) })
expect(duplicateEnv.status === 422 && String(duplicateEnv.body.error).includes('同名'), `重名环境应 422：${JSON.stringify(duplicateEnv.body)}`)
const duplicateRenameEnv = await api('/tp/api/environments/ENV-002', { method: 'PATCH', body: JSON.stringify({ name: '本地冒烟' }) })
expect(duplicateRenameEnv.status === 422 && String(duplicateRenameEnv.body.error).includes('同名'), `重命名冲突应 422：${JSON.stringify(duplicateRenameEnv.body)}`)

const secretRun = await api('/tp/api/execute', {
  method: 'POST',
  body: JSON.stringify({
    environmentId: 'ENV-002',
    url: 'http://127.0.0.1:4173/health',
    headers: { token: '{{secretToken}}' },
    assertions: [{ type: 'status', expected: 200 }],
  }),
})
expect(
  secretRun.status === 200 &&
    secretRun.body.run.status === 'passed' &&
    secretRun.body.run.request.headers.token === '***' &&
    JSON.stringify(secretRun.body.run).includes('sekret-123') === false,
  `密钥执行/脱敏错误：${JSON.stringify(secretRun.body.run)}`,
)
credentials.delete('TESTPILOT_ENV_002_SECRETTOKEN')
const missingSecret = await api('/tp/api/execute', {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-002', url: 'http://127.0.0.1:4173/health' }),
})
expect(
  missingSecret.status === 422 && String(missingSecret.body.error).includes('密钥未配置'),
  `缺密钥应 422：${JSON.stringify(missingSecret.body)}`,
)
credentials.set('TESTPILOT_ENV_002_SECRETTOKEN', 'sekret-123')

/* ---------- 接口请求体：PATCH 保存、调试执行与节点流请求步骤 ---------- */

const definedBody = '{"username":"demo","password":"demo123"}'
const bodyPatch = await api('/tp/api/interfaces/API-007', { method: 'PATCH', body: JSON.stringify({ body: definedBody }) })
expect(bodyPatch.status === 200 && bodyPatch.body.item.body === definedBody, `接口请求体保存失败：${JSON.stringify(bodyPatch.body)}`)
const bodyRead = await api('/tp/api/interfaces/API-007')
expect(bodyRead.body.item.body === definedBody, '接口请求体未持久化')

const redactedBody = '{"username":"demo","password":"***"}'
const bodyRun = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ interfaceId: 'API-007', environmentId: 'ENV-002' }) })
expect(
  bodyRun.body.run.status === 'passed' &&
    bodyRun.body.run.request.body === redactedBody &&
    !JSON.stringify(bodyRun.body.run).includes('demo123') &&
    !JSON.stringify(bodyRun.body.result).includes('demo123') &&
    bodyRun.body.run.response.status === 200 &&
    bodyRun.body.run.response.bodyPreview.includes('"username":"demo"') &&
    bodyRun.body.run.response.bodyPreview.includes('"token":"***"'),
  `调试执行未携带接口请求体或未脱敏：${JSON.stringify(bodyRun.body.run)}`,
)

const bodyScenario = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '登录请求体节点流', steps: [{ kind: 'request', interfaceId: 'API-007', name: '登录' }] }),
})
await api(`/tp/api/scenarios/${bodyScenario.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const bodyScenarioRun = await api(`/tp/api/scenarios/${bodyScenario.body.item.id}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-002' }),
})
expect(
  bodyScenarioRun.status === 200 &&
    bodyScenarioRun.body.run.status === 'passed' &&
    Boolean(bodyScenarioRun.body.run.artifactsDir) &&
    bodyScenarioRun.body.run.steps[0].request.body === redactedBody &&
    !JSON.stringify(bodyScenarioRun.body.run).includes('demo123') &&
    bodyScenarioRun.body.run.steps[0].response.status === 200 &&
    bodyScenarioRun.body.run.steps[0].response.bodyPreview.includes('"username":"demo"') &&
    bodyScenarioRun.body.run.steps[0].response.bodyPreview.includes('"token":"***"'),
  `节点流请求步骤未携带接口请求体或未脱敏/未落盘：${JSON.stringify(bodyScenarioRun.body.run)}`,
)

const stepBodyOverride = '{"username":"demo","password":"demo123","note":"override"}'
const overrideScenario = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '登录请求体步骤覆盖',
    steps: [{ kind: 'request', interfaceId: 'API-007', name: '登录', body: stepBodyOverride }],
  }),
})
expect(
  overrideScenario.body.item.steps[0].body === stepBodyOverride,
  `节点流步骤请求体未保存：${JSON.stringify(overrideScenario.body.item)}`,
)
await api(`/tp/api/scenarios/${overrideScenario.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const overrideScenarioRun = await api(`/tp/api/scenarios/${overrideScenario.body.item.id}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-002' }),
})
expect(
  overrideScenarioRun.status === 200 &&
    overrideScenarioRun.body.run.status === 'passed' &&
    overrideScenarioRun.body.run.steps[0].request.body.includes('"note":"override"') &&
    overrideScenarioRun.body.run.steps[0].request.body.includes('"password":"***"') &&
    !overrideScenarioRun.body.run.steps[0].request.body.includes('demo123'),
  `节点流步骤请求体未覆盖接口定义：${JSON.stringify(overrideScenarioRun.body.run)}`,
)

const congestionScenario = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '并发占位', steps: [{ nodeId: 'N1', name: '等待', waitMs: 1500, kind: 'wait' }] }),
})
expect(congestionScenario.status === 200, `并发场景创建失败：${JSON.stringify(congestionScenario.body)}`)
await api(`/tp/api/scenarios/${congestionScenario.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const congestionRuns = []
for (let index = 0; index < 4; index += 1) {
  congestionRuns.push(
    await api(`/tp/api/scenarios/${congestionScenario.body.item.id}/execute?async=1`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: 'ENV-001' }),
    }),
  )
}
expect(
  congestionRuns.filter((item) => item.status === 202).length === 3 &&
    congestionRuns[3].status === 429 &&
    String(congestionRuns[3].body.error).includes('并发执行已达上限'),
  `并发上限错误：${JSON.stringify(congestionRuns.map((item) => item.status))}`,
)
for (const item of congestionRuns.slice(0, 3)) {
  await api(`/tp/api/runs/${item.body.run.id}/cancel`, { method: 'POST' })
}
for (const item of congestionRuns.slice(0, 3)) await pollRun(item.body.run.id)

// v1.2：测试夹具 / 待澄清事项 / 测试套件 / 执行计划
const fixture = await api('/tp/api/fixtures', {
  method: 'POST',
  body: JSON.stringify({ name: '登录前置', description: '复用于需要登录的节点流', before: '调用 /api/auth/login 获取 token', after: '退出登录' }),
})
expect(fixture.status === 201, `创建测试夹具失败：${JSON.stringify(fixture.body)}`)
const fixturePatched = await api(`/tp/api/fixtures/${fixture.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ description: '更新后的说明' }),
})
expect(fixturePatched.body.item.description === '更新后的说明', '测试夹具更新失败')
const fixtureList = await api('/tp/api/fixtures')
expect(fixtureList.body.total === 1 && fixtureList.body.items[0].id === fixture.body.item.id, '测试夹具列表错误')

// v1.2.5：测试夹具接入节点流执行
const fixtureWithSteps = await api(`/tp/api/fixtures/${fixture.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({
    steps: [
      { kind: 'request', interfaceId: 'API-001', name: '检查服务健康' },
      { kind: 'wait', waitMs: 1 },
    ],
  }),
})
expect(fixtureWithSteps.body.item.steps.length === 2, `夹具步骤保存失败：${JSON.stringify(fixtureWithSteps.body)}`)
expect(
  fixtureWithSteps.body.item.steps[0].nodeId === 'N1' && fixtureWithSteps.body.item.steps[1].nodeId === 'N2',
  '夹具步骤编号错误',
)
const fixtureScenario = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '夹具 + 节点流冒烟',
    fixtureId: fixture.body.item.id,
    steps: [{ kind: 'request', interfaceId: 'API-001', name: '再次检查健康' }],
  }),
})
expect(fixtureScenario.status === 200 && fixtureScenario.body.item.fixtureId === fixture.body.item.id, `绑定夹具失败：${JSON.stringify(fixtureScenario.body)}`)
await api(`/tp/api/scenarios/${fixtureScenario.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const fixtureRun = await api(`/tp/api/scenarios/${fixtureScenario.body.item.id}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
expect(fixtureRun.body.run.status === 'passed', `夹具节点流执行失败：${JSON.stringify(fixtureRun.body)}`)
expect(
  fixtureRun.body.run.steps.length === 3 &&
    fixtureRun.body.run.steps[0].nodeId === 'P1' &&
    fixtureRun.body.run.steps[0].name.startsWith('夹具·'),
  `夹具步骤未参与执行：${JSON.stringify(fixtureRun.body.run.steps)}`,
)
const fixtureMissing = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '坏夹具', fixtureId: 'FIX-999', steps: [] }),
})
expect(fixtureMissing.status === 422, `不存在的夹具应 422：${JSON.stringify(fixtureMissing.body)}`)

// v1.17：夹具删除（被节点流引用时保护，未引用可删除）
const fixtureUnused = await api('/tp/api/fixtures', { method: 'POST', body: JSON.stringify({ name: '待删除夹具' }) })
const fixtureBlocked = await api(`/tp/api/fixtures/${fixture.body.item.id}`, { method: 'DELETE' })
expect(
  fixtureBlocked.status === 409 && String(fixtureBlocked.body.error).includes('正被节点流引用'),
  `被引用的夹具应 409：${JSON.stringify(fixtureBlocked.body)}`,
)
const fixtureDeleted = await api(`/tp/api/fixtures/${fixtureUnused.body.item.id}`, { method: 'DELETE' })
expect(fixtureDeleted.status === 200, `删除夹具失败：${JSON.stringify(fixtureDeleted.body)}`)
const fixtureDeletedAgain = await api(`/tp/api/fixtures/${fixtureUnused.body.item.id}`, { method: 'DELETE' })
expect(fixtureDeletedAgain.status === 404, `重复删除夹具应 404：${JSON.stringify(fixtureDeletedAgain.body)}`)
const fixtureListAfterDelete = await api('/tp/api/fixtures')
expect(fixtureListAfterDelete.body.total === 1, '删除后夹具数量错误')

const clarification = await api('/tp/api/clarifications', {
  method: 'POST',
  body: JSON.stringify({
    moduleId: 'MOD-001',
    title: '密码错误次数上限？',
    detail: '需求未说明锁定策略',
    background: '需求文档未约定连续输错密码后的锁定策略',
    impact: '影响登录模块风控与异常测试用例',
    options: [
      { label: '5次锁定15分钟', description: '兼顾安全与用户体验', recommended: true },
      { label: '3次锁定30分钟', description: '更严格的风控策略' },
    ],
  }),
})
expect(
  clarification.status === 201 &&
    clarification.body.item.status === 'open' &&
    clarification.body.item.options?.length === 2 &&
    clarification.body.item.options[0].recommended === true,
  `创建结构化待澄清失败：${JSON.stringify(clarification.body)}`,
)
const clarList = await api('/tp/api/clarifications')
expect(clarList.body.counts.open === 1 && clarList.body.items.length === 1, '待澄清列表错误')
const clarResolved = await api(`/tp/api/clarifications/${clarification.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({
    status: 'resolved',
    selectedOption: '5次锁定15分钟',
    answer: '按产品确认：连续输错 5 次后锁定 15 分钟',
  }),
})
expect(
  clarResolved.body.item.status === 'resolved' &&
    clarResolved.body.item.selectedOption === '5次锁定15分钟' &&
    clarResolved.body.item.answer?.includes('锁定 15 分钟') &&
    typeof clarResolved.body.item.resolvedAt === 'string',
  `待澄清关单与结论保存失败：${JSON.stringify(clarResolved.body)}`,
)
// 批量更新与删除待澄清（验证后清理临时条，保持后续计数为 1）
const clarTemp = await api('/tp/api/clarifications', {
  method: 'POST',
  body: JSON.stringify({ moduleId: 'MOD-001', title: '临时待澄清（用于批量与删除校验）' }),
})
expect(clarTemp.status === 201, `创建临时待澄清失败：${JSON.stringify(clarTemp.body)}`)
const clarBulk = await api('/tp/api/clarifications/bulk', {
  method: 'PATCH',
  body: JSON.stringify({ ids: [clarTemp.body.item.id], status: 'resolved', answer: '批量确认结论' }),
})
expect(clarBulk.status === 200 && clarBulk.body.count === 1 && clarBulk.body.items[0].status === 'resolved', `待澄清批量更新失败：${JSON.stringify(clarBulk.body)}`)
const clarDel = await api(`/tp/api/clarifications/${clarTemp.body.item.id}`, { method: 'DELETE' })
expect(clarDel.status === 200 && clarDel.body.id === clarTemp.body.item.id, `待澄清删除失败：${JSON.stringify(clarDel.body)}`)
const clarMissingModule = await api('/tp/api/clarifications', {
  method: 'POST',
  body: JSON.stringify({ moduleId: 'MOD-999', title: '不存在的模块' }),
})
expect(clarMissingModule.status === 404, `待澄清模块校验错误：${JSON.stringify(clarMissingModule.body)}`)

await api(`/tp/api/scenarios/${scenario.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ status: 'confirmed' }),
})
const suite = await api('/tp/api/suites', {
  method: 'POST',
  body: JSON.stringify({ name: '冒烟套件', description: '按顺序执行节点流', scenarioIds: [scenario.body.item.id] }),
})
expect(suite.status === 201 && suite.body.item.scenarioIds.length === 1, `创建测试套件失败：${JSON.stringify(suite.body)}`)
const suiteNoEnv = await api(`/tp/api/suites/${suite.body.item.id}/run`, { method: 'POST', body: JSON.stringify({}) })
expect(suiteNoEnv.status === 400, `套件缺环境应 400：${JSON.stringify(suiteNoEnv.body)}`)
const suiteRun = await api(`/tp/api/suites/${suite.body.item.id}/run`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
expect(
  suiteRun.body.results.length === 1 && suiteRun.body.results[0].status === 'passed',
  `套件执行失败：${JSON.stringify(suiteRun.body)}`,
)

const plan = await api('/tp/api/plans', {
  method: 'POST',
  body: JSON.stringify({ name: '每日冒烟', suiteId: suite.body.item.id, cron: '0 9 * * 1-5', enabled: false }),
})
expect(plan.status === 201 && plan.body.item.suiteId === suite.body.item.id, `创建执行计划失败：${JSON.stringify(plan.body)}`)
const planNoEnv = await api(`/tp/api/plans/${plan.body.item.id}/run`, { method: 'POST', body: JSON.stringify({}) })
expect(planNoEnv.status === 400, '计划缺环境应 400')
const planRun = await api(`/tp/api/plans/${plan.body.item.id}/run`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
expect(
  planRun.body.results.length === 1 && planRun.body.plan.lastRunId === planRun.body.results[0].runId,
  `计划执行失败：${JSON.stringify(planRun.body)}`,
)
const planEnableMissingEnv = await api(`/tp/api/plans/${plan.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ enabled: true }),
})
expect(planEnableMissingEnv.status === 422, `启用缺环境应 422：${JSON.stringify(planEnableMissingEnv.body)}`)
const planBadCron = await api(`/tp/api/plans/${plan.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ cron: 'bad cron' }),
})
expect(planBadCron.status === 422, `非法 cron 应 422：${JSON.stringify(planBadCron.body)}`)
await api(`/tp/api/plans/${plan.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
const planAuthIssue = await api('/tp/api/credentials/issue', {
  method: 'POST',
  body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: plan.body.item.id }),
})
expect(planAuthIssue.status === 201, `签发计划授权凭证失败：${JSON.stringify(planAuthIssue.body)}`)
const planEnable = await api(`/tp/api/plans/${plan.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ enabled: true, environmentId: 'ENV-001', authCredentialId: planAuthIssue.body.credential.id }),
})
expect(
  planEnable.status === 200 && planEnable.body.item.enabled === true && typeof planEnable.body.item.nextRunAt === 'string',
  `启用计划失败：${JSON.stringify(planEnable.body)}`,
)
const planDisable = await api(`/tp/api/plans/${plan.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ enabled: false }),
})
expect(planDisable.body.item.nextRunAt === null, '停用计划后 nextRunAt 应为 null')
const planList = await api('/tp/api/plans')
expect(planList.body.items[0].nextRunAt === null, '停用计划不应有 nextRunAt')
const planDisposable = await api('/tp/api/plans', {
  method: 'POST',
  body: JSON.stringify({ name: '待删除计划', suiteId: suite.body.item.id, environmentId: 'ENV-001', cron: '0 9 * * 1-5', enabled: false }),
})
const planDeleted = await api(`/tp/api/plans/${planDisposable.body.item.id}`, { method: 'DELETE' })
expect(planDeleted.status === 200 && planDeleted.body.ok === true, `删除计划失败：${JSON.stringify(planDeleted.body)}`)
const planDeleteAgain = await api(`/tp/api/plans/${planDisposable.body.item.id}`, { method: 'DELETE' })
expect(planDeleteAgain.status === 404, `重复删除计划应 404：${planDeleteAgain.status}`)
const planAfterDelete = await api('/tp/api/plans')
expect(!planAfterDelete.body.items.some((entry) => entry.id === planDisposable.body.item.id), '删除后计划不应在计划列表中')
const cronFrom = new Date(2026, 11, 3, 10, 0, 0)
const cronNextAt = cronNext('0 9 * * 1-5', cronFrom)
expect(
  cronNextAt.getTime() > cronFrom.getTime() &&
    cronNextAt.getHours() === 9 &&
    cronNextAt.getMinutes() === 0 &&
    cronNextAt.getDay() >= 1 &&
    cronNextAt.getDay() <= 5,
  `cronNext 结果错误：${cronNextAt.toISOString()}`,
)

const overviewV12 = await api('/tp/api/overview')
expect(
  overviewV12.body.counts.fixtures === 1 &&
    overviewV12.body.counts.suites === 1 &&
    overviewV12.body.counts.plans === 1 &&
    overviewV12.body.counts.clarifications === 1,
  `overview 资源计数错误：${JSON.stringify(overviewV12.body.counts)}`,
)
// 概览「功能模块进度」表需要每模块的测试点数与待澄清数（视频对齐）。
const overviewModuleTracked = (overviewV12.body.modules || []).find((item) => item.id === 'MOD-001')
expect(
  overviewModuleTracked &&
    typeof overviewModuleTracked.testpointCount === 'number' &&
    typeof overviewModuleTracked.openClarificationCount === 'number',
  `overview 模块跟踪字段缺失：${JSON.stringify(overviewV12.body.modules)}`,
)

// v1.2.3：Web 测试套件（脚本批量执行）
const webSuite = await api('/tp/api/suites', {
  method: 'POST',
  body: JSON.stringify({ name: 'Web 冒烟套件', kind: 'web', webScriptIds: ['WEB-001'] }),
})
expect(webSuite.status === 201 && webSuite.body.item.kind === 'web', `创建 Web 套件失败：${JSON.stringify(webSuite.body)}`)
const webSuiteList = await api('/tp/api/suites?kind=web')
expect(webSuiteList.body.total === 1, '按 kind=web 过滤套件失败')
const webSuiteNoEnv = await api(`/tp/api/suites/${webSuite.body.item.id}/run`, { method: 'POST', body: JSON.stringify({}) })
expect(webSuiteNoEnv.status === 400, 'Web 套件缺环境应 400')
const webSuiteRun = await api(`/tp/api/suites/${webSuite.body.item.id}/run`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
expect(
  webSuiteRun.body.results.length === 1 &&
    webSuiteRun.body.results[0].scriptId === 'WEB-001' &&
    webSuiteRun.body.results[0].status === 'passed',
  `Web 套件执行失败：${JSON.stringify(webSuiteRun.body)}`,
)
const webSuiteEmpty = await api('/tp/api/suites', {
  method: 'POST',
  body: JSON.stringify({ name: '空 Web 套件', kind: 'web' }),
})
const webSuiteEmptyRun = await api(`/tp/api/suites/${webSuiteEmpty.body.item.id}/run`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
expect(webSuiteEmptyRun.status === 422, `空 Web 套件应 422：${JSON.stringify(webSuiteEmptyRun.body)}`)

// v1.9：执行计划支持绑定 Web 套件（立即执行走 webScriptIds，不再报「还没有节点流」）
const webPlan = await api('/tp/api/plans', {
  method: 'POST',
  body: JSON.stringify({ name: 'Web 回归计划', suiteId: webSuite.body.item.id, environmentId: 'ENV-001', cron: '0 9 * * 1-5', enabled: false }),
})
expect(webPlan.status === 201, `创建 Web 套件计划失败：${JSON.stringify(webPlan.body)}`)
const webPlanRun = await api(`/tp/api/plans/${webPlan.body.item.id}/run`, { method: 'POST', body: JSON.stringify({}) })
expect(
  webPlanRun.status === 200 &&
    webPlanRun.body.results.length === 1 &&
    webPlanRun.body.results[0].scriptId === 'WEB-001' &&
    webPlanRun.body.results[0].status === 'passed',
  `Web 套件计划执行失败：${JSON.stringify(webPlanRun.body)}`,
)

// v1.2.4：Postman Collection 导入
const postmanCollection = {
  info: { name: 'Postman Demo', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  item: [
    {
      name: '认证',
      item: [
        {
          name: '登录',
          request: {
            method: 'POST',
            url: { raw: 'http://127.0.0.1:4173/api/third-party/login' },
            header: [
              { key: 'Content-Type', value: 'application/json' },
              { key: 'Authorization', value: 'Bearer super-secret-token' },
              { key: 'X-Request-Id', value: 'req-1' },
            ],
            body: { mode: 'raw', raw: JSON.stringify({ username: 'demo', password: 'demo123' }) },
          },
        },
      ],
    },
    {
      name: '商品详情',
      request: { method: 'GET', url: { raw: '/api/reports/{report_id}' } },
    },
  ],
}
const postmanImport = await api('/tp/api/interfaces/import', {
  method: 'POST',
  body: JSON.stringify({ content: JSON.stringify(postmanCollection) }),
})
expect(
  postmanImport.status === 200 &&
    postmanImport.body.imported === 2 &&
    postmanImport.body.items[0].module === '认证' &&
    postmanImport.body.items[0].path === '/api/third-party/login' &&
    postmanImport.body.items[0].method === 'POST' &&
    postmanImport.body.items[0].params.some((param) => param.name === 'username' && param.in === 'body') &&
    postmanImport.body.items[1].path === '/api/reports/{report_id}' &&
    postmanImport.body.items[1].params.some((param) => param.name === 'report_id' && param.in === 'path') &&
    postmanImport.body.items[0].headers.Authorization === 'Bearer {{TP_TOKEN}}' &&
    postmanImport.body.items[0].headers['Content-Type'] === 'application/json' &&
    !JSON.stringify(postmanImport.body).includes('super-secret-token') &&
    postmanImport.body.items[0].docSource && postmanImport.body.items[0].docSource.title === 'Postman Demo',
  `Postman 导入失败：${JSON.stringify(postmanImport.body)}`,
)
const postmanAgain = await api('/tp/api/interfaces/import', {
  method: 'POST',
  body: JSON.stringify({ content: JSON.stringify(postmanCollection) }),
})
expect(postmanAgain.body.imported === 0 && postmanAgain.body.skippedExisting === 2, `Postman 重复导入应跳过：${JSON.stringify(postmanAgain.body)}`)

// v1.17.0：导入保真度（参数必填/类型、顶层数组响应展开、鉴权头占位、import_interfaces 工具）
const fidelitySpec = {
  openapi: '3.0.3',
  info: { title: '保真度验证', version: '1.0.0' },
  components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
  security: [{ bearerAuth: [] }],
  paths: {
    '/api/fidelity-orders': {
      post: {
        summary: '创建订单',
        parameters: [
          { name: 'X-Trace-Id', in: 'header', required: true, schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['productId'],
                properties: { productId: { type: 'integer' }, note: { type: 'string' } },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'ok',
            content: {
              'application/json': {
                example: [{ id: 'ord-1', amount: 12.5, token: 'should-be-masked' }],
                schema: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, amount: { type: 'number' } } } },
              },
            },
          },
        },
      },
    },
  },
}
const fidelityImport = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: JSON.stringify(fidelitySpec) }) })
const fidelityApi = fidelityImport.body.items && fidelityImport.body.items[0]
expect(
  fidelityImport.status === 200 && fidelityImport.body.imported === 1 && fidelityApi && fidelityApi.headers.Authorization === 'Bearer {{TP_TOKEN}}',
  '导入落库未保留鉴权头：' + JSON.stringify(fidelityImport.body),
)
const traceParam = (fidelityApi.params || []).find((item) => item.name === 'X-Trace-Id')
expect(traceParam && traceParam.in === 'header' && traceParam.required === true && traceParam.type === 'string', 'header 参数必填/类型未解析：' + JSON.stringify(fidelityApi.params))
const pageParam = (fidelityApi.params || []).find((item) => item.name === 'page')
expect(pageParam && pageParam.in === 'query' && pageParam.required === false && pageParam.type === 'integer', 'query 参数类型未解析：' + JSON.stringify(fidelityApi.params))
const productParam = (fidelityApi.params || []).find((item) => item.name === 'productId')
expect(productParam && productParam.required === true && productParam.type === 'integer', '请求体必填/类型未解析：' + JSON.stringify(fidelityApi.params))
expect(fidelityApi.responseFields.includes('id') && fidelityApi.responseFields.includes('amount'), '顶层数组响应字段未展开：' + JSON.stringify(fidelityApi.responseFields))
expect(fidelityApi.docSource && fidelityApi.docSource.title === '保真度验证', '导入未写入来源文档：' + JSON.stringify(fidelityApi.docSource))
expect(Array.isArray(fidelityApi.responseExamples) && fidelityApi.responseExamples.length === 1 && fidelityApi.responseExamples[0].includes('ord-1') && !fidelityApi.responseExamples[0].includes('should-be-masked'), '响应示例未收集或未脱敏：' + JSON.stringify(fidelityApi.responseExamples))
const toolImport = await cliJson(['api', 'import', '--stdin'], {
  stdin: JSON.stringify({
    content: JSON.stringify({ openapi: '3.0.0', info: { title: 'tool', version: '1' }, paths: { '/api/tool-imported': { get: { summary: 'CLI导入' } } } }),
  }),
})
expect(toolImport.ok === true && toolImport.imported === 1 && toolImport.items[0].path === '/api/tool-imported', 'CLI api import 失败：' + JSON.stringify(toolImport))

// v1.18.0：multipart 文件上传与二进制响应（OpenAPI / Postman 保留表单字段，执行时文件取本机路径）
const mediaSpec = {
  openapi: '3.0.3',
  info: { title: '媒体接口', version: '1.0.0' },
  paths: {
    '/api/upload': {
      post: {
        summary: '上传附件',
        requestBody: {
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: { file: { type: 'string', format: 'binary' }, note: { type: 'string' } },
              },
            },
          },
        },
        responses: { '200': { description: 'ok', content: { 'image/png': {} } } },
      },
    },
  },
}
const mediaImport = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: JSON.stringify(mediaSpec) }) })
const uploadApi = mediaImport.body.items && mediaImport.body.items[0]
expect(
  mediaImport.status === 200 &&
    mediaImport.body.imported === 1 &&
    uploadApi.contentType === 'multipart/form-data' &&
    (uploadApi.formData || []).some((field) => field.name === 'file' && field.type === 'file' && field.required === true) &&
    (uploadApi.formData || []).some((field) => field.name === 'note' && field.type === 'text' && field.required === false),
  'OpenAPI multipart 表单字段未导入：' + JSON.stringify(mediaImport.body),
)
expect(
  uploadApi.body.includes('"file": ""') && uploadApi.responseExamples.some((example) => example.includes('二进制响应 image/png')),
  'multipart 请求体示例/二进制响应占位缺失：' + JSON.stringify({ body: uploadApi.body, examples: uploadApi.responseExamples }),
)
const formCollection = {
  info: { name: '表单 Collection', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  item: [{
    name: '上传头像',
    request: {
      method: 'POST',
      url: { raw: 'http://127.0.0.1:4173/api/avatar' },
      body: {
        mode: 'formdata',
        formdata: [{ key: 'avatar', type: 'file', src: '/tmp/a.png' }, { key: 'nickname', type: 'text', value: 'demo' }],
      },
    },
  }],
}
const formImport = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: JSON.stringify(formCollection) }) })
const formApi = formImport.body.items && formImport.body.items[0]
expect(
  formImport.status === 200 &&
    formImport.body.imported === 1 &&
    formApi.contentType === 'multipart/form-data' &&
    formApi.formData.some((field) => field.name === 'avatar' && field.type === 'file') &&
    formApi.formData.some((field) => field.name === 'nickname' && field.type === 'text') &&
    formApi.body.includes('"nickname": "demo"'),
  'Postman formdata 未保留：' + JSON.stringify(formImport.body),
)
const uploadFile = join(artifactsDir, 'upload.png')
writeFileSync(uploadFile, PNG_BYTES)
const uploadRun = await api('/tp/api/execute', {
  method: 'POST',
  body: JSON.stringify({ interfaceId: uploadApi.id, url: mediaBase + '/echo', body: JSON.stringify({ file: uploadFile, note: 'hello' }) }),
})
expect(
  uploadRun.status === 200 &&
    uploadRun.body.run.status === 'passed' &&
    uploadRun.body.result.bodyPreview.includes('"hasFilename":true') &&
    uploadRun.body.result.bodyPreview.includes('"note":"hello"'),
  'multipart 文件上传执行失败：' + JSON.stringify(uploadRun.body.result),
)
const binaryApi = await api('/tp/api/interfaces', { method: 'POST', body: JSON.stringify({ name: '下载图片', method: 'GET', path: '/binary.png' }) })
const binaryRun = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ interfaceId: binaryApi.body.item.id, url: mediaBase + '/binary.png' }) })
expect(
  binaryRun.status === 200 &&
    binaryRun.body.run.status === 'passed' &&
    binaryRun.body.result.bodyPreview.includes('二进制响应 image/png') &&
    binaryRun.body.run.artifacts.includes('response.bin'),
  '二进制响应未保存为运行产物：' + JSON.stringify(binaryRun.body),
)
const binaryArtifact = await fetch(`${base}/tp/api/artifacts/${binaryRun.body.run.id}/response.bin?token=${encodeURIComponent(token)}`)
const binaryBytes = Buffer.from(await binaryArtifact.arrayBuffer())
expect(
  binaryArtifact.status === 200 &&
    String(binaryArtifact.headers.get('content-type') || '').includes('octet-stream') &&
    binaryBytes.equals(PNG_BYTES),
  '响应产物下载内容不一致',
)

// #122 运行产物根目录：环境变量最高优先、只允许工作区内路径、运行记录固化实际目录。
const runsConfig = await api('/tp/api/runs/config')
expect(
  runsConfig.status === 200 &&
    runsConfig.body.config.artifactsDir === '' &&
    runsConfig.body.envOverride === true &&
    runsConfig.body.effective.root === artifactsDir,
  '运行产物根目录解析异常：' + JSON.stringify(runsConfig.body),
)
const outsideRunsConfig = await api('/tp/api/runs/config', {
  method: 'PATCH',
  body: JSON.stringify({ artifactsDir: join(tmpdir(), 'dsh-tp-smoke-outside-artifacts') }),
})
expect(
  outsideRunsConfig.status === 422 && String(outsideRunsConfig.body.error || '').includes('工作区内'),
  '工作区外的产物根目录未被拦截：' + JSON.stringify(outsideRunsConfig.body),
)
const relativeRunsConfig = await api('/tp/api/runs/config', { method: 'PATCH', body: JSON.stringify({ artifactsDir: 'artifacts' }) })
expect(
  relativeRunsConfig.status === 200 && relativeRunsConfig.body.config.artifactsDir === 'artifacts',
  '工作区内相对路径未被接受：' + JSON.stringify(relativeRunsConfig.body),
)
const restoredRunsConfig = await api('/tp/api/runs/config', { method: 'PATCH', body: JSON.stringify({ artifactsDir: '' }) })
expect(restoredRunsConfig.status === 200 && restoredRunsConfig.body.config.artifactsDir === '', '产物根目录未能恢复默认')
const runArtifacts = await api(`/tp/api/runs/${binaryRun.body.run.id}/artifacts`)
expect(
  runArtifacts.status === 200 &&
    runArtifacts.body.exists === true &&
    runArtifacts.body.pinned === true &&
    runArtifacts.body.dir === join(artifactsDir, 'runs', binaryRun.body.run.id) &&
    runArtifacts.body.artifacts.includes('response.bin'),
  '运行产物目录查询异常：' + JSON.stringify(runArtifacts.body),
)
expect(
  binaryRun.body.run.artifactsDir === artifactsDir,
  '运行记录没有固化产物根目录：' + JSON.stringify(binaryRun.body.run.artifactsDir),
)
const pinnedDownload = await fetch(`${base}/tp/api/artifacts/${binaryRun.body.run.id}/response.bin?token=${encodeURIComponent(token)}`)
expect(pinnedDownload.status === 200, '固化目录下的证据下载失败')
console.log(`- v1.20: 产物根目录=${runsConfig.body.effective.source} 工作区外=422 记录固化=${runArtifacts.body.pinned ? 'ok' : 'missing'}`)

// #124 删除业务规则与接口：只删实体、引用中的接口返回 409、跨工作区拒绝。
const tempRule = await api('/tp/api/business-rules', {
  method: 'POST',
  body: JSON.stringify({ moduleId: 'MOD-001', title: '待删除的业务规则', content: '仅用于校验删除链路' }),
})
const tempRuleDel = await api(`/tp/api/business-rules/${encodeURIComponent(tempRule.body.item.id)}`, { method: 'DELETE' })
expect(tempRuleDel.status === 200 && tempRuleDel.body.ok === true, '删除业务规则失败：' + JSON.stringify(tempRuleDel.body))
const tempRuleDelAgain = await api(`/tp/api/business-rules/${encodeURIComponent(tempRule.body.item.id)}`, { method: 'DELETE' })
expect(tempRuleDelAgain.status === 404, '重复删除业务规则应返回 404')
const aliasRule = await api('/tp/api/business-rules', {
  method: 'POST',
  body: JSON.stringify({ title: '别名接口删除的规则', content: '验证 /tp/api/rules 别名' }),
})
const aliasRuleDel = await api(`/tp/api/rules/${encodeURIComponent(aliasRule.body.item.id)}`, { method: 'DELETE' })
expect(aliasRuleDel.status === 200, 'DELETE /tp/api/rules/<id> 别名不可用：' + JSON.stringify(aliasRuleDel.body))
const crossRuleDel = await api(`/tp/api/business-rules/${encodeURIComponent(aliasRule.body.item.id)}`, {
  method: 'DELETE',
  headers: { 'x-tp-workspace': 'WS-SMOKE-OTHER' },
})
expect(crossRuleDel.status === 404, '跨工作区删除业务规则应被拒绝')
// #316 功能模块删除引用保护、业务规则批量更新、测试点删除引用保护与计数聚合
const fm316 = await api('/tp/api/function-modules', {
  method: 'POST',
  body: JSON.stringify({ name: '316 临时模块', description: '用于验证聚合计数与删除保护' }),
})
expect(fm316.status === 201, `创建临时模块失败：${JSON.stringify(fm316.body)}`)
const br316 = await api('/tp/api/business-rules', {
  method: 'POST',
  body: JSON.stringify({ moduleId: fm316.body.item.id, title: '316 临时规则' }),
})
const brBulk316 = await api('/tp/api/business-rules/bulk', {
  method: 'PATCH',
  body: JSON.stringify({ ids: [br316.body.item.id], status: 'confirmed' }),
})
expect(brBulk316.status === 200 && brBulk316.body.updated === 1, `业务规则批量确认失败：${JSON.stringify(brBulk316.body)}`)
const tp316 = await api('/tp/api/testpoints', {
  method: 'POST',
  body: JSON.stringify({ moduleId: fm316.body.item.id, title: '316 临时测试点' }),
})
const fmList316 = await api('/tp/api/function-modules')
const fmRec316 = fmList316.body.items.find((m) => m.id === fm316.body.item.id)
expect(fmRec316 && fmRec316.ruleCount === 1 && fmRec316.testpointCount === 1 && fmRec316.openClarificationCount === 0, `功能模块聚合计数错误：${JSON.stringify(fmRec316)}`)
const fmDelBlocked = await api(`/tp/api/function-modules/${encodeURIComponent(fm316.body.item.id)}`, { method: 'DELETE' })
expect(fmDelBlocked.status === 409, `有引用时删除模块应返回 409：${JSON.stringify(fmDelBlocked.body)}`)
const tpDelOk = await api(`/tp/api/testpoints/${encodeURIComponent(tp316.body.item.id)}`, { method: 'DELETE' })
expect(tpDelOk.status === 200 && tpDelOk.body.id === tp316.body.item.id, `删除无引用测试点失败：${JSON.stringify(tpDelOk.body)}`)
await api(`/tp/api/business-rules/${encodeURIComponent(br316.body.item.id)}`, { method: 'DELETE' })
const fmDelOk = await api(`/tp/api/function-modules/${encodeURIComponent(fm316.body.item.id)}`, { method: 'DELETE' })
expect(fmDelOk.status === 200 && fmDelOk.body.id === fm316.body.item.id, `解绑后删除模块失败：${JSON.stringify(fmDelOk.body)}`)
const delInterface = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({ name: '待删除接口', method: 'GET', path: '/api/to-delete' }),
})
const delInterfaceId = delInterface.body.item.id
const referencingCase = await api('/tp/api/cases', {
  method: 'POST',
  body: JSON.stringify({ title: '引用待删除接口的用例', interfaceId: delInterfaceId, priority: 'P2' }),
})
const blockedInterfaceDel = await api(`/tp/api/interfaces/${encodeURIComponent(delInterfaceId)}`, { method: 'DELETE' })
expect(
  blockedInterfaceDel.status === 409 && String(blockedInterfaceDel.body.error || '').includes('条用例引用'),
  '被用例引用的接口未返回 409：' + JSON.stringify(blockedInterfaceDel.body),
)
const caseDel = await api(`/tp/api/cases/${encodeURIComponent(referencingCase.body.item.id)}`, { method: 'DELETE' })
expect(caseDel.status === 200, '删除引用用例失败')
const interfaceDel = await api(`/tp/api/interfaces/${encodeURIComponent(delInterfaceId)}`, { method: 'DELETE' })
expect(interfaceDel.status === 200 && interfaceDel.body.ok === true, '删除接口失败：' + JSON.stringify(interfaceDel.body))
const interfaceDelAgain = await api(`/tp/api/interfaces/${encodeURIComponent(delInterfaceId)}`, { method: 'DELETE' })
expect(interfaceDelAgain.status === 404, '重复删除接口应返回 404')
console.log('- v1.22: 删规则=ok 别名=ok 接口被引用=409 删接口=ok 跨工作区=404')

// #125 并发导入：两次请求同时发出时，实体编号必须各自唯一，定义不能互相覆盖。
const concurrentYaml = (tag) => `openapi: 3.0.0
info: { title: 并发导入 ${tag}, version: '1.0' }
paths:
  /tp/api/concurrent-${tag}:
    get: { summary: 并发导入 ${tag} }
`
projectWriteDelayMs = 25
const [concurrentA, concurrentB, concurrentC] = await Promise.all([
  api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: concurrentYaml('a') }) }),
  api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: concurrentYaml('b') }) }),
  api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: concurrentYaml('c') }) }),
])
for (const [label, result] of [['A', concurrentA], ['B', concurrentB], ['C', concurrentC]]) {
  expect(result.status === 200 && result.body.imported === 1, `并发导入 ${label} 应新增 1 个接口：${JSON.stringify(result.body)}`)
}
const concurrentIds = [concurrentA, concurrentB, concurrentC].map((result) => result.body.items[0].id)
expect(new Set(concurrentIds).size === 3, `并发导入拿到重复编号：${concurrentIds.join(',')}`)
const concurrentRecords = [concurrentA, concurrentB, concurrentC].map((result) => result.body.record.id)
expect(new Set(concurrentRecords).size === 3, `并发导入记录编号重复：${concurrentRecords.join(',')}`)
const afterConcurrent = await api('/tp/api/interfaces?limit=100')
const concurrentPaths = ['/tp/api/concurrent-a', '/tp/api/concurrent-b', '/tp/api/concurrent-c']
const concurrentRows = afterConcurrent.body.items.filter((item) => concurrentPaths.includes(item.path))
expect(concurrentRows.length === 3, `并发导入后应有 3 份定义，实际 ${concurrentRows.length}`)
const allInterfaceIds = afterConcurrent.body.items.map((item) => item.id)
expect(new Set(allInterfaceIds).size === allInterfaceIds.length, '接口列表存在重复编号')
for (const row of concurrentRows) {
  const removed = await api(`/tp/api/interfaces/${encodeURIComponent(row.id)}`, { method: 'DELETE' })
  expect(removed.status === 200, `清理并发导入接口失败：${row.id}`)
}
projectWriteDelayMs = 0
console.log('- v1.25: 并发导入编号唯一=ok 三份定义都在=ok')

// #126 跨进程计数器回滚：伪装成另一个宿主持有旧计数器副本（内存计数与共享序号文件同时回到 1），
// 分配时必须按表里已有的最大编号顺延，不能复用 API-0xx 覆盖别人的记录。
const interfacesBefore = await api('/tp/api/interfaces?limit=100')
const maxApiNumber = interfacesBefore.body.items.reduce((max, item) => {
  const value = Number(String(item.id).split('-')[1])
  return Number.isFinite(value) && value > max ? value : max
}, 0)
staleCounterOnce = true
mkdirSync(artifactsDir, { recursive: true })
writeFileSync(process.env.TP_COUNTER_FILE, JSON.stringify({ api: 1 }), 'utf8')
const rollbackImport = await api('/tp/api/interfaces/import', {
  method: 'POST',
  body: JSON.stringify({
    content: `openapi: 3.0.0
info: { title: 序号回滚, version: '1.0' }
paths:
  /tp/api/counter-rollback:
    get: { summary: 序号回滚 }
`,
  }),
})
expect(rollbackImport.status === 200 && rollbackImport.body.imported === 1, `序号回滚后导入应新增 1 个接口：${JSON.stringify(rollbackImport.body)}`)
const rollbackId = rollbackImport.body.items[0].id
const rollbackNumber = Number(String(rollbackId).split('-')[1])
expect(rollbackNumber > maxApiNumber, `计数器回滚后应顺延分配，实际拿到 ${rollbackId}，已有最大 API-${maxApiNumber}`)
expect(
  !interfacesBefore.body.items.some((item) => item.id === rollbackId),
  `顺延后的编号仍与已有记录冲突：${rollbackId}`,
)
const counterAfterRollback = JSON.parse(readFileSync(process.env.TP_COUNTER_FILE, 'utf8'))
expect(counterAfterRollback.api === rollbackNumber, `共享序号文件未推进到分配值：${JSON.stringify(counterAfterRollback)}`)
const rollbackRemoved = await api(`/tp/api/interfaces/${encodeURIComponent(rollbackId)}`, { method: 'DELETE' })
expect(rollbackRemoved.status === 200, `清理序号回滚接口失败：${rollbackId}`)
console.log('- v1.26: 计数器回滚顺延=ok 编号不覆盖=ok')

const presetPatch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
const preset = presetRoster.find((item) => item.id === 'test-mode')
expect(preset, '测试模式 preset roster 缺失')
expect(
  presetPatch.includes('id: preset-test-mode') &&
    presetPatch.includes('id: test-mode') &&
    presetPatch.includes("name: dsh-testpilot/preset-agent") &&
    presetPatch.includes("name: '@deepseek-ai/dsh-progress-updates'") &&
    presetPatch.includes("name: '@deepseek-ai/dsh-tool-bash'") &&
    presetPatch.includes("name: '@deepseek-ai/dsh-skill-filesystem'") &&
    presetPatch.includes("name: '@deepseek-ai/dsh-tool-web'") &&
    !presetPatch.includes('@deepseek-ai/dsh-workflow-ptc') &&
    !presetPatch.includes('@deepseek-ai/dsh-tool-workflow') &&
    !presetPatch.includes('workflowEngine'),
  'cordis.patch.yml 未对齐 DSH 0.4.0-rc.1 的 test-mode preset 声明',
)
const { readWorkspaceDirectory } = await import('../dist/host/index.js')
expect(
  readWorkspaceDirectory({ environments: { mainDirectory: (id) => (id === 'env-1' ? '/tmp/ws-v3' : undefined) } }, { id: 'w1', defaultEnvironmentId: 'env-1' }) === '/tmp/ws-v3',
  'readWorkspaceDirectory 未支持 DSH 0.4.0+ defaultEnvironmentId',
)
expect(
  readWorkspaceDirectory(undefined, { id: 'w0', path: '/tmp/ws-v2' }) === '/tmp/ws-v2',
  'readWorkspaceDirectory 未兼容旧版 path 字段',
)
const health2 = await api('/tp/api/health')
expect(
  health2.body.version === packageVersion &&
    health2.body.tools.count === 0 &&
    health2.body.tools.mode === 'cli-first' &&
    health2.body.preset.state === 'ok' &&
    health2.body.storage.tables.webScripts >= 1 &&
    health2.body.storage.tables.runs >= 2 &&
    health2.body.storage.tables.scenarios >= 3 &&
    health2.body.storage.tables.environments === 2 &&
    health2.body.storage.tables.functionModules === 1 &&
    health2.body.storage.tables.businessRules === 1 &&
    health2.body.storage.tables.defects >= 2 &&
    health2.body.storage.tables.fixtures === 1 &&
    health2.body.storage.tables.suites === 3 &&
    health2.body.storage.tables.plans === 2 &&
    health2.body.storage.tables.clarifications === 1,
  `health 工具/preset 状态错误：${JSON.stringify({ tools: health2.body.tools, preset: health2.body.preset, tables: health2.body.storage.tables })}`,
)
expect(health2.body.activeRuns === 0, `health.activeRuns 应为 0，实际 ${health2.body.activeRuns}`)

// #123 数据维护：删除导入记录与生成记录，只删记录不动资产。
const deletedImport = await api(`/tp/api/imports/${encodeURIComponent(again.body.record.id)}`, { method: 'DELETE' })
expect(deletedImport.status === 200 && deletedImport.body.ok === true, '删除导入记录失败：' + JSON.stringify(deletedImport.body))
const importListAfterDelete = await api('/tp/api/imports?limit=50')
expect(
  !(importListAfterDelete.body.items ?? []).some((item) => item.id === again.body.record.id),
  '删除后导入记录仍在列表里',
)
const missingImportDelete = await api('/tp/api/imports/IMP-NOT-EXIST', { method: 'DELETE' })
expect(missingImportDelete.status === 404, '删除不存在的导入记录应返回 404：' + JSON.stringify(missingImportDelete.body))
const sessionHeader = { 'x-tp-session': 'SMOKE-DELETE-SESSION' }
const generatedRule = await api('/tp/api/business-rules', {
  method: 'POST',
  headers: sessionHeader,
  body: JSON.stringify({ moduleId: 'MOD-001', title: '删除记录用规则', content: '仅用于校验删除链路' }),
})
const generationLatest = await api('/tp/api/generations/latest', { headers: sessionHeader })
expect(
  generationLatest.status === 200 &&
    generationLatest.body.record &&
    generationLatest.body.record.ruleIds.includes(generatedRule.body.item.id),
  '生成记录未登记：' + JSON.stringify(generationLatest.body),
)
const generationId = generationLatest.body.record.id
const deletedGeneration = await api(`/tp/api/generations/${encodeURIComponent(generationId)}`, { method: 'DELETE' })
expect(deletedGeneration.status === 200 && deletedGeneration.body.ok === true, '删除生成记录失败：' + JSON.stringify(deletedGeneration.body))
const generationAfterDelete = await api('/tp/api/generations/latest', { headers: sessionHeader })
expect(
  !generationAfterDelete.body.record || generationAfterDelete.body.record.id !== generationId,
  '删除后生成记录仍被读取到',
)
const rulesAfterDelete = await api('/tp/api/business-rules?limit=100')
expect(
  (rulesAfterDelete.body.items ?? []).some((item) => item.id === generatedRule.body.item.id),
  '删除生成记录不应删掉已生成资产',
)
const crossWorkspaceDelete = await api(`/tp/api/imports/${encodeURIComponent(again.body.record.id)}`, {
  method: 'DELETE',
  headers: { 'x-tp-workspace': 'WS-SMOKE-OTHER' },
})
expect(crossWorkspaceDelete.status === 404, '跨工作区删除应被拒绝：' + JSON.stringify(crossWorkspaceDelete.body))
console.log('- v1.21: 删除导入记录=ok 删除生成记录=ok 跨工作区=404')


// 构造最小 DOCX（单个 word/document.xml，store 压缩）用于知识库导入冒烟。
function makeDocx(paragraphs) {
  const xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('') +
    '</w:body></w:document>'
  const name = Buffer.from('word/document.xml')
  const data = Buffer.from(xml)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(0, 6)
  local.writeUInt16LE(0, 8)
  local.writeUInt16LE(0, 12)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(name.length, 26)
  local.writeUInt16LE(0, 28)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0, 8)
  central.writeUInt16LE(0, 10)
  central.writeUInt16LE(0, 12)
  central.writeUInt32LE(0, 16)
  central.writeUInt32LE(data.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(name.length, 28)
  central.writeUInt16LE(0, 30)
  central.writeUInt16LE(0, 32)
  central.writeUInt32LE(0, 38)
  central.writeUInt32LE(0, 42)
  const centralOffset = local.length + data.length + name.length
  const entriesSize = name.length + data.length + name.length + central.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(central.length + name.length, 12)
  eocd.writeUInt32LE(centralOffset, 16)
  return Buffer.concat([local, name, data, central, name, eocd])
}

// v1.3：项目设置与数据（备份 / 恢复）
// 先制造「非默认安全配置 + 启用中的计划 + 有效计划授权凭证」，用于验证恢复后的安全收口。
const restoreEgressOn = await api('/tp/api/security/egress', {
  method: 'PATCH',
  body: JSON.stringify({ sqlResults: true }),
})
expect(
  restoreEgressOn.status === 200 && restoreEgressOn.body.workspaceSecurity?.aiEgress?.sqlResults === true,
  `备份前设置非默认 AI 外发开关失败：${JSON.stringify(restoreEgressOn.body).slice(0, 200)}`,
)
const restorePlanId = plan.body.item.id
const restorePlanIssue = await api('/tp/api/credentials/issue', {
  method: 'POST',
  body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: restorePlanId }),
})
expect(restorePlanIssue.status === 201, `恢复回归签发计划凭证失败：${JSON.stringify(restorePlanIssue.body)}`)
const restorePlanCredId = restorePlanIssue.body.credential?.id
const restorePlanEnable = await api(`/tp/api/plans/${restorePlanId}`, {
  method: 'PATCH',
  body: JSON.stringify({ enabled: true, environmentId: 'ENV-001', authCredentialId: restorePlanCredId }),
})
expect(
  restorePlanEnable.status === 200 && restorePlanEnable.body.item?.enabled === true,
  `恢复回归启用计划失败：${JSON.stringify(restorePlanEnable.body).slice(0, 200)}`,
)
const backup = await api('/tp/api/backup')
expect(
  backup.status === 200 &&
    backup.body.formatVersion === 1 &&
    backup.body.tables.projects &&
    Object.keys(backup.body.tables.projects).length === 1,
  `备份导出异常：${JSON.stringify(backup.body).slice(0, 200)}`,
)
expect(
  !Object.keys(backup.body.tables?.settings ?? {}).some((key) =>
    ['cred-', 'cred:', 'security-', 'security:', 'app_profile-', 'app_profile:'].some((prefix) => key.startsWith(prefix)),
  ),
  '备份不得导出硬凭证、工作区安全配置或应用档案配置（cred-*/cred:*/security-*/security:*/app_profile-*/app_profile:*）',
)
const docsBefore = Object.keys(backup.body.tables.docs).length
const extraDoc = await api('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: '备份恢复测试文档' }) })
expect(extraDoc.status === 201, '备份前新增文档失败')
const badConfirm = await api('/tp/api/backup/restore', {
  method: 'POST',
  body: JSON.stringify({ backup: backup.body, confirm: 'nope' }),
})
expect(badConfirm.status === 400, `错误确认口令应 400，实际 ${badConfirm.status}`)
const unknownTable = await api('/tp/api/backup/restore', {
  method: 'POST',
  body: JSON.stringify({ backup: { tables: { not_a_table: {} } }, confirm: 'RESTORE' }),
})
expect(unknownTable.status === 422, `未知表应 422，实际 ${unknownTable.status}`)
const badRecordBackup = await api('/tp/api/backup/restore', {
  method: 'POST',
  body: JSON.stringify({
    backup: {
      tables: {
        docs: {
          'DOC-BAD': { id: 'DOC-BAD', title: 123 },
        },
      },
    },
    confirm: 'RESTORE',
  }),
})
expect(badRecordBackup.status === 422, `非法记录备份应 422 拒绝，实际 ${badRecordBackup.status}`)
const docsStillIntact = await api('/tp/api/docs')
expect(
  docsStillIntact.body.items.some((item) => item.id === extraDoc.body.item.id),
  '校验失败不应删除现有数据',
)
// 备份后改动安全配置，制造一条应被保留的审计记录；overwrite 恢复既不能回滚安全配置，也不能清掉审计。
const restoreEgressOff = await api('/tp/api/security/egress', {
  method: 'PATCH',
  body: JSON.stringify({ sqlResults: false }),
})
expect(restoreEgressOff.status === 200, `备份后关闭 AI sqlResults 外发失败：${JSON.stringify(restoreEgressOff.body)}`)
const restoreAuditBefore = await api('/tp/api/audit?limit=200')
const restoreAuditMark = restoreAuditBefore.body.items.find(
  (entry) => entry.action === 'security.egress.update' && String(entry.detail).includes('"sqlResults":false'),
)
expect(Boolean(restoreAuditMark), `恢复前应能查到 sqlResults=false 的审计记录：${JSON.stringify(restoreAuditBefore.body).slice(0, 200)}`)
const restored = await api('/tp/api/backup/restore', {
  method: 'POST',
  body: JSON.stringify({ backup: backup.body, confirm: 'RESTORE' }),
})
expect(
  restored.status === 200 &&
    restored.body.counts.docs === docsBefore &&
    restored.body.counts.smoke === undefined &&
    typeof restored.body.snapshotName === 'string' &&
    restored.body.snapshotName.startsWith('snapshot-') &&
    restored.body.plansPaused === true,
  `恢复失败或缺少快照：${JSON.stringify(restored.body).slice(0, 200)}`,
)
const restoredPlans = await api('/tp/api/plans')
const restoredPlanItem = restoredPlans.body.items.find((item) => item.id === restorePlanId)
expect(
  Boolean(restoredPlanItem) &&
    restoredPlanItem.enabled === false &&
    restoredPlanItem.paused === true &&
    restoredPlanItem.authCredentialId === null,
  `恢复后计划应暂停并解除凭证绑定：${JSON.stringify(restoredPlanItem)}`,
)
const credsAfterRestore = await api('/tp/api/credentials')
const revokedPlanCred = credsAfterRestore.body.items.find((item) => item.id === restorePlanCredId)
expect(
  Boolean(revokedPlanCred) && typeof revokedPlanCred.revokedAt === 'string' && revokedPlanCred.revokedAt.length > 0,
  `恢复后计划授权凭证应被作废：${JSON.stringify(revokedPlanCred)}`,
)
const reuseOldCred = await api(`/tp/api/plans/${restorePlanId}`, {
  method: 'PATCH',
  body: JSON.stringify({ enabled: true, environmentId: 'ENV-001', authCredentialId: restorePlanCredId }),
})
expect(
  reuseOldCred.status === 403 && reuseOldCred.body.code === 'L2_CREDENTIAL_INVALID',
  `恢复后旧计划授权凭证不应可复用：${reuseOldCred.status} ${JSON.stringify(reuseOldCred.body).slice(0, 200)}`,
)
const securityAfterOverwrite = await api('/tp/api/security/config')
expect(
  securityAfterOverwrite.body.workspaceSecurity?.aiEgress?.sqlResults === false,
  `overwrite 恢复不应回滚当前安全配置：${JSON.stringify(securityAfterOverwrite.body?.workspaceSecurity?.aiEgress)}`,
)
const auditAfterOverwrite = await api('/tp/api/audit?limit=200')
expect(
  auditAfterOverwrite.body.items.some((entry) => entry.id === restoreAuditMark.id),
  '恢复后应合并保留备份之后产生的审计日志',
)
expect(
  restored.body.missingCredentials?.some((entry) => entry.kind === 'environment' && entry.id === 'ENV-002'),
  `恢复响应应列出缺失密钥的环境 ENV-002：${JSON.stringify(restored.body.missingCredentials)}`,
)
const snapRes = await fetch(`${base}${restored.body.snapshotDownloadUrl}`, { headers: { 'x-tp-token': token } })
expect(snapRes.status === 200, `恢复前快照应可下载，实际 ${snapRes.status}`)
const snapJson = await snapRes.json()
expect(
  snapJson.tables?.docs && Object.keys(snapJson.tables.docs).some((k) => k === extraDoc.body.item.id),
  '恢复前快照应保留操作前新增文档',
)
const docsAfterRestore = await api('/tp/api/docs')
expect(
  docsAfterRestore.body.items.length === docsBefore &&
    !docsAfterRestore.body.items.some((item) => item.id === extraDoc.body.item.id),
  '恢复后数据未回到备份时状态',
)
// 恢复前自动快照必须可以再次导入（checksum 覆盖全部 domainSpec 表，全局表按空对象参与校验）。
const snapRestore = await api('/tp/api/backup/restore', {
  method: 'POST',
  body: JSON.stringify({ backup: snapJson, confirm: 'RESTORE' }),
})
expect(
  snapRestore.status === 200 &&
    snapRestore.body.counts?.docs === docsBefore + 1 &&
    typeof snapRestore.body.snapshotName === 'string',
  `自动快照应可直接恢复：${snapRestore.status} ${JSON.stringify(snapRestore.body).slice(0, 240)}`,
)
const docsAfterSnapRestore = await api('/tp/api/docs')
expect(
  docsAfterSnapRestore.body.items.some((item) => item.id === extraDoc.body.item.id),
  '恢复自动快照后应回到该快照时点（包含新增文档）',
)
// new_workspace：无需先手工创建工作区——后端调用宿主注册表自动建区、重映射实体 ID、
// 重置新工作区安全配置为最严默认、暂停计划并作废旧计划凭证；源工作区数据/安全配置不受影响。
const egressBeforeNewWorkspace = await api('/tp/api/security/egress', {
  method: 'PATCH',
  body: JSON.stringify({ sqlResults: true, screenshotsAndTraces: true }),
})
expect(egressBeforeNewWorkspace.status === 200, 'new_workspace 恢复前设置非默认安全配置失败')
const restoredNewWorkspace = await api('/tp/api/backup/restore', {
  method: 'POST',
  body: JSON.stringify({ backup: backup.body, confirm: 'RESTORE', mode: 'new_workspace' }),
})
expect(
  restoredNewWorkspace.status === 200 &&
    restoredNewWorkspace.body.plansPaused === true &&
    restoredNewWorkspace.body.counts?.docs === docsBefore &&
    restoredNewWorkspace.body.snapshotName === undefined &&
    createdWorkspaces.length === 1 &&
    restoredNewWorkspace.body.newWorkspace?.workspaceId === createdWorkspaces[0].id &&
    typeof restoredNewWorkspace.body.newWorkspace?.title === 'string' &&
    restoredNewWorkspace.body.newWorkspace.title.length > 0 &&
    typeof restoredNewWorkspace.body.newWorkspace?.path === 'string',
  `new_workspace 应自动创建并登记新工作区：${JSON.stringify(restoredNewWorkspace.body).slice(0, 400)}`,
)
const importedWorkspace = restoredNewWorkspace.body.newWorkspace
const importedHeaders = {
  'x-tp-workspace': importedWorkspace.workspaceId,
  'x-tp-workspace-name': encodeURIComponent(importedWorkspace.title),
}
expect(
  importedWorkspace.workspaceId !== 'PROJ-001',
  `自动创建的新工作区 ID 不应等于当前工作区：${importedWorkspace.workspaceId}`,
)
const importedRegistry = await api('/tp/api/workspace-registry')
expect(
  importedRegistry.body.workspaceIds?.includes(importedWorkspace.workspaceId),
  `new_workspace 恢复应把新工作区写入登记清单：${JSON.stringify(importedRegistry.body)}`,
)
const securityAfterNewWorkspace = await api('/tp/api/security/config')
const egressAfterNewWorkspace = securityAfterNewWorkspace.body.workspaceSecurity?.aiEgress ?? {}
expect(
  egressAfterNewWorkspace.sqlResults === true && egressAfterNewWorkspace.screenshotsAndTraces === true,
  `new_workspace 恢复后源工作区不应被重置安全配置：${JSON.stringify(securityAfterNewWorkspace.body?.workspaceSecurity)}`,
)
const importedSecurity = await api('/tp/api/security/config', { headers: importedHeaders })
const importedEgress = importedSecurity.body.workspaceSecurity?.aiEgress ?? {}
expect(
  importedEgress.docsAndText === true &&
    importedEgress.redactedLogs === true &&
    importedEgress.sqlResults === false &&
    importedEgress.screenshotsAndTraces === false &&
    (importedSecurity.body.workspaceSecurity?.allowlist ?? []).length === 0,
  `new_workspace 恢复后新工作区安全配置应为最严默认值：${JSON.stringify(importedSecurity.body?.workspaceSecurity)}`,
)
const importedPlans = await api('/tp/api/plans', { headers: importedHeaders })
const importedPlan = importedPlans.body.items.find((item) => item.name === plan.body.item.name)
expect(
  Boolean(importedPlan) &&
    importedPlan.id !== restorePlanId &&
    importedPlan.enabled === false &&
    importedPlan.paused === true &&
    importedPlan.authCredentialId === null,
  `new_workspace 恢复后计划应暂停、解除凭证绑定并重映射 ID：${JSON.stringify(importedPlans.body.items)}`,
)
const importedCreds = await api('/tp/api/credentials', { headers: importedHeaders })
expect(
  !importedCreds.body.items.some((item) => item.id === restorePlanCredId),
  'new_workspace 恢复不得把旧工作区的计划授权凭证带入新工作区',
)
const importedDocs = await api('/tp/api/docs', { headers: importedHeaders })
const backupDocIds = Object.keys(backup.body.tables.docs)
expect(
  importedDocs.body.items.length === docsBefore &&
    importedDocs.body.items.every((item) => !backupDocIds.includes(item.id) && item.projectId === importedWorkspace.workspaceId),
  `new_workspace 恢复后文档应全部重映射 ID 并归属新工作区：${JSON.stringify(importedDocs.body.items?.slice(0, 3))}`,
)
const sourceDocsAfterNewWorkspace = await api('/tp/api/docs')
expect(
  sourceDocsAfterNewWorkspace.body.items.length === docsBefore + 1 &&
    sourceDocsAfterNewWorkspace.body.items.some((item) => item.id === extraDoc.body.item.id),
  'new_workspace 导入不应改动源工作区当前文档',
)
const missingAfterNewWorkspace = restoredNewWorkspace.body.missingCredentials ?? []
expect(
  missingAfterNewWorkspace.some((entry) => entry.kind === 'environment' && entry.id !== 'ENV-002'),
  `new_workspace 响应应给出重映射后的缺失密钥环境：${JSON.stringify(missingAfterNewWorkspace)}`,
)
const importedEnvs = await api('/tp/api/environments', { headers: importedHeaders })
const importedDbs = await api('/tp/api/db/connections', { headers: importedHeaders })
expect(
  missingAfterNewWorkspace.every((entry) =>
    entry.kind === 'environment'
      ? importedEnvs.body.items.some((envItem) => envItem.id === entry.id)
      : importedDbs.body.items.some((dbItem) => dbItem.id === entry.id),
  ),
  `new_workspace 缺失密钥清单应引用新工作区重映射后的 ID：${JSON.stringify(missingAfterNewWorkspace)}`,
)
const importedAudit = await api('/tp/api/audit?limit=200', { headers: importedHeaders })
expect(
  !importedAudit.body.items.some((entry) => entry.id === restoreAuditMark.id),
  'new_workspace 恢复后新工作区不应包含源工作区备份之后产生的审计日志',
)
const backupAuditIds = Object.keys(backup.body.tables.auditlogs ?? {})
expect(
  backupAuditIds.length > 0 &&
    importedAudit.body.items.some(
      (entry) => entry.action === 'security.egress.update' && String(entry.detail).includes('"sqlResults":true'),
    ),
  `new_workspace 恢复应导入备份内的审计日志（ID 已重映射）：${JSON.stringify(importedAudit.body.items?.slice(0, 5))}`,
)
expect(
  importedAudit.body.items.some((entry) => entry.action === 'backup.restore' && entry.projectId === importedWorkspace.workspaceId),
  'new_workspace 恢复的 backup.restore 审计应归属新工作区',
)
const auditAfterNewWorkspace = await api('/tp/api/audit?limit=200')
expect(
  auditAfterNewWorkspace.body.items.some((entry) => entry.id === restoreAuditMark.id),
  'new_workspace 恢复不应清掉源工作区的历史审计日志',
)
// 本块为验证保留语义把源工作区外发开关临时调高；收尾恢复最严默认，避免污染后续 #275 的默认值断言。
const egressResetAfterV13 = await api('/tp/api/security/egress', {
  method: 'PATCH',
  body: JSON.stringify({ sqlResults: false, screenshotsAndTraces: false }),
})
expect(egressResetAfterV13.status === 200, `v1.3 收尾恢复默认安全配置失败：${JSON.stringify(egressResetAfterV13.body)}`)
console.log(`- v1.3: 备份表=${Object.keys(backup.body.tables).length} 恢复后文档=${docsAfterRestore.body.items.length} 计划暂停/凭证作废/安全配置保留/快照可用/new_workspace 自动建区+重映射已校验`)

// v1.3：知识库文档导入（txt / docx / 非法 docx）
const txtImport = await api('/tp/api/docs/import', {
  method: 'POST',
  body: JSON.stringify({ fileName: '登录需求说明.txt', base64: Buffer.from('登录支持账号密码与短信验证码。').toString('base64') }),
})
expect(txtImport.status === 201 && txtImport.body.item.format === 'txt' && txtImport.body.item.title === '登录需求说明', `txt 导入失败：${JSON.stringify(txtImport.body)}`)
expect(txtImport.body.item.source === 'file', '导入文档 source 应为 file')
const docxImport = await api('/tp/api/docs/import', {
  method: 'POST',
  body: JSON.stringify({ fileName: '电商需求.docx', base64: makeDocx(['账号认证', '支持注册、登录、找回密码。']).toString('base64') }),
})
expect(
  docxImport.status === 201 && docxImport.body.item.format === 'docx' && docxImport.body.item.content.includes('账号认证') && docxImport.body.item.content.includes('找回密码'),
  `docx 导入失败：${JSON.stringify(docxImport.body).slice(0, 200)}`,
)
const badDocx = await api('/tp/api/docs/import', {
  method: 'POST',
  body: JSON.stringify({ fileName: 'broken.docx', base64: Buffer.from('not-a-zip').toString('base64') }),
})
expect(badDocx.status === 422 && String(badDocx.body.error ?? '').includes('DOCX'), `非法 docx 应 422：${JSON.stringify(badDocx.body)}`)
const dupImport = await api('/tp/api/docs/import', {
  method: 'POST',
  body: JSON.stringify({ fileName: '登录需求说明.txt', base64: Buffer.from('登录支持账号密码与短信验证码。').toString('base64') }),
})
expect(
  dupImport.status === 409 && String(dupImport.body.error ?? '').includes(txtImport.body.item.id),
  `重复导入应 409 并指出已有文档：${JSON.stringify(dupImport.body)}`,
)
const badExtImport = await api('/tp/api/docs/import', {
  method: 'POST',
  body: JSON.stringify({ fileName: 'payload.exe', base64: Buffer.from('MZ').toString('base64') }),
})
expect(
  badExtImport.status === 422 && String(badExtImport.body.error ?? '').includes('不支持的文件格式'),
  `非法扩展名应 422：${JSON.stringify(badExtImport.body)}`,
)
const delReferencedDoc = await api(`/tp/api/docs/${doc.body.item.id}`, { method: 'DELETE' })
expect(
  delReferencedDoc.status === 409 && String(delReferencedDoc.body.error ?? '').includes('测试点引用'),
  `被测试点引用的文档删除应 409：${JSON.stringify(delReferencedDoc.body)}`,
)
const delDocx = await api(`/tp/api/docs/${docxImport.body.item.id}`, { method: 'DELETE' })
expect(delDocx.status === 200, `未被引用的文档应可删除：${JSON.stringify(delDocx.body)}`)
const delDocxAgain = await api(`/tp/api/docs/${docxImport.body.item.id}`, { method: 'DELETE' })
expect(delDocxAgain.status === 404, `重复删除文档应 404：${JSON.stringify(delDocxAgain.body)}`)
console.log(`- v1.3: 文档导入 txt=${txtImport.body.item.id} docx=${docxImport.body.item.id} 重复导入/非法格式/引用拦截/删除=ok`)

// v1.3 & #155：数据驱动异步执行（202 + 逐行进度 + 轮询终态）
const dataDriven = await api('/tp/api/execute/data-driven', {
  method: 'POST',
  body: JSON.stringify({
    interfaceId: 'API-001',
    environmentId: 'ENV-001',
    dataRows: [{ name: '健康检查第一行', variables: {} }, { name: '健康检查第二行', variables: {} }],
  }),
})
expect(
  dataDriven.status === 202 && typeof dataDriven.body.runId === 'string' && dataDriven.body.totalRows === 2,
  `数据驱动异步启动失败：${JSON.stringify(dataDriven.body).slice(0, 300)}`,
)
let dataDrivenRun
for (let i = 0; i < 30; i++) {
  const polled = await api(`/tp/api/runs/${dataDriven.body.runId}`)
  dataDrivenRun = polled.body.item
  if (dataDrivenRun && dataDrivenRun.status !== 'queued' && dataDrivenRun.status !== 'running') break
  await new Promise((r) => setTimeout(r, 50))
}
expect(
  dataDrivenRun?.status === 'passed' &&
    Array.isArray(dataDrivenRun.steps) &&
    dataDrivenRun.steps.length === 2 &&
    dataDrivenRun.steps[0].name === '健康检查第一行' &&
    dataDrivenRun.steps[1].index === 1,
  `数据驱动异步结果异常：${JSON.stringify(dataDrivenRun)}`,
)
const dataDrivenEmpty = await api('/tp/api/execute/data-driven', {
  method: 'POST',
  body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001', dataRows: [] }),
})
expect(dataDrivenEmpty.status === 422, `空数据行应 422，实际 ${dataDrivenEmpty.status}`)
console.log(`- v1.3 & #155: 数据驱动异步=${dataDrivenRun.steps.length}/${dataDriven.body.totalRows} 运行=${dataDriven.body.runId}`)

// v1.4：数据库测试（本机 SQLite 只读）
const sqliteFile = join(tmpdir(), `testpilot-smoke-${Date.now()}.db`)
execFileSync('sqlite3', [
  sqliteFile,
  "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, role TEXT); INSERT INTO users (name, role) VALUES ('alice','admin'),('bob','member'); CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER, total REAL); INSERT INTO orders (user_id, total) VALUES (1, 9.9);",
])
const notSqliteFile = join(tmpdir(), `testpilot-smoke-not-sqlite-${Date.now()}.bin`)
writeFileSync(notSqliteFile, 'this is not a sqlite database file, just some text content for the smoke test.')

const dbCreated = await api('/tp/api/db/connections', {
  method: 'POST',
  body: JSON.stringify({ name: '冒烟数据库', path: sqliteFile, note: 'smoke' }),
})
expect(dbCreated.status === 201 && dbCreated.body.item.id === 'DB-001', `数据库连接创建失败：${JSON.stringify(dbCreated.body).slice(0, 200)}`)
const dbList = await api('/tp/api/db/connections')
expect(dbList.body.items.length === 1 && dbList.body.items[0].path === sqliteFile, '数据库连接列表异常')
const dbRenamed = await api('/tp/api/db/connections/DB-001', {
  method: 'PATCH',
  body: JSON.stringify({ name: '冒烟数据库（改名）' }),
})
expect(dbRenamed.status === 200 && dbRenamed.body.item.name === '冒烟数据库（改名）', `数据库连接改名未生效：${JSON.stringify(dbRenamed.body).slice(0, 200)}`)
const dbRenameEmpty = await api('/tp/api/db/connections/DB-001', { method: 'PATCH', body: JSON.stringify({ name: '' }) })
expect(dbRenameEmpty.status === 422, `数据库连接空别名应 422，实际 ${dbRenameEmpty.status}`)
const dbListRenamed = await api('/tp/api/db/connections')
expect(dbListRenamed.body.items[0].name === '冒烟数据库（改名）', '数据库连接改名后列表未更新')
const dbMapped = await api('/tp/api/db/connections/DB-001', {
  method: 'PATCH',
  body: JSON.stringify({ fieldMappings: [{ table: 'users', column: 'name', businessName: '用户名', description: '冒烟字段映射', updatedAt: '2026-01-01T00:00:00.000Z' }] }),
})
expect(
  dbMapped.status === 200 && dbMapped.body.item.fieldMappings?.length === 1 && dbMapped.body.item.fieldMappings[0].businessName === '用户名',
  `数据库字段映射保存失败：${JSON.stringify(dbMapped.body).slice(0, 200)}`,
)
const dbMappingEmpty = await api('/tp/api/db/connections/DB-001', {
  method: 'PATCH',
  body: JSON.stringify({ fieldMappings: [{ table: 'users', column: 'name', businessName: '' }] }),
})
expect(dbMappingEmpty.status === 422, `空业务字段名应 422，实际 ${dbMappingEmpty.status}`)
const dbListMapped = await api('/tp/api/db/connections')
expect(dbListMapped.body.items[0].fieldMappings?.length === 1, '数据库字段映射未随连接列表返回')
const dbTables = await api('/tp/api/db/connections/DB-001/tables')
expect(
  dbTables.status === 200 && dbTables.body.tables.some((t) => t.name === 'users') && dbTables.body.tables.some((t) => t.name === 'orders'),
  `表清单异常：${JSON.stringify(dbTables.body).slice(0, 200)}`,
)
const dbTable = await api('/tp/api/db/connections/DB-001/tables/users')
expect(dbTable.status === 200 && dbTable.body.columns.length === 3 && dbTable.body.rows.length === 2 && dbTable.body.rowCount === 2, '表结构/示例数据异常')
const dbQuery = await api('/tp/api/db/query', {
  method: 'POST',
  body: JSON.stringify({ connectionId: 'DB-001', sql: 'SELECT name, role FROM users ORDER BY id', limit: 10 }),
})
expect(dbQuery.status === 200 && dbQuery.body.rows.length === 2 && dbQuery.body.rows[0].name === 'alice', `SQL 查询异常：${JSON.stringify(dbQuery.body).slice(0, 200)}`)
const dbWrite = await api('/tp/api/db/query', {
  method: 'POST',
  body: JSON.stringify({ connectionId: 'DB-001', sql: "DELETE FROM users" }),
})
expect(dbWrite.status === 422, `写操作应被拒绝，实际 ${dbWrite.status}`)
const dbMulti = await api('/tp/api/db/query', {
  method: 'POST',
  body: JSON.stringify({ connectionId: 'DB-001', sql: 'SELECT 1; SELECT 2' }),
})
expect(dbMulti.status === 422, `多语句应被拒绝，实际 ${dbMulti.status}`)
const dbNotSqlite = await api('/tp/api/db/connections', {
  method: 'POST',
  body: JSON.stringify({ name: '坏文件', path: notSqliteFile }),
})
expect(dbNotSqlite.status === 422, `非 SQLite 文件应 422，实际 ${dbNotSqlite.status}`)
const dbMissing = await api('/tp/api/db/connections', {
  method: 'POST',
  body: JSON.stringify({ name: '不存在', path: '/tmp/testpilot-missing-db.sqlite' }),
})
expect(dbMissing.status === 422, `不存在的文件应 422，实际 ${dbMissing.status}`)
console.log(`- v1.4: 数据库表=${dbTables.body.tables.length} 查询行=${dbQuery.body.rows.length} 写操作拒绝=yes`)

// #284：db-sql-assistant 字段业务含义映射 AI 草稿（L1 写入，不覆盖人工确认映射）
const humanMapPatch = await api('/tp/api/db/connections/DB-001', {
  method: 'PATCH',
  body: JSON.stringify({
    fieldMappings: [
      { table: 'users', column: 'id', businessName: '人工确认主键', description: '人工维护', status: 'confirmed', createdBy: 'human' },
    ],
  }),
})
expect(humanMapPatch.status === 200, `#284 人工字段映射写入失败：${humanMapPatch.status}`)
const aiMapDraft = await api('/tp/api/db/connections/DB-001/field-mappings/draft', {
  method: 'POST',
  body: JSON.stringify({
    mappings: [
      { table: 'users', column: 'id', businessName: 'AI 尝试覆盖主键', description: '应被跳过' },
      { table: 'users', column: 'role', businessName: '用户角色', description: '区分管理员与普通成员', sensitive: false },
    ],
  }),
})
expect(
  aiMapDraft.status === 200 &&
    aiMapDraft.body.added === 1 &&
    aiMapDraft.body.skippedConfirmed === 1 &&
    aiMapDraft.body.item.fieldMappings.some((m) => m.column === 'id' && m.businessName === '人工确认主键') &&
    aiMapDraft.body.item.fieldMappings.some((m) => m.column === 'role' && m.status === 'draft' && m.createdBy === 'ai'),
  `#284 L1 字段映射草稿写入异常：${aiMapDraft.status} ${JSON.stringify(aiMapDraft.body)}`,
)
console.log('- #284: 字段映射 L1 AI 草稿写入=ok 人工确认保护=ok')

// v1.12：公共 SQL 模板（只读查询复用 + 参数占位）
const snippetCreated = await api('/tp/api/sqlsnippets', {
  method: 'POST',
  body: JSON.stringify({
    name: '用户角色分布',
    description: 'smoke',
    connectionId: 'DB-001',
    sql: "SELECT role, COUNT(*) AS total FROM users WHERE role = '{{role}}' GROUP BY role",
  }),
})
expect(snippetCreated.status === 201 && snippetCreated.body.item.id === 'SQL-001', `公共 SQL 创建失败：${JSON.stringify(snippetCreated.body).slice(0, 200)}`)
expect(snippetCreated.body.item.connectionId === 'DB-001' && snippetCreated.body.item.meta.createdBy === 'human', '公共 SQL 初始字段异常')
const snippetList = await api('/tp/api/sqlsnippets')
expect(snippetList.status === 200 && snippetList.body.items.length === 1 && snippetList.body.counts.total === 1, '公共 SQL 列表异常')
expect(snippetList.body.counts.withConnection === 1 && snippetList.body.counts.withParams === 1, `公共 SQL 统计异常：${JSON.stringify(snippetList.body.counts)}`)
const snippetSearch = await api('/tp/api/sqlsnippets?q=' + encodeURIComponent('角色'))
expect(snippetSearch.body.items.length === 1, '公共 SQL 关键词过滤失败')
const snippetMiss = await api('/tp/api/sqlsnippets?connectionId=DB-999')
expect(snippetMiss.body.items.length === 0, '公共 SQL 连接过滤失败')
const snippetBadDb = await api('/tp/api/sqlsnippets', {
  method: 'POST',
  body: JSON.stringify({ name: '坏连接', connectionId: 'DB-999', sql: 'SELECT 1' }),
})
expect(snippetBadDb.status === 404, `公共 SQL 绑定不存在连接应 404，实际 ${snippetBadDb.status}`)
const snippetPatched = await api('/tp/api/sqlsnippets/SQL-001', {
  method: 'PATCH',
  body: JSON.stringify({ name: '用户角色分布（改）', sql: 'SELECT role, COUNT(*) AS total FROM users GROUP BY role' }),
})
expect(snippetPatched.status === 200 && snippetPatched.body.item.name === '用户角色分布（改）', '公共 SQL 更新失败')
const snippetGet = await api('/tp/api/sqlsnippets/SQL-001')
expect(snippetGet.body.item.sql.includes('GROUP BY role') && snippetGet.body.item.meta.createdAt, '公共 SQL 详情异常')
const snippetAfterPatch = await api('/tp/api/sqlsnippets')
expect(snippetAfterPatch.body.counts.withParams === 0, '公共 SQL 参数统计未随更新变化')
const snippetMissing = await api('/tp/api/sqlsnippets/SQL-001', { method: 'PATCH', body: JSON.stringify({ name: '' }) })
expect(snippetMissing.status === 422, `空名称应 422，实际 ${snippetMissing.status}`)
const snippetDeleted = await api('/tp/api/sqlsnippets/SQL-001', { method: 'DELETE' })
expect(snippetDeleted.status === 200, '公共 SQL 删除失败')
const snippetAfter = await api('/tp/api/sqlsnippets')
expect(snippetAfter.body.items.length === 0, '公共 SQL 删除后仍存在')
console.log('- v1.12: 公共 SQL=SQL-001 参数统计/过滤/更新/删除=ok')

// 最近更新的连接优先：列表排序与全站一致，SQL 工作台默认选中最近使用的连接。
const orderSqliteFile = join(tmpdir(), `testpilot-smoke-order-a-${Date.now()}.db`)
const orderSqliteFileB = join(tmpdir(), `testpilot-smoke-order-b-${Date.now()}.db`)
execFileSync('sqlite3', [orderSqliteFile, 'CREATE TABLE t (id INTEGER PRIMARY KEY);'])
execFileSync('sqlite3', [orderSqliteFileB, 'CREATE TABLE t (id INTEGER PRIMARY KEY);'])
const orderDbA = await api('/tp/api/db/connections', {
  method: 'POST',
  body: JSON.stringify({ name: '排序A', path: orderSqliteFile }),
})
const orderDbB = await api('/tp/api/db/connections', {
  method: 'POST',
  body: JSON.stringify({ name: '排序B', path: orderSqliteFileB }),
})
expect(
  orderDbA.status === 201 && orderDbB.status === 201,
  `排序回归连接创建失败：${orderDbA.status}/${orderDbB.status}`,
)
const dbOrderNewest = await api('/tp/api/db/connections')
expect(
  dbOrderNewest.body.items[0]?.id === orderDbB.body.item.id &&
    dbOrderNewest.body.items[1]?.id === orderDbA.body.item.id &&
    dbOrderNewest.body.items[2]?.id === 'DB-001',
  `数据库连接应按最近创建优先：${JSON.stringify(dbOrderNewest.body.items.map((i) => i.id))}`,
)
await new Promise((resolve) => setTimeout(resolve, 10))
await api('/tp/api/db/connections/DB-001', { method: 'PATCH', body: JSON.stringify({ note: 'order-bump' }) })
const dbOrderUpdated = await api('/tp/api/db/connections')
expect(
  dbOrderUpdated.body.items[0]?.id === 'DB-001' &&
    dbOrderUpdated.body.items[1]?.id === orderDbB.body.item.id,
  `修改后的数据库连接应置顶：${JSON.stringify(dbOrderUpdated.body.items.map((i) => i.id))}`,
)
for (const id of [orderDbA.body.item.id, orderDbB.body.item.id]) {
  await api(`/tp/api/db/connections/${id}`, { method: 'DELETE' })
}
rmSync(orderSqliteFile, { force: true })
rmSync(orderSqliteFileB, { force: true })

await api('/tp/api/db/connections/DB-001', { method: 'DELETE' })
const dbListAfter = await api('/tp/api/db/connections')
expect(dbListAfter.body.items.length === 0, '数据库连接删除失败')
rmSync(sqliteFile, { force: true })
rmSync(notSqliteFile, { force: true })

// v1.5：Web 公共流程（可复用步骤片段）
const flowCreated = await api('/tp/api/weflows', {
  method: 'POST',
  body: JSON.stringify({ name: '登录准备数据', description: 'smoke', content: '1. 打开 /login\n2. 输入 demo / demo123\n3. 等待跳转' }),
})
expect(flowCreated.status === 201 && flowCreated.body.item.id === 'FLOW-001', `公共流程创建失败：${JSON.stringify(flowCreated.body).slice(0, 200)}`)
const flowList = await api('/tp/api/weflows')
expect(flowList.body.items.length === 1 && flowList.body.items[0].name === '登录准备数据', '公共流程列表异常')
const flowPatched = await api('/tp/api/weflows/FLOW-001', { method: 'PATCH', body: JSON.stringify({ name: '登录准备数据（改）' }) })
expect(flowPatched.status === 200 && flowPatched.body.item.name === '登录准备数据（改）', '公共流程更新失败')
const flowGet = await api('/tp/api/weflows/FLOW-001')
expect(flowGet.body.item.content.includes('demo'), '公共流程详情内容丢失')
await api('/tp/api/weflows/FLOW-001', { method: 'DELETE' })
const flowAfter = await api('/tp/api/weflows')
expect(flowAfter.body.items.length === 0, '公共流程删除失败')
console.log(`- v1.5: 公共流程=FLOW-001 更新/删除=ok`)

// v1.6：性能测试场景（本机 HTTP 压测）
const perfCreated = await api('/tp/api/perf/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '健康检查基线', url: 'http://127.0.0.1:4173/health', vus: 2, durationSec: 1, description: 'smoke' }),
})
expect(perfCreated.status === 201 && perfCreated.body.item.id === 'PERF-001', `压测场景创建失败：${JSON.stringify(perfCreated.body).slice(0, 200)}`)
const perfList = await api('/tp/api/perf/scenarios')
expect(perfList.body.items.length === 1 && perfList.body.items[0].name === '健康检查基线', '压测场景列表异常')
const perfRun = await api('/tp/api/perf/scenarios/PERF-001/run', { method: 'POST', body: JSON.stringify({}) })
expect(perfRun.status === 200, `压测执行失败：${JSON.stringify(perfRun.body).slice(0, 300)}`)
expect(perfRun.body.run.kind === 'perf' && perfRun.body.run.perf.total > 0, '压测结果缺少统计')
expect(perfRun.body.result.rps > 0 && perfRun.body.run.status === 'passed', `压测统计异常：${JSON.stringify(perfRun.body.result)}`)
const perfBad = await api('/tp/api/perf/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '非回环', url: 'https://example.com', vus: 1, durationSec: 1 }),
})
expect(perfBad.status === 422, `非回环压测地址应被拒绝，实际 ${perfBad.status}`)
const perfPatched = await api('/tp/api/perf/scenarios/PERF-001', { method: 'PATCH', body: JSON.stringify({ vus: 3 }) })
expect(perfPatched.status === 200 && perfPatched.body.item.vus === 3, '压测场景更新失败')
await api('/tp/api/perf/scenarios/PERF-001', { method: 'DELETE' })
expect((await api('/tp/api/perf/scenarios')).body.items.length === 0, '压测场景删除失败')
console.log(`- v1.6: 压测场景=PERF-001 执行=${perfRun.body.run.id} 总请求=${perfRun.body.result.total} RPS=${perfRun.body.result.rps} 非回环拒绝=yes`)

// v1.13：压测数据集 + 数据驱动压测 + 压测计划
const pdataCreated = await api('/tp/api/perf/datasets', {
  method: 'POST',
  body: JSON.stringify({ name: '搜索关键词', description: 'smoke', rows: [{ q: 'demo' }, { q: 'bad' }] }),
})
expect(pdataCreated.status === 201 && pdataCreated.body.item.id === 'PDATA-001', `压测数据集创建失败：${JSON.stringify(pdataCreated.body).slice(0, 200)}`)
const pdataList = await api('/tp/api/perf/datasets')
expect(pdataList.body.items.length === 1 && pdataList.body.items[0].rows.length === 2, '压测数据集列表/行数异常')
const pdataPatched = await api('/tp/api/perf/datasets/PDATA-001', { method: 'PATCH', body: JSON.stringify({ description: 'smoke2' }) })
expect(pdataPatched.status === 200 && pdataPatched.body.item.description === 'smoke2', '压测数据集更新失败')
const p13DataScenario = await api('/tp/api/perf/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '数据驱动搜索', url: 'http://127.0.0.1:4173/api/search?q={{q}}', vus: 1, durationSec: 1, datasetId: 'PDATA-001' }),
})
expect(p13DataScenario.status === 201 && p13DataScenario.body.item.datasetId === 'PDATA-001', `数据驱动场景创建失败：${JSON.stringify(p13DataScenario.body).slice(0, 200)}`)
const p13DataRun = await api('/tp/api/perf/scenarios/PERF-002/run', { method: 'POST', body: JSON.stringify({}) })
expect(p13DataRun.status === 200 && p13DataRun.body.result.datasetRows === 2 && p13DataRun.body.run.perf.datasetRows === 2, `数据驱动压测未按行轮换：${JSON.stringify(p13DataRun.body).slice(0, 300)}`)
const p13PlanNoCred = await api('/tp/api/perf/plans', {
  method: 'POST',
  body: JSON.stringify({ name: '无凭证禁启用', scenarioId: 'PERF-002', cron: '0 3 * * *', enabled: true }),
})
expect(p13PlanNoCred.status === 403 && p13PlanNoCred.body.code === 'L2_CREDENTIAL_REQUIRED', `perfplan 无凭证禁启用应 403：${JSON.stringify(p13PlanNoCred.body)}`)

const p13PlanCreated = await api('/tp/api/perf/plans', {
  method: 'POST',
  body: JSON.stringify({ name: '夜间基线', scenarioId: 'PERF-002', cron: '0 3 * * *', enabled: false }),
})
expect(p13PlanCreated.status === 201 && p13PlanCreated.body.item.id === 'PPLAN-001', `压测计划创建失败：${JSON.stringify(p13PlanCreated.body).slice(0, 200)}`)
const p13PlanAuth = await api('/tp/api/credentials/issue', {
  method: 'POST',
  body: JSON.stringify({ kind: 'l2_plan_auth', action: 'perf_plan_enable', targetId: 'PPLAN-001' }),
})
expect(p13PlanAuth.status === 201, `签发压测计划凭证失败：${JSON.stringify(p13PlanAuth.body)}`)
const p13PlanEnabled = await api('/tp/api/perf/plans/PPLAN-001', {
  method: 'PATCH',
  body: JSON.stringify({ enabled: true, authCredentialId: p13PlanAuth.body.credential.id }),
})
expect(p13PlanEnabled.status === 200 && p13PlanEnabled.body.item.enabled === true, `启用压测计划失败：${JSON.stringify(p13PlanEnabled.body)}`)
const p13PlanList = await api('/tp/api/perf/plans')
expect(p13PlanList.body.items.length === 1 && typeof p13PlanList.body.items[0].nextRunAt === 'string', '压测计划列表/下次执行时间异常')
const p13PlanBadCron = await api('/tp/api/perf/plans', { method: 'POST', body: JSON.stringify({ name: '坏 cron', scenarioId: 'PERF-002', cron: 'bad' }) })
expect(p13PlanBadCron.status === 422, `非法 cron 应 422，实际 ${p13PlanBadCron.status}`)
const p13PlanRun = await api('/tp/api/perf/plans/PPLAN-001/run', { method: 'POST', body: JSON.stringify({}) })
expect(p13PlanRun.status === 200 && p13PlanRun.body.item.lastRunId === p13PlanRun.body.run.id && p13PlanRun.body.result.datasetRows === 2, `压测计划立即执行失败：${JSON.stringify(p13PlanRun.body).slice(0, 300)}`)
const p13PlanAuth2 = await api('/tp/api/credentials/issue', {
  method: 'POST',
  body: JSON.stringify({ kind: 'l2_plan_auth', action: 'perf_plan_enable', targetId: 'PPLAN-001' }),
})
const p13PlanPatched = await api('/tp/api/perf/plans/PPLAN-001', { method: 'PATCH', body: JSON.stringify({ enabled: true, cron: '0 4 * * *', authCredentialId: p13PlanAuth2.body.credential.id }) })
expect(p13PlanPatched.status === 200 && p13PlanPatched.body.item.enabled === true, '压测计划更新失败')
const pdataBusy = await api('/tp/api/perf/datasets/PDATA-001', { method: 'DELETE' })
expect(pdataBusy.status === 409, `被引用数据集删除应 409，实际 ${pdataBusy.status}`)
const scenarioUnbind = await api('/tp/api/perf/scenarios/PERF-002', { method: 'PATCH', body: JSON.stringify({ datasetId: null }) })
expect(scenarioUnbind.status === 200 && scenarioUnbind.body.item.datasetId === null, '场景解绑数据集失败')
const pdataDeleted = await api('/tp/api/perf/datasets/PDATA-001', { method: 'DELETE' })
expect(pdataDeleted.status === 200, '压测数据集删除失败')
const p13PlanDeleted = await api('/tp/api/perf/plans/PPLAN-001', { method: 'DELETE' })
expect(p13PlanDeleted.status === 200, '压测计划删除失败')
await api('/tp/api/perf/scenarios/PERF-002', { method: 'DELETE' })
expect((await api('/tp/api/perf/scenarios')).body.items.length === 0, '压测场景清理失败')
console.log(`- v1.13: 数据集=PDATA-001 行=2 数据驱动行数=${p13DataRun.body.result.datasetRows} 计划=PPLAN-001 立即执行=${p13PlanRun.body.run.id} 引用保护=409`)

// #113：压测场景自定义请求头、请求体与环境变量注入
const p113Env = await api('/tp/api/environments', {
  method: 'POST',
  body: JSON.stringify({
    name: '压测鉴权环境',
    baseUrl: authBase,
    variables: [
      { key: 'token', value: 'smoke-token-113', secret: true },
      { key: 'productId', value: 'P-1', secret: false },
    ],
  }),
})
expect(p113Env.status === 201 && /^ENV-\d{3,}$/.test(p113Env.body.item.id), '#113 环境创建失败：' + JSON.stringify(p113Env.body).slice(0, 200))
const p113EnvId = p113Env.body.item.id
expect(p113Env.body.item.variables.find((item) => item.key === 'token').value === '', '#113 密钥变量不应明文返回')
const p113Created = await api('/tp/api/perf/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '鉴权下单压测',
    method: 'POST',
    url: authBase + '/api/cart/items',
    headers: { Authorization: 'Bearer {{token}}', 'Content-Type': 'application/json' },
    body: '{"product_id": "{{productId}}"}',
    environmentId: p113EnvId,
    vus: 2,
    durationSec: 1,
  }),
})
expect(p113Created.status === 201, '#113 场景创建失败：' + JSON.stringify(p113Created.body).slice(0, 300))
const p113ScenarioId = p113Created.body.item.id
expect(p113Created.body.item.headers.Authorization === 'Bearer {{token}}' && p113Created.body.item.environmentId === p113EnvId, '#113 场景未保存请求头/变量环境')
const p113Run = await api('/tp/api/perf/scenarios/' + p113ScenarioId + '/run', { method: 'POST', body: JSON.stringify({}) })
expect(p113Run.status === 200, '#113 鉴权压测执行失败：' + JSON.stringify(p113Run.body).slice(0, 400))
expect(p113Run.body.run.status === 'passed' && p113Run.body.result.success > 0, '#113 鉴权压测应通过：' + JSON.stringify(p113Run.body.result).slice(0, 300))
expect((p113Run.body.result.injectedHeaders ?? []).includes('Authorization'), '#113 报告应记录注入的请求头名称')
expect(p113Run.body.run.environmentId === p113EnvId, '#113 运行记录应关联变量环境')
expect(p113Run.body.run.request.headers.Authorization === '***', '#113 运行记录请求头应脱敏：' + JSON.stringify(p113Run.body.run.request.headers))
expect(authHits > 0 && authLastBody.includes('P-1'), '#113 目标服务未收到解析后的请求体')
const p113RunDetail = await api('/tp/api/runs/' + p113Run.body.run.id)
expect(JSON.stringify(p113RunDetail.body).includes('smoke-token-113') === false, '#113 运行详情不应出现明文密钥')
const p113ScenarioDetail = await api('/tp/api/perf/scenarios/' + p113ScenarioId)
expect(p113ScenarioDetail.body.item.headers.Authorization === 'Bearer {{token}}', '#113 场景读取应保留变量占位符')
const p113BadCases = [
  { label: 'GET 带请求体', payload: { method: 'GET', url: authBase + '/health', body: '{"a":1}' } },
  { label: '非法 JSON 请求体', payload: { method: 'POST', url: authBase + '/api/cart/items', headers: { 'Content-Type': 'application/json' }, body: 'not-json' } },
  { label: '明文鉴权头', payload: { method: 'GET', url: authBase + '/health', headers: { Authorization: 'Bearer literal' } } },
  { label: '非法请求头名', payload: { method: 'GET', url: authBase + '/health', headers: { 'Bad Header': 'x' } } },
  { label: '环境不存在', payload: { method: 'GET', url: authBase + '/health', environmentId: 'ENV-999' } },
]
for (const p113Bad of p113BadCases) {
  const p113Rejected = await api('/tp/api/perf/scenarios', { method: 'POST', body: JSON.stringify({ name: '非法场景', vus: 1, durationSec: 1, ...p113Bad.payload }) })
  expect(p113Rejected.status === 422, '#113 非法场景（' + p113Bad.label + '）应 422，实际 ' + p113Rejected.status + '：' + JSON.stringify(p113Rejected.body).slice(0, 200))
}
const p113Unbound = await api('/tp/api/perf/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '未绑定变量环境', method: 'GET', url: authBase + '/api/cart/{{token}}', vus: 1, durationSec: 1 }),
})
expect(p113Unbound.status === 201, '#113 未绑定变量环境场景应可创建：' + JSON.stringify(p113Unbound.body).slice(0, 200))
const p113UnboundRun = await api('/tp/api/perf/scenarios/' + p113Unbound.body.item.id + '/run', { method: 'POST', body: JSON.stringify({}) })
expect(p113UnboundRun.status === 422 && JSON.stringify(p113UnboundRun.body).includes('变量未解析'), '#113 未解析占位符应 422：' + JSON.stringify(p113UnboundRun.body).slice(0, 200))
await api('/tp/api/perf/scenarios/' + p113Unbound.body.item.id, { method: 'DELETE' })
await api('/tp/api/perf/scenarios/' + p113ScenarioId, { method: 'DELETE' })
await api('/tp/api/environments/' + p113EnvId, { method: 'DELETE' })
expect((await api('/tp/api/perf/scenarios')).body.items.length === 0, '#113 压测场景清理失败')
console.log('- #113: 变量环境=' + p113EnvId + ' 鉴权压测=' + p113Run.body.run.status + ' 请求头=' + (p113Run.body.result.injectedHeaders || []).join('、') + ' 脱敏=ok 非法输入=422')


const ledger = await api('/tp/api/defects/export')
expect(ledger.status === 200 && ledger.body.count >= 1, '缺陷台账导出失败')
expect(ledger.body.content.includes('| BUG-001 |'), '缺陷台账缺少 BUG-001 行')
expect(ledger.body.content.includes('## 明细'), '缺陷台账缺少明细段')
const legacyNumberedDefect = await api('/tp/api/defects', {
  method: 'POST',
  body: JSON.stringify({ title: '台账步骤编号冒烟', severity: 'minor', steps: ['1. 打开接口详情', '2. 点击执行'] }),
})
expect(legacyNumberedDefect.status === 201, `带编号步骤缺陷创建失败：${JSON.stringify(legacyNumberedDefect.body)}`)
const ledgerRenumbered = await api('/tp/api/defects/export')
expect(
  ledgerRenumbered.body.content.includes('1. 打开接口详情') &&
    !ledgerRenumbered.body.content.includes('1. 1. 打开接口详情'),
  `缺陷台账步骤编号重复：${ledgerRenumbered.body.content.slice(0, 400)}`,
)
console.log(`- v1.6: 缺陷台账导出=${ledger.body.count} 条`)

// v1.7：APP 设备登记 + 脚本资产
const deviceCreated = await api('/tp/api/devices', { method: 'POST', body: JSON.stringify({ name: 'Pixel 模拟器', serial: 'emulator-5554', note: 'smoke' }) })
expect(deviceCreated.status === 201 && deviceCreated.body.item.id === 'DEV-001', `设备创建失败：${JSON.stringify(deviceCreated.body).slice(0, 200)}`)
expect((await api('/tp/api/devices')).body.items.length === 1, '设备列表异常')
const devicePatched = await api('/tp/api/devices/DEV-001', { method: 'PATCH', body: JSON.stringify({ status: 'online' }) })
expect(devicePatched.status === 200 && devicePatched.body.item.status === 'online', '设备状态更新失败')
const detected = await api('/tp/api/devices/detect')
expect(detected.status === 200, 'adb 探测接口异常：' + JSON.stringify(detected.body).slice(0, 200))
expect((detected.body.devices ?? []).every((item) => item.source === 'emulator' || item.source === 'physical'), '#111 adb 探测结果应标注设备来源')
if (detected.body.adb.available) {
  expect(typeof detected.body.adb.path === 'string' && detected.body.adb.path.length > 0, 'adb 可用时应返回可执行文件路径')
} else {
  expect(typeof detected.body.hint === 'string' && detected.body.hint.includes('未找到 adb'), 'adb 不可用时应给出安装提示')
}
const appCreated = await api('/tp/api/appscripts', { method: 'POST', body: JSON.stringify({ name: '登录流程', platform: 'android', source: 'await driver.$("~login").click()' }) })
expect(appCreated.status === 201 && appCreated.body.item.id === 'APP-001', `APP 脚本创建失败：${JSON.stringify(appCreated.body).slice(0, 200)}`)
const appPatched = await api('/tp/api/appscripts/APP-001', { method: 'PATCH', body: JSON.stringify({ description: 'smoke 更新' }) })
expect(appPatched.status === 200 && appPatched.body.item.description === 'smoke 更新', 'APP 脚本更新失败')
await api('/tp/api/appscripts/APP-001', { method: 'DELETE' })
expect((await api('/tp/api/appscripts')).body.items.length === 0, 'APP 脚本删除失败')
await api('/tp/api/devices/DEV-001', { method: 'DELETE' })
expect((await api('/tp/api/devices')).body.items.length === 0, '设备删除失败')
console.log(`- v1.7: 设备=DEV-001 adb可用=${detected.body.adb.available ? 'yes' : 'no'} 脚本=APP-001 更新/删除=ok`)

// #108：Android 工具链探测与 SDK 引导安装
const androidToolchain = await api('/tp/api/android/toolchain')
expect(androidToolchain.status === 200 && androidToolchain.body.toolchain, '#108 工具链探测失败：' + JSON.stringify(androidToolchain.body).slice(0, 300))
const androidInfo = androidToolchain.body.toolchain
expect(typeof androidInfo.platform === 'string' && typeof androidInfo.arch === 'string', '#108 工具链平台信息缺失')
expect(androidInfo.java && typeof androidInfo.java.compatible === 'boolean' && Array.isArray(androidInfo.javaCandidates), '#108 JDK 探测结构异常')
expect(androidInfo.sdk && typeof androidInfo.sdk.root === 'string' && androidInfo.sdk.root.length > 0 && typeof androidInfo.sdk.managed === 'boolean', '#108 SDK 探测结构异常')
expect(Array.isArray(androidInfo.hints) && typeof androidInfo.scrcpy?.available === 'boolean', '#108 工具链提示或投屏探测结构异常')
const licenseRejected = await api('/tp/api/android/sdk/bootstrap', { method: 'POST', body: JSON.stringify({}) })
expect(licenseRejected.status === 422 && JSON.stringify(licenseRejected.body).includes('许可'), '#108 未确认许可应 422：' + JSON.stringify(licenseRejected.body).slice(0, 200))
const relativeJava = await api('/tp/api/android/sdk/bootstrap', { method: 'POST', body: JSON.stringify({ acceptLicense: true, javaPath: 'relative/java' }) })
expect(relativeJava.status === 422 && JSON.stringify(relativeJava.body).includes('绝对路径'), '#108 相对 JDK 路径应 422：' + JSON.stringify(relativeJava.body).slice(0, 200))
const badJava = await api('/tp/api/android/sdk/bootstrap', { method: 'POST', body: JSON.stringify({ acceptLicense: true, javaPath: '/nonexistent/bin/java' }) })
expect(badJava.status === 422, '#108 不在探测结果的 JDK 应 422，实际 ' + badJava.status)
const missingJob = await api('/tp/api/android/jobs/AJOB-NOPE')
expect(missingJob.status === 404, '#108 未知安装任务应 404，实际 ' + missingJob.status)
console.log('- #108: 平台=' + androidInfo.platform + '/' + androidInfo.arch + ' Java=' + (androidInfo.java.available ? androidInfo.java.version + '(' + (androidInfo.java.compatible ? '兼容' : '过低') + ')' : '缺失') + ' SDK来源=' + androidInfo.sdk.source + ' 许可未确认=422 非法路径=422')

// #109：Android 系统镜像目录（稳定渠道）与下载/删除
const androidImages = await api('/tp/api/android/images')
expect(androidImages.status === 200 && androidImages.body.images, '#109 系统镜像目录读取失败：' + JSON.stringify(androidImages.body).slice(0, 300))
const imageCatalog = androidImages.body.images
expect(typeof imageCatalog.sdkReady === 'boolean' && typeof imageCatalog.abi === 'string' && typeof imageCatalog.platform === 'string', '#109 镜像目录结构异常')
expect(Array.isArray(imageCatalog.installed) && Array.isArray(imageCatalog.available) && Array.isArray(imageCatalog.hints), '#109 镜像列表结构异常')
expect(imageCatalog.disk && typeof imageCatalog.disk.path === 'string', '#109 镜像目录缺少磁盘信息')
if (imageCatalog.sdkReady) {
  const allImages = imageCatalog.installed.concat(imageCatalog.available)
  expect(
    allImages.every(
      (item) =>
        typeof item.id === 'string'
        && /^system-images;android-\d+;[a-z_]+;(arm64-v8a|x86_64)$/.test(item.id)
        && item.abi === imageCatalog.abi
        && typeof item.installed === 'boolean'
        && typeof item.displayName === 'string',
    ),
    '#109 镜像条目字段异常：' + JSON.stringify(allImages[0] ?? null).slice(0, 200),
  )
} else {
  expect(imageCatalog.hints.length > 0, '#109 未就绪 SDK 应给出引导提示')
}
const badImageInstall = await api('/tp/api/android/images/not-a-real-image/install', { method: 'POST' })
expect(badImageInstall.status === 422, '#109 非法镜像标识安装应 422，实际 ' + badImageInstall.status)
const badImageRemove = await api('/tp/api/android/images/not-a-real-image', { method: 'DELETE' })
expect(badImageRemove.status === 422, '#109 非法镜像标识删除应 422，实际 ' + badImageRemove.status)
const missingImageRemove = await api('/tp/api/android/images/' + encodeURIComponent('system-images;android-30;default;' + imageCatalog.abi), { method: 'DELETE' })
// 无 SDK 时宿主先返回 409（未安装 Android 运行环境），SDK 就绪时才检查镜像不存在并返回 404。
const expectedMissingImageRemoveStatus = imageCatalog.sdkReady ? 404 : 409
expect(
  missingImageRemove.status === expectedMissingImageRemoveStatus,
  `#109 未安装镜像删除应 ${expectedMissingImageRemoveStatus}，实际 ${missingImageRemove.status}`,
)
// AVD 引用保护：伪造 ~/.android/avd 下的设备配置指向该镜像，删除时必须 409 并列出设备名。
const avdHomeBackup = process.env.ANDROID_AVD_HOME
const fakeAvdHome = join(tmpdir(), `dsh-tp-smoke-avd-${process.pid}`)
mkdirSync(join(fakeAvdHome, 'smoke-avd.avd'), { recursive: true })
writeFileSync(join(fakeAvdHome, 'smoke-avd.avd', 'config.ini'), 'image.sysdir.1=system-images;android-34;google_apis;arm64-v8a/\n')
process.env.ANDROID_AVD_HOME = fakeAvdHome
try {
  const referencedRemove = await api('/tp/api/android/images/' + encodeURIComponent('system-images;android-34;google_apis;arm64-v8a'), { method: 'DELETE' })
  expect(referencedRemove.status === 409 && JSON.stringify(referencedRemove.body).includes('smoke-avd'), '#109 被 AVD 引用的镜像删除应 409 并列出设备名：' + referencedRemove.status + ' ' + JSON.stringify(referencedRemove.body).slice(0, 200))
} finally {
  if (avdHomeBackup === undefined) delete process.env.ANDROID_AVD_HOME
  else process.env.ANDROID_AVD_HOME = avdHomeBackup
  rmSync(fakeAvdHome, { recursive: true, force: true })
}
console.log('- #109: 镜像目录=' + (imageCatalog.sdkReady ? '就绪(' + imageCatalog.installed.length + ' 已安装/' + imageCatalog.available.length + ' 可下载)' : '未就绪') + ' abi=' + imageCatalog.abi + ' 非法ID=422 未安装=404 AVD引用=409')

// #110：Android 虚拟设备（AVD）创建 / 改名 / 删除 / 默认选择与来源识别
const avdsList = await api('/tp/api/android/avds')
expect(avdsList.status === 200 && avdsList.body.avds, '#110 虚拟设备列表读取失败：' + JSON.stringify(avdsList.body).slice(0, 300))
const avdCatalog = avdsList.body.avds
expect(typeof avdCatalog.sdkReady === 'boolean' && Array.isArray(avdCatalog.avds) && Array.isArray(avdCatalog.hints), '#110 虚拟设备列表结构异常')
expect(typeof avdCatalog.avdHome === 'string' && 'defaultAvd' in avdCatalog, '#110 虚拟设备列表缺少 avdHome/defaultAvd')
expect(
  avdCatalog.avds.every(
    (item) => typeof item.name === 'string'
      && typeof item.path === 'string'
      && (item.source === 'plugin' || item.source === 'android-studio')
      && typeof item.running === 'boolean',
  ),
  '#110 虚拟设备条目字段异常：' + JSON.stringify(avdCatalog.avds[0] ?? null).slice(0, 300),
)
const androidProfiles = await api('/tp/api/android/device-profiles')
expect(androidProfiles.status === 200 && Array.isArray(androidProfiles.body.profiles), '#110 机型档案读取失败：' + JSON.stringify(androidProfiles.body).slice(0, 200))
const badAvdCreate = await api('/tp/api/android/avds', { method: 'POST', body: JSON.stringify({ name: 'bad/name', imageId: 'system-images;android-34;default;arm64-v8a', deviceProfile: 'medium_phone', ramMb: 4096, diskGb: 4 }) })
expect(badAvdCreate.status === 422, '#110 非法虚拟设备名称应 422，实际 ' + badAvdCreate.status)
const missingAvdRename = await api('/tp/api/android/avds/NO_SUCH_AVD', { method: 'PATCH', body: JSON.stringify({ name: 'NOPE_AVD' }) })
// #116：宿主先判断 SDK 就绪（409）再查设备是否存在（404）；无 SDK 的 CI runner 上应接受 409。
const expectedMissingAvdRenameStatus = avdCatalog.sdkReady ? 404 : 409
expect(
  missingAvdRename.status === expectedMissingAvdRenameStatus,
  '#110 不存在的虚拟设备改名应 ' + expectedMissingAvdRenameStatus + '（SDK' + (avdCatalog.sdkReady ? '就绪' : '未就绪') + '），实际 ' + missingAvdRename.status,
)
if (avdCatalog.sdkReady && imageCatalog.installed.length > 0 && androidProfiles.body.profiles.length > 0) {
  const smokeAvdName = 'smoke_avd_' + process.pid
  const smokeAvdImage = imageCatalog.installed[0].id
  const smokeAvdProfile = androidProfiles.body.profiles[0].id
  const createdAvd = await api('/tp/api/android/avds', { method: 'POST', body: JSON.stringify({ name: smokeAvdName, imageId: smokeAvdImage, deviceProfile: smokeAvdProfile, ramMb: 4096, diskGb: 4 }) })
  expect(createdAvd.status === 201 && createdAvd.body.avd && createdAvd.body.avd.name === smokeAvdName, '#110 创建虚拟设备失败：' + createdAvd.status + ' ' + JSON.stringify(createdAvd.body).slice(0, 300))
  expect(createdAvd.body.avd.source === 'plugin' && createdAvd.body.avd.ramMb === 4096 && createdAvd.body.avd.diskGb === 4, '#110 创建结果参数异常：' + JSON.stringify(createdAvd.body.avd).slice(0, 300))
  const afterCreate = await api('/tp/api/android/avds')
  expect(afterCreate.body.avds.avds.some((item) => item.name === smokeAvdName), '#110 创建后列表未包含新虚拟设备')
  const duplicatedAvd = await api('/tp/api/android/avds', { method: 'POST', body: JSON.stringify({ name: smokeAvdName, imageId: smokeAvdImage, deviceProfile: smokeAvdProfile, ramMb: 2048, diskGb: 2 }) })
  expect(duplicatedAvd.status === 422, '#110 重名虚拟设备应 422，实际 ' + duplicatedAvd.status)
  const renamedAvd = await api('/tp/api/android/avds/' + encodeURIComponent(smokeAvdName), { method: 'PATCH', body: JSON.stringify({ name: smokeAvdName + '_r' }) })
  expect(renamedAvd.status === 200 && renamedAvd.body.avd.name === smokeAvdName + '_r', '#110 虚拟设备改名失败：' + renamedAvd.status + ' ' + JSON.stringify(renamedAvd.body).slice(0, 300))
  const defaultSet = await api('/tp/api/android/avds/' + encodeURIComponent(smokeAvdName + '_r') + '/default', { method: 'POST' })
  expect(defaultSet.status === 200 && defaultSet.body.defaultAvd === smokeAvdName + '_r', '#110 设置默认虚拟设备失败：' + defaultSet.status)
  const afterDefault = await api('/tp/api/android/avds')
  expect(afterDefault.body.avds.avds.find((item) => item.name === smokeAvdName + '_r').isDefault === true, '#110 默认虚拟设备未在列表中标记')
  const removedAvd = await api('/tp/api/android/avds/' + encodeURIComponent(smokeAvdName + '_r'), { method: 'DELETE' })
  expect(removedAvd.status === 200 && removedAvd.body.result.removed === true, '#110 删除虚拟设备失败：' + removedAvd.status + ' ' + JSON.stringify(removedAvd.body).slice(0, 300))
  const afterRemove = await api('/tp/api/android/avds')
  expect(!afterRemove.body.avds.avds.some((item) => item.name === smokeAvdName + '_r'), '#110 删除后列表仍包含虚拟设备')
  console.log('- #110: 列表结构=ok 机型档案=' + androidProfiles.body.profiles.length + ' 非法名=422 不存在=' + expectedMissingAvdRenameStatus + ' 重名=422 创建/改名/默认/删除=ok')
} else {
  console.log('- #110: 列表结构=ok 机型档案=' + androidProfiles.body.profiles.length + ' 非法名=422 不存在=' + expectedMissingAvdRenameStatus + '（无已安装镜像，跳过真实 CRUD）')
}

// #111：Android 模拟器启动 / 停止 / 会话
const sessionsList = await api('/tp/api/android/sessions')
expect(sessionsList.status === 200 && Array.isArray(sessionsList.body.sessions), '#111 模拟器会话列表读取失败：' + JSON.stringify(sessionsList.body).slice(0, 300))
expect(
  sessionsList.body.sessions.every(
    (item) => typeof item.name === 'string'
      && 'serial' in item
      && (item.logPath === null || typeof item.logPath === 'string')
      && (item.state === 'booting' || item.state === 'online' || item.state === 'offline' || item.state === 'orphan'),
  ),
  '#111 模拟器会话条目字段异常：' + JSON.stringify(sessionsList.body.sessions[0] ?? null).slice(0, 300),
)
const badSessionStart = await api('/tp/api/android/avds/NO_SUCH_AVD/start', { method: 'POST' })
expect(badSessionStart.status === 422, '#111 启动不存在的虚拟设备应 422，实际 ' + badSessionStart.status)
const badSessionStop = await api('/tp/api/android/avds/NO_SUCH_AVD/stop', { method: 'POST' })
expect(badSessionStop.status === 404, '#111 停止不存在的虚拟设备应 404，实际 ' + badSessionStop.status)
const missingSessionJob = await api('/tp/api/android/jobs/ASESS-NOPE')
expect(missingSessionJob.status === 404, '#111 未知模拟器任务应 404，实际 ' + missingSessionJob.status)
let idleStopChecked = false
const idleAvd = avdCatalog.avds.find((item) => !item.running && !sessionsList.body.sessions.some((session) => session.name === item.name))
if (idleAvd && avdCatalog.sdkReady) {
  const idleStop = await api('/tp/api/android/avds/' + encodeURIComponent(idleAvd.name) + '/stop', { method: 'POST' })
  expect(idleStop.status === 409, '#111 停止未运行的虚拟设备应 409，实际 ' + idleStop.status)
  idleStopChecked = true
}
console.log('- #111: 会话列表=ok 未知AVD启动=422 停止=404 未知任务=404' + (idleStopChecked ? ' 未运行停止=409' : ''))

// #43：Android 设备投屏、触控与截图契约（adb 缺失或设备未连接时应返回可轮询空态，不伪造画面）
const screenMissingSerial = await api('/tp/api/android/screen')
expect(screenMissingSerial.status === 422, '#43 画面接口缺少 serial 应 422，实际 ' + screenMissingSerial.status)
const screenBadSerial = await api('/tp/api/android/screen?serial=' + encodeURIComponent('bad/serial!'))
expect(screenBadSerial.status === 422, '#43 画面接口非法序列号应 422，实际 ' + screenBadSerial.status)
const screenUnknown = await api('/tp/api/android/screen?serial=emulator-99999')
expect(screenUnknown.status === 200 && screenUnknown.body.screen && screenUnknown.body.screen.available === false, '#43 未知设备画面应返回可轮询空态：' + screenUnknown.status + ' ' + JSON.stringify(screenUnknown.body).slice(0, 300))
expect(
  typeof screenUnknown.body.screen.reason === 'string'
    && screenUnknown.body.screen.reason.length > 0
    && screenUnknown.body.screen.serial === 'emulator-99999'
    && screenUnknown.body.screen.source === 'emulator',
  '#43 空态缺少中文原因或字段异常：' + JSON.stringify(screenUnknown.body.screen).slice(0, 300),
)
const inputMissingSerial = await api('/tp/api/android/input', { method: 'POST', body: JSON.stringify({ action: 'tap', x: 1, y: 1 }) })
expect(inputMissingSerial.status === 422, '#43 输入接口缺少 serial 应 422，实际 ' + inputMissingSerial.status)
const inputBadAction = await api('/tp/api/android/input', { method: 'POST', body: JSON.stringify({ serial: 'emulator-99999', action: 'explode' }) })
expect(inputBadAction.status === 422, '#43 不支持的输入操作应 422，实际 ' + inputBadAction.status)
const screenshotUnknown = await api('/tp/api/android/screenshot', { method: 'POST', body: JSON.stringify({ serial: 'emulator-99999' }) })
expect(screenshotUnknown.status === 409, '#43 未知设备截图应 409，实际 ' + screenshotUnknown.status)
const screenshotMissingSerial = await api('/tp/api/android/screenshot', { method: 'POST', body: JSON.stringify({}) })
expect(screenshotMissingSerial.status === 422, '#43 截图接口缺少 serial 应 422，实际 ' + screenshotMissingSerial.status)
console.log('- #43: 画面缺参/非法序列号=422 未知设备空态=200 输入缺参/非法动作=422 截图未知设备=409 缺参=422')

// #150：scrcpy 高帧率投屏流状态探测、参数校验与无依赖/离线降级单测
const streamStatus = await api('/tp/api/android/stream/status')
expect(
  streamStatus.status === 200 &&
    streamStatus.body.ok === true &&
    typeof streamStatus.body.available === 'boolean' &&
    streamStatus.body.scrcpy &&
    typeof streamStatus.body.scrcpy.available === 'boolean' &&
    (streamStatus.body.reason === null || typeof streamStatus.body.reason === 'string'),
  `#150 投屏流能力探测返回异常：${streamStatus.status} ${JSON.stringify(streamStatus.body).slice(0, 300)}`,
)
const streamMissingSerial = await api('/tp/api/android/stream')
expect(streamMissingSerial.status === 422, `#150 投屏流缺 serial 应 422，实际 ${streamMissingSerial.status}`)
const streamBadSerial = await api('/tp/api/android/stream?serial=' + encodeURIComponent('bad/serial!'))
expect(streamBadSerial.status === 422, `#150 投屏流非法 serial 应 422，实际 ${streamBadSerial.status}`)
const streamOffline = await api('/tp/api/android/stream?serial=emulator-99999')
expect(
  (streamOffline.status === 409 || streamOffline.status === 503) &&
    streamOffline.body.ok === false &&
    typeof streamOffline.body.error === 'string' &&
    streamOffline.body.error.length > 0,
  `#150 投屏流离线/缺依赖应返回 409/503 与中文原因，实际 ${streamOffline.status} ${JSON.stringify(streamOffline.body).slice(0, 300)}`,
)
{
  const { build } = await import('esbuild')
  const streamBundle = await build({
    entryPoints: [new URL('../src/host/android/stream.ts', import.meta.url).pathname],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  })
  const { createAndroidStreamService } = await import(
    `data:text/javascript;base64,${Buffer.from(streamBundle.outputFiles[0].text).toString('base64')}`
  )
  const fallbackSvc = createAndroidStreamService({
    probe: async () => ({
      sdk: { adb: '/usr/bin/adb', root: '/tmp/sdk' },
      scrcpy: { available: false, path: null },
    }),
  })
  const fallbackCap = await fallbackSvc.capability()
  expect(
    fallbackCap.available === false &&
      typeof fallbackCap.reason === 'string' &&
      fallbackCap.reason.includes('adb 轮询'),
    `#150 缺 scrcpy 时 capability 应降级提示 adb 轮询：${JSON.stringify(fallbackCap)}`,
  )
  let mockStatus = 0
  let mockBody = ''
  const mockRes = {
    set statusCode(v) { mockStatus = v },
    get statusCode() { return mockStatus },
    setHeader() {},
    end(chunk) { mockBody = String(chunk ?? '') },
  }
  await fallbackSvc.stream('emulator-5554', { on() {} }, mockRes)
  const parsedFallback = JSON.parse(mockBody || '{}')
  expect(
    mockStatus === 503 && parsedFallback.ok === false && String(parsedFallback.error ?? '').includes('adb 轮询'),
    `#150 缺 scrcpy 时 stream 应返回 503 降级原因：${mockStatus} ${mockBody}`,
  )
  const noAdbSvc = createAndroidStreamService({
    probe: async () => ({
      sdk: { adb: null, root: null },
      scrcpy: { available: false, path: null },
    }),
  })
  const noAdbCap = await noAdbSvc.capability()
  expect(
    noAdbCap.available === false && String(noAdbCap.reason ?? '').includes('adb'),
    `#150 缺 adb 时 capability 应提示缺少 adb：${JSON.stringify(noAdbCap)}`,
  )
}
console.log(`- #150: stream/status=200(available=${streamStatus.body.available}) 缺参/非法=422 离线/降级=${streamOffline.status} 缺scrcpy/adb单测=503/降级ok`)

// #147：APK 拖拽上传超 1 MB 载荷回归（突破默认 1 MB readJson 上限，直达业务校验而非 413）
{
  const over1MbBase64 = Buffer.alloc(1_200_000, 0x41).toString('base64')
  const nonApkLarge = await api('/tp/api/android/apps/install', {
    method: 'POST',
    body: JSON.stringify({ serial: 'emulator-5554', fileName: 'oversize-147.txt', base64: over1MbBase64 }),
  })
  expect(
    nonApkLarge.status === 422 && String(nonApkLarge.body?.error ?? '').includes('.apk'),
    `#147 超 1 MB 非 .apk 上传应由业务层返回 422 而非 413，实际 ${nonApkLarge.status} ${JSON.stringify(nonApkLarge.body).slice(0, 200)}`,
  )
  const apkLargeOffline = await api('/tp/api/android/apps/install', {
    method: 'POST',
    body: JSON.stringify({ serial: 'emulator-59999', fileName: 'large-147.apk', base64: over1MbBase64 }),
  })
  const noAdb422 = apkLargeOffline.status === 422 && String(apkLargeOffline.body?.error ?? '').includes('未找到 adb')
  expect(
    apkLargeOffline.status !== 413 && (apkLargeOffline.status === 409 || apkLargeOffline.status === 503 || noAdb422),
    `#147 超 1 MB .apk 上传不应被 1 MB 上限 413 拦截，应返回 409/503 或无 adb 的 422，实际 ${apkLargeOffline.status} ${JSON.stringify(apkLargeOffline.body).slice(0, 200)}`,
  )
  const nonHttpsUrl = await api('/tp/api/android/apps/install', {
    method: 'POST',
    body: JSON.stringify({ serial: 'emulator-5554', url: 'http://127.0.0.1:9999/demo.apk' }),
  })
  expect(
    nonHttpsUrl.status === 422 && String(nonHttpsUrl.body?.error ?? '').includes('https://'),
    `#147 非 https:// APK 下载地址应返回 422，实际 ${nonHttpsUrl.status} ${JSON.stringify(nonHttpsUrl.body).slice(0, 200)}`,
  )
  console.log(`- #147: >1MB Base64 上传穿透默认上限(nonApk=422, offline=${apkLargeOffline.status}) 非HTTPS=422 ok`)
}

// v1.14：APP 公共流程 + 串行套件（kind=app 资产编排，执行依赖 Appium 返回 422）
const aflowCreated = await api('/tp/api/appflows', {
  method: 'POST',
  body: JSON.stringify({ name: '登录并进入首页', description: 'smoke', content: '1. 打开 App\n2. 输入账号密码\n3. 点击登录' }),
})
expect(aflowCreated.status === 201 && aflowCreated.body.item.id === 'AFLOW-001', `APP 公共流程创建失败：${JSON.stringify(aflowCreated.body).slice(0, 200)}`)
const aflowList = await api('/tp/api/appflows')
expect(aflowList.body.items.length === 1 && aflowList.body.items[0].content.includes('点击登录'), 'APP 公共流程列表/内容异常')
const aflowPatched = await api('/tp/api/appflows/AFLOW-001', { method: 'PATCH', body: JSON.stringify({ description: 'smoke2' }) })
expect(aflowPatched.status === 200 && aflowPatched.body.item.description === 'smoke2', 'APP 公共流程更新失败')
const appSuiteScript = await api('/tp/api/appscripts', { method: 'POST', body: JSON.stringify({ name: '登录脚本', platform: 'android', source: '// smoke app script' }) })
expect(appSuiteScript.status === 201, `APP 套件脚本创建失败：${JSON.stringify(appSuiteScript.body).slice(0, 200)}`)
const appScriptId = appSuiteScript.body.item.id
const appSuiteCreated = await api('/tp/api/suites', {
  method: 'POST',
  body: JSON.stringify({ name: '登录串行套件', description: 'smoke', kind: 'app', appScriptIds: [appScriptId] }),
})
expect(appSuiteCreated.status === 201 && appSuiteCreated.body.item.kind === 'app' && appSuiteCreated.body.item.appScriptIds[0] === appScriptId, `APP 串行套件创建失败：${JSON.stringify(appSuiteCreated.body).slice(0, 300)}`)
const appSuitePatched = await api(`/tp/api/suites/${appSuiteCreated.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ description: 'smoke2' }) })
expect(appSuitePatched.status === 200 && appSuitePatched.body.item.description === 'smoke2', 'APP 串行套件更新失败')
const appSuiteBadScript = await api('/tp/api/suites', {
  method: 'POST',
  body: JSON.stringify({ name: '坏套件', kind: 'app', appScriptIds: ['APP-999'] }),
})
expect(appSuiteBadScript.status === 404, `引用不存在脚本应 404，实际 ${appSuiteBadScript.status}`)
const noProfileBlocked = await api(`/tp/api/appscripts/${appScriptId}/run`, {
  method: 'POST',
  body: JSON.stringify({ deviceId: 'emulator-5554', appiumUrl: 'http://127.0.0.1:47999' }),
})
expect(noProfileBlocked.status === 403 && noProfileBlocked.body.code === 'APP_PROFILE_REQUIRED', `无应用档案应阻断 APP 执行：${JSON.stringify(noProfileBlocked.body)}`)
const testAppProf = await api('/tp/api/app/profiles', {
  method: 'POST',
  body: JSON.stringify({ name: '冒烟测试档案', packageName: 'com.example.smoke', envTag: 'test' }),
})
expect(testAppProf.status === 201, `创建测试应用档案失败：${testAppProf.status}`)
const appSuiteRun = await api(`/tp/api/suites/${appSuiteCreated.body.item.id}/run`, { method: 'POST', body: JSON.stringify({ appiumUrl: 'http://127.0.0.1:47999' }) })
expect(appSuiteRun.status === 422 && String(appSuiteRun.body.error).includes('Appium'), `APP 套件执行应 422 并说明 Appium 依赖，实际 ${appSuiteRun.status}`)
const appSuiteList = await api('/tp/api/suites?kind=app')
expect(appSuiteList.body.items.length === 1 && appSuiteList.body.items[0].id === appSuiteCreated.body.item.id, 'APP 串行套件列表异常')
const overviewV14 = await api('/tp/api/overview')
expect(overviewV14.body.counts.appFlows === 1, `overview.appFlows 应为 1，实际 ${overviewV14.body.counts.appFlows}`)
const appFlowDeleted = await api('/tp/api/appflows/AFLOW-001', { method: 'DELETE' })
expect(appFlowDeleted.status === 200, 'APP 公共流程删除失败')
expect((await api('/tp/api/appflows')).body.items.length === 0, 'APP 公共流程清理失败')
console.log(`- v1.14: 公共流程=AFLOW-001 串行套件=${appSuiteCreated.body.item.id} 脚本=${appScriptId} 引用校验=404 执行=422(Appium)`)

// #165：Appium 状态查询 + APP 脚本/串行套件端到端执行（本机 W3C WebDriver 桩）
{
  const appiumStatus = await api('/tp/api/app/appium/status')
  expect(appiumStatus.status === 200 && Boolean(appiumStatus.body.status?.managedDir), 'Appium 状态查询失败')
  const { createServer } = await import('node:http')
  const mockWd = createServer((req, res) => {
    const urlPath = req.url || '/'
    res.setHeader('content-type', 'application/json')
    if (req.method === 'GET' && urlPath === '/status') {
      res.end(JSON.stringify({ value: { ready: true, message: 'mock appium ready' } }))
      return
    }
    if (req.method === 'POST' && urlPath === '/session') {
      res.end(JSON.stringify({ value: { sessionId: 'mock-session-1', capabilities: {} } }))
      return
    }
    if (req.method === 'POST' && urlPath.endsWith('/element')) {
      res.end(JSON.stringify({ value: { 'element-6066-11e4-a52e-4f735466cecf': 'el-1' } }))
      return
    }
    if (req.method === 'POST' && urlPath.endsWith('/click')) {
      res.end(JSON.stringify({ value: null }))
      return
    }
    if (req.method === 'GET' && urlPath.endsWith('/screenshot')) {
      // 1x1 PNG base64
      res.end(JSON.stringify({ value: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }))
      return
    }
    if (req.method === 'DELETE' && urlPath.startsWith('/session/')) {
      res.end(JSON.stringify({ value: null }))
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ value: { error: 'unknown command', message: urlPath } }))
  })
  await new Promise((resolveListen) => mockWd.listen(0, '127.0.0.1', resolveListen))
  const mockPort = mockWd.address().port
  const mockAppiumUrl = `http://127.0.0.1:${mockPort}`
  try {
    const devCreated = await api('/tp/api/devices', {
      method: 'POST',
      body: JSON.stringify({ name: 'Mock Android', platform: 'android', serial: 'emulator-5554', status: 'online' }),
    })
    expect(devCreated.status === 201, `登记模拟设备失败：${devCreated.status}`)
    await api(`/tp/api/appscripts/${appScriptId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        source: `export default async function ({ driver, step, assert }) {
  await step('点击登录', async () => { await driver.$('~login').click() })
  assert(true, 'ok')
}`,
      }),
    })
    const appRunRes = await api(`/tp/api/appscripts/${appScriptId}/run`, {
      method: 'POST',
      body: JSON.stringify({ deviceId: 'emulator-5554', appiumUrl: mockAppiumUrl, appProfileId: testAppProf.body.item.id }),
    })
    expect(appRunRes.status === 200 && appRunRes.body.run?.status === 'passed', `APP 脚本执行应通过，实际 ${appRunRes.status} ${JSON.stringify(appRunRes.body)}`)
    const pngArtifact = appRunRes.body.run.artifacts.find((a) => a.endsWith('final.png'))
    expect(appRunRes.body.run.kind === 'app' && Boolean(pngArtifact), 'APP 运行记录应包含截图证据')
    const shotRes = await fetch(`${base}/tp/api/artifacts/${appRunRes.body.run.id}/${pngArtifact}`, { headers: { 'x-tp-token': token } })
    expect(shotRes.status === 200, `APP 截图证据读取失败：${shotRes.status}`)
    const suiteRunRes = await api(`/tp/api/suites/${appSuiteCreated.body.item.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ deviceId: 'emulator-5554', appiumUrl: mockAppiumUrl }),
    })
    expect(suiteRunRes.status === 200 && suiteRunRes.body.results?.length === 1 && suiteRunRes.body.results[0].status === 'passed', `APP 串行套件执行失败：${JSON.stringify(suiteRunRes.body)}`)
    console.log(`- #165: Appium 状态=${appiumStatus.status} 单脚本=${appRunRes.body.run.id}(passed) 串行套件=${suiteRunRes.body.results[0].runId}`)
  } finally {
    await new Promise((resolveClose) => mockWd.close(resolveClose))
  }
}

// v1.15：服务器数据采集（Prometheus 兼容 HTTP 数据源，靶场 /metrics 桩）
const collectorCreate = await api('/tp/api/perf/collectors', {
  method: 'POST',
  body: JSON.stringify({ name: '本机靶场指标', description: 'smoke', baseUrl: 'http://127.0.0.1:4173/metrics' }),
})
expect(collectorCreate.status === 201 && /^PCOLL-\d{3,}$/.test(collectorCreate.body.item.id), `采集器创建失败：${JSON.stringify(collectorCreate.body).slice(0, 200)}`)
const collectorId = collectorCreate.body.item.id
const collectorList = await api('/tp/api/perf/collectors')
expect(collectorList.body.items.length === 1 && collectorList.body.items[0].id === collectorId, '采集器列表异常')
const collectorTest = await api(`/tp/api/perf/collectors/${collectorId}/test`, { method: 'POST' })
expect(collectorTest.status === 200 && collectorTest.body.ok === true && collectorTest.body.samples > 0 && collectorTest.body.series > 0, `采集器连接测试失败：${JSON.stringify(collectorTest.body).slice(0, 300)}`)
const collectorQuery = await api(`/tp/api/perf/collectors/${collectorId}/query`, {
  method: 'POST',
  body: JSON.stringify({ expr: 'network', rangeSeconds: 300, stepSeconds: 60 }),
})
expect(collectorQuery.status === 200 && collectorQuery.body.series.length > 0 && collectorQuery.body.stats.count > 0, `采集器查询失败：${JSON.stringify(collectorQuery.body).slice(0, 300)}`)
const collectorBadBase = await api('/tp/api/perf/collectors', {
  method: 'POST',
  body: JSON.stringify({ name: '外部地址', baseUrl: 'http://example.com/metrics' }),
})
expect(collectorBadBase.status === 422, `非白名单采集器地址应 422，实际 ${collectorBadBase.status}`)
const collectorPanel = await api(`/tp/api/perf/collectors/${collectorId}`, {
  method: 'PATCH',
  body: JSON.stringify({ panels: [{ id: 'PANEL-001', name: '网卡流量', expr: 'network', category: 'network', unit: 'MiB/s' }] }),
})
expect(collectorPanel.status === 200 && collectorPanel.body.item.panels.length === 1, '采集器面板保存失败')
const collectorDeleted = await api(`/tp/api/perf/collectors/${collectorId}`, { method: 'DELETE' })
expect(collectorDeleted.status === 200, '采集器删除失败')
expect((await api('/tp/api/perf/collectors')).body.items.length === 0, '采集器清理失败')
console.log(`- v1.15: 采集器=${collectorId} 连接测试=${collectorTest.body.samples} 采样点 查询序列=${collectorQuery.body.series.length} 非白名单=422 面板=PANEL-001`)

/* ---------- v1.8：依赖手工映射 / 批量状态 / newman 导入 / 节点流数据驱动 ---------- */
const manualMap = await api('/tp/api/dependencies/mappings', {
  method: 'POST',
  body: JSON.stringify({
    sourceInterfaceId: 'API-009',
    sourceField: 'data.items[].product_id',
    targetInterfaceId: 'API-010',
    targetParam: 'product_id',
    targetIn: 'path',
    note: '冒烟手工映射',
  }),
})
expect(manualMap.status === 201 && /^MAP-[A-Z0-9]{4,16}$/.test(manualMap.body.item.id), `手工映射创建失败：${JSON.stringify(manualMap.body)}`)
const depsManual = await api('/tp/api/dependencies')
expect(depsManual.body.stats.verifiedCount === 1, `手工映射计数错误：${JSON.stringify(depsManual.body.stats)}`)
expect(
  depsManual.body.mappings.some((item) => item.id === manualMap.body.item.id && item.status === 'manual'),
  '图谱中缺少手工映射',
)
const delMap = await api(`/tp/api/dependencies/mappings/${manualMap.body.item.id}`, { method: 'DELETE' })
expect(delMap.status === 200, '删除手工映射失败')
const depsAfterDelete = await api('/tp/api/dependencies')
expect(depsAfterDelete.body.stats.verifiedCount === 0, '删除手工映射后计数未恢复')

const bulkTp = await api('/tp/api/testpoints/bulk', {
  method: 'PATCH',
  body: JSON.stringify({ ids: [tp.body.item.id], status: 'confirmed' }),
})
expect(bulkTp.status === 200 && bulkTp.body.updated === 1, `批量确认测试点失败：${JSON.stringify(bulkTp.body)}`)
const bulkCase = await api('/tp/api/cases/bulk', {
  method: 'PATCH',
  body: JSON.stringify({ ids: [cs.body.item.id], status: 'published' }),
})
expect(bulkCase.status === 422, `非法批量状态应 422：${bulkCase.status}`)
const bulkCase2 = await api('/tp/api/cases/bulk', {
  method: 'PATCH',
  body: JSON.stringify({ ids: [cs.body.item.id], status: 'confirmed' }),
})
expect(bulkCase2.status === 200 && bulkCase2.body.updated === 1, '批量确认用例失败')

const newmanReport = {
  run: {
    executions: [
      {
        item: { name: '登录成功', request: { method: 'POST', url: { raw: 'http://127.0.0.1:4173/api/auth/login' } } },
        response: { code: 200, responseTime: 42 },
        assertions: [{ assertion: '状态码为 200' }],
      },
      {
        item: { name: '订单不存在', request: { method: 'POST', url: { raw: 'http://127.0.0.1:4173/api/orders' } } },
        response: { code: 404, responseTime: 30 },
        assertions: [{ assertion: '状态码为 200' }],
      },
    ],
  },
}
const newman = await api('/tp/api/newman/import', { method: 'POST', body: JSON.stringify({ fileName: 'newman.json', content: JSON.stringify(newmanReport) }) })
expect(newman.status === 200 && newman.body.imported === 2 && newman.body.skipped === 0, `newman 导入失败：${JSON.stringify(newman.body)}`)
const newmanBad = await api('/tp/api/newman/import', { method: 'POST', body: JSON.stringify({ content: 'not json' }) })
expect(newmanBad.status === 422, `newman 非法内容应 422：${newmanBad.status}`)
const newmanRuns = await api('/tp/api/runs?limit=50')
expect(
  newmanRuns.body.items.filter((item) => item.kind === 'debug' && item.request?.url?.includes('/api/auth/login') && item.status === 'passed').length >= 1,
  'newman 导入的运行未出现在运行中心',
)

const dataDrivenScenario = await api('/tp/api/scenarios/SCN-001/execute', {
  method: 'POST',
  body: JSON.stringify({
    environmentId: 'ENV-001',
    dataRows: [
      { name: '第一行', variables: {} },
      { name: '第二行', variables: {} },
    ],
  }),
})
expect(
  dataDrivenScenario.status === 200 && dataDrivenScenario.body.summary?.total === 2 && dataDrivenScenario.body.rows?.[0]?.runId,
  `节点流数据驱动失败：${JSON.stringify(dataDrivenScenario.body).slice(0, 300)}`,
)
console.log(`- v1.8b: 手工映射=ok 批量=TP/CASE newman=${newman.body.imported} 节点流数据行=${dataDrivenScenario.body.summary?.passed}/${dataDrivenScenario.body.summary?.total}`)

const assetsYaml = await api('/tp/api/assets/export?format=yaml')
expect(assetsYaml.status === 200 && assetsYaml.body.content.includes('projects:') && assetsYaml.body.content.includes('interfaces:'), '资产 YAML 导出失败')
expect(assetsYaml.body.filename.endsWith('.yaml'), '资产 YAML 文件名错误')
const assetsJson = await api('/tp/api/assets/export?format=json')
expect(assetsJson.status === 200 && JSON.parse(assetsJson.body.content).projects.length >= 1, '资产 JSON 导出失败')
const exportedAssets = JSON.parse(assetsJson.body.content)
const exportedCredentialAreas = JSON.stringify({
  interfaces: exportedAssets.interfaces.map((item) => ({ headers: item.headers, body: item.body })),
  environments: exportedAssets.environments.map((item) => item.variables),
  scenarios: exportedAssets.scenarios.map((item) => item.steps),
})
expect(
  !exportedCredentialAreas.includes('super-secret-token') &&
    !exportedCredentialAreas.includes('demo123') &&
    !exportedCredentialAreas.includes('sekret-123'),
  '资产导出不得包含接口/节点流请求与环境变量中的原始凭据',
)
expect(exportedCredentialAreas.includes('***'), '资产导出的凭据应替换为 *** 占位符')
console.log(`- v1.7: 资产导出=YAML/JSON ok`)

/* v1.8 Wave3：源码与版本、经验沉淀、覆盖率口径、审计、环境变量导入/轮换、缺陷指派 */

const sourceOverview = await api('/tp/api/source/overview')
expect(sourceOverview.status === 200 && sourceOverview.body.available === true && typeof sourceOverview.body.branch === 'string', `源码概览失败：${sourceOverview.status} ${JSON.stringify(sourceOverview.body)}`)
expect(Array.isArray(sourceOverview.body.commits) && sourceOverview.body.commits.length >= 1, '源码提交列表为空')
expect(typeof sourceOverview.body.sourceDir === 'string' && sourceOverview.body.sourceDir.length > 0, '源码概览未返回分析目录')

// #260：非 Git 目录时 /tp/api/source/overview 应返回 200 + available:false，不抛 503
const prevRepoDirEnv = process.env.TESTPILOT_REPO_DIR
process.env.TESTPILOT_REPO_DIR = tmpdir()
try {
  const nonGitOverview = await api('/tp/api/source/overview')
  expect(
    nonGitOverview.status === 200 && nonGitOverview.body.available === false && nonGitOverview.body.code === 'SOURCE_NOT_GIT',
    `#260 非 Git 工作区应返回 200 available:false：${nonGitOverview.status} ${JSON.stringify(nonGitOverview.body)}`,
  )
} finally {
  if (prevRepoDirEnv === undefined) delete process.env.TESTPILOT_REPO_DIR
  else process.env.TESTPILOT_REPO_DIR = prevRepoDirEnv
}

// 保存当前版本作为分析基线，并验证目录登记与非法目录校验（issue #30）
const sourceBaseline = await api('/tp/api/source/baseline', { method: 'POST' })
expect(sourceBaseline.status === 200 && /^[0-9a-f]{7,40}$/.test(sourceBaseline.body.baseline), `保存源码基线失败：${JSON.stringify(sourceBaseline.body)}`)
const sourceOverviewAfterBaseline = await api('/tp/api/source/overview')
expect(sourceOverviewAfterBaseline.body.baseline === sourceBaseline.body.baseline && String(sourceOverviewAfterBaseline.body.range).includes('..HEAD'), '源码概览未回显基线范围')
const sourceConfigBad = await api('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: '/tmp/testpilot-not-a-repo' }) })
expect(sourceConfigBad.status === 422, `非法源码目录应 422：${sourceConfigBad.status}`)
const sourceConfigOk = await api('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: process.cwd() }) })
expect(sourceConfigOk.status === 200 && sourceConfigOk.body.sourceDir === process.cwd(), `保存源码目录失败：${JSON.stringify(sourceConfigOk.body)}`)
const sourceConfigReset = await api('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: '' }) })
expect(sourceConfigReset.status === 200 && sourceConfigReset.body.sourceDir !== '', '清空源码目录后应回退到当前工作区/插件仓库')

// #30：选择历史源码版本时，分析必须读取该提交自己的 diff，而不是仍然分析 HEAD/已保存基线。
const sourceVersionRepo = join(artifactsDir, 'source-version-repo')
mkdirSync(sourceVersionRepo, { recursive: true })
const versionGit = (args) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd: sourceVersionRepo,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'TP Smoke', GIT_AUTHOR_EMAIL: 'tp-smoke@example.test', GIT_COMMITTER_NAME: 'TP Smoke', GIT_COMMITTER_EMAIL: 'tp-smoke@example.test' },
  }).trim()
versionGit(['init', '-q'])
versionGit(['checkout', '-q', '-b', 'fixture'])
writeFileSync(join(sourceVersionRepo, 'version-history.txt'), 'SOURCE_VERSION_30_ALPHA\n')
versionGit(['add', 'version-history.txt'])
versionGit(['commit', '-q', '-m', 'fixture: first version'])
const sourceVersionOne = versionGit(['rev-parse', 'HEAD'])
writeFileSync(join(sourceVersionRepo, 'version-history.txt'), 'SOURCE_VERSION_30_BETA\n')
versionGit(['add', 'version-history.txt'])
versionGit(['commit', '-q', '-m', 'fixture: second version'])
const sourceVersionTwo = versionGit(['rev-parse', 'HEAD'])
const sourceVersionConfig = await api('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: sourceVersionRepo }) })
expect(sourceVersionConfig.status === 200 && sourceVersionConfig.body.sourceDir === sourceVersionRepo, `#30 源码版本测试仓库登记失败：${JSON.stringify(sourceVersionConfig.body)}`)
const sourceVersionOverview = await api('/tp/api/source/overview')
expect(
  sourceVersionOverview.body.available === true &&
    sourceVersionOverview.body.commits.length === 2 &&
    String(sourceVersionOverview.body.commits[0].hash).startsWith(sourceVersionTwo.slice(0, 7)) &&
    String(sourceVersionOverview.body.commits[1].hash).startsWith(sourceVersionOne.slice(0, 7)),
  `#30 源码概览未返回可选择的历史提交：${JSON.stringify(sourceVersionOverview.body.commits)}`,
)
const sourceAnalyzeOld = await api('/tp/api/source/analyze', { method: 'POST', body: JSON.stringify({ commit: sourceVersionOne, hint: '冒烟：分析所选旧版本' }) })
const sourceAnalyzePromptText = (call) => String(call?.messages?.[0]?.content?.[0]?.text ?? '')
const sourceAnalyzeOldPrompt = sourceAnalyzePromptText(llmCalls[llmCalls.length - 1])
expect(
  sourceAnalyzeOld.status === 200 &&
    sourceAnalyzeOld.body.commit === sourceVersionOne &&
    sourceAnalyzeOld.body.range === `commit ${sourceVersionOne.slice(0, 8)}` &&
    sourceAnalyzeOldPrompt.includes(`SOURCE_VERSION_30_ALPHA`) &&
    !sourceAnalyzeOldPrompt.includes('SOURCE_VERSION_30_BETA') &&
    sourceAnalyzeOldPrompt.includes(sourceVersionOne.slice(0, 8)),
  `#30 选择旧提交分析时 diff 不是该版本：status=${sourceAnalyzeOld.status} body=${JSON.stringify(sourceAnalyzeOld.body).slice(0, 300)}`,
)
const sourceAnalyzeNew = await api('/tp/api/source/analyze', { method: 'POST', body: JSON.stringify({ commit: sourceVersionTwo.slice(0, 7) }) })
const sourceAnalyzeNewPrompt = sourceAnalyzePromptText(llmCalls[llmCalls.length - 1])
expect(
  sourceAnalyzeNew.status === 200 &&
    sourceAnalyzeNew.body.commit === sourceVersionTwo &&
    sourceAnalyzeNewPrompt.includes('SOURCE_VERSION_30_BETA') &&
    sourceAnalyzeNewPrompt.includes(sourceVersionTwo.slice(0, 8)) &&
    !sourceAnalyzeNewPrompt.includes('commit ' + sourceVersionOne.slice(0, 8)),
  `#30 选择新提交分析时 diff 未切换到所选版本：status=${sourceAnalyzeNew.status} body=${JSON.stringify(sourceAnalyzeNew.body).slice(0, 300)}`,
)
const sourceAnalyzeBadVersion = await api('/tp/api/source/analyze', { method: 'POST', body: JSON.stringify({ commit: 'deadbeef00000000000000000000000000000000' }) })
expect(
  sourceAnalyzeBadVersion.status === 422 && sourceAnalyzeBadVersion.body.code === 'INVALID_COMMIT',
  `#30 不存在的源码版本应 422 INVALID_COMMIT：${sourceAnalyzeBadVersion.status} ${JSON.stringify(sourceAnalyzeBadVersion.body)}`,
)
await api('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: '' }) })
console.log(`- #30: 业务分析可选择源码版本，旧/新提交分别只送入各自 diff ok (${sourceVersionOne.slice(0, 7)} / ${sourceVersionTwo.slice(0, 7)})`)

const expCreate = await api('/tp/api/experiences', { method: 'POST', body: JSON.stringify({ title: '登录用例设计经验', content: '先覆盖正常路径，再补边界与异常。', tags: ['登录', '用例设计'] }) })
expect(expCreate.status === 201 && expCreate.body.item.id === 'EXP-001', '经验沉淀创建失败')
const expList = await api('/tp/api/experiences')
expect(expList.status === 200 && expList.body.items.length === 1, '经验沉淀列表错误')
const expPatch = await api('/tp/api/experiences/EXP-001', { method: 'PATCH', body: JSON.stringify({ title: '登录用例设计经验（修订）' }) })
expect(expPatch.status === 200 && expPatch.body.item.title.includes('修订'), '经验沉淀更新失败')
const expGet = await api('/tp/api/experiences/EXP-001')
expect(expGet.status === 200 && expGet.body.item.tags.length === 2, '经验沉淀详情错误')
const expMissing = await api('/tp/api/experiences/EXP-999', { method: 'PATCH', body: JSON.stringify({ title: 'x' }) })
expect(expMissing.status === 404, '不存在的经验记录未返回 404')

const reqCoverage = await api('/tp/api/coverage/requirements')
expect(reqCoverage.status === 200 && reqCoverage.body.summary && Array.isArray(reqCoverage.body.modules), `需求覆盖口径接口错误：${reqCoverage.status} ${JSON.stringify(reqCoverage.body)}`)

const envImport = await api('/tp/api/environments/import', { method: 'POST', body: JSON.stringify({ environmentId: 'ENV-001', variables: [{ key: 'importedVar', value: 'v1' }] }) })
expect(envImport.status === 200 && envImport.body.item.variables.some((v) => v.key === 'importedVar'), '环境变量批量导入失败')
const envRotate = await api('/tp/api/environments/ENV-002/rotate-secret', { method: 'POST', body: JSON.stringify({ key: 'secretToken', value: 'rotated-secret' }) })
expect(envRotate.status === 200, `环境密钥轮换失败：${envRotate.status} ${JSON.stringify(envRotate.body)}`)

const auditList = await api('/tp/api/audit?limit=50')
expect(auditList.status === 200 && Array.isArray(auditList.body.items) && auditList.body.items.length >= 2, `审计日志接口错误：${auditList.status} ${JSON.stringify(auditList.body)}`)

const expDelete = await api('/tp/api/experiences/EXP-001', { method: 'DELETE' })
expect(expDelete.status === 200, '经验沉淀删除失败')

const bugAssigned = await api('/tp/api/defects', { method: 'POST', body: JSON.stringify({ title: '指派筛选用例', severity: 'minor', assignee: '张三' }) })
expect(bugAssigned.status === 201 && bugAssigned.body.item.assignee === '张三', '缺陷指派字段创建失败')
const bugByAssignee = await api('/tp/api/defects?assignee=%E5%BC%A0%E4%B8%89')
expect(bugByAssignee.status === 200 && bugByAssignee.body.items.length === 1, '按指派筛选缺陷失败')
const bugByNone = await api('/tp/api/defects?assignee=%E6%9D%8E%E5%9B%9B')
expect(bugByNone.status === 200 && bugByNone.body.items.length === 0, '按指派筛选缺陷未生效')
console.log(`- v1.8c: 源码提交=${sourceOverview.body.commits.length} 经验=EXP-001 需求覆盖=ok 审计=${auditList.body.items.length} 环境导入/轮换=ok 缺陷指派=ok`)

// 手工创建接口时也应接受并返回请求体。
const bodyCreated = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({ name: '请求体创建校验', method: 'POST', path: '/api/auth/login', body: '{"username":"demo"}' }),
})
expect(bodyCreated.status === 201 && bodyCreated.body.item.body === '{"username":"demo"}', `手工创建接口未保存请求体：${JSON.stringify(bodyCreated.body)}`)

// 无断言失败运行派生的缺陷应带真实状态码证据（不再写「无失败断言 / 断言未通过」）。
const noAssertIface = await api('/tp/api/interfaces', { method: 'POST', body: JSON.stringify({ name: '无断言 404', method: 'GET', path: '/tp/api/not-found' }) })
const noAssertRun = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ interfaceId: noAssertIface.body.item.id, environmentId: 'ENV-001' }) })
expect(
  noAssertRun.body.run.status === 'failed' && noAssertRun.body.run.assertions.length === 0,
  `无断言失败运行构造失败：${JSON.stringify(noAssertRun.body)}`,
)
const derivedDefect = await api('/tp/api/defects', { method: 'POST', body: JSON.stringify({ runId: noAssertRun.body.run.id }) })
expect(
  derivedDefect.status === 201 &&
    derivedDefect.body.item.expected === '接口返回 2xx 状态码' &&
    String(derivedDefect.body.item.actual).includes('HTTP 401') &&
    String(derivedDefect.body.item.actual).includes('error') &&
    derivedDefect.body.item.steps.some((step) => String(step).includes('401')) &&
    !derivedDefect.body.item.steps.some((step) => String(step).includes('断言')),
  `无断言运行派生缺陷内容错误：${JSON.stringify(derivedDefect.body.item)}`,
)

const removableDefect = await api('/tp/api/defects', { method: 'POST', body: JSON.stringify({ title: '冒烟：可删除缺陷', severity: 'minor' }) })
expect(removableDefect.status === 201, '可删除缺陷创建失败')
const defectDeleted = await api(`/tp/api/defects/${removableDefect.body.item.id}`, { method: 'DELETE' })
expect(defectDeleted.status === 200 && defectDeleted.body.id === removableDefect.body.item.id, '缺陷删除失败')
const defectListAfterDelete = await api('/tp/api/defects?limit=100')
expect(
  defectListAfterDelete.status === 200 &&
    !defectListAfterDelete.body.items.some((item) => item.id === removableDefect.body.item.id),
  '删除后的缺陷仍出现在列表中',
)
const defectDeleteAgain = await api(`/tp/api/defects/${removableDefect.body.item.id}`, { method: 'DELETE' })
expect(defectDeleteAgain.status === 404, `重复删除缺陷应 404，实际 ${defectDeleteAgain.status}`)
const derivedDelete = await api(`/tp/api/defects/${derivedDefect.body.item.id}`, { method: 'DELETE' })
const runAfterDefectDelete = await api(`/tp/api/runs/${noAssertRun.body.run.id}`)
expect(
  derivedDelete.status === 200 && runAfterDefectDelete.body.item.defectId === null,
  `删除关联缺陷后运行记录未解除关联：${JSON.stringify(runAfterDefectDelete.body.item && runAfterDefectDelete.body.item.defectId)}`,
)

// 回归（issue #27 & #347）：CLI 自动透传 cwd，Host 按 cwd 反查工作区并严格隔离，读写不落默认工作区
mkdirSync('/tmp/tp-smoke-ws-a', { recursive: true })
const scopedDoctor = await cliJson(['doctor'], { cwd: '/tmp/tp-smoke-ws-a' })
expect(
  scopedDoctor.projectId === 'ws-a' && scopedDoctor.workspaceSource === 'cwd',
  `CLI 未按 cwd 自动识别工作区：${JSON.stringify(scopedDoctor)}`,
)
const scopedInterface = await cliJson(['draft', 'interfaces', '--stdin'], {
  cwd: '/tmp/tp-smoke-ws-a',
  stdin: JSON.stringify({ name: '工作区隔离接口', method: 'GET', path: '/tp/api/health' }),
})
const scopedInterfaceId = scopedInterface.item.id
const defaultInterfacesAfterScoped = await api('/tp/api/interfaces?limit=100')
expect(
  !defaultInterfacesAfterScoped.body.items.some((item) => item.id === scopedInterfaceId),
  'CLI 不应把数据写入默认工作区',
)
const wsAHeaders = { 'x-tp-workspace': 'ws-a', 'x-tp-workspace-name': encodeURIComponent('冒烟工作区 A') }
const scopedInterfaces = await api('/tp/api/interfaces?limit=100', { headers: wsAHeaders })
expect(
  scopedInterfaces.body.items.some((item) => item.id === scopedInterfaceId),
  'CLI 未把数据写入当前目录所属工作区',
)

// 回归（审计归属）：writeAudit 必须写入当前请求工作区，而不是固定落到默认工作区。
{
  const wsClientErr = await api('/tp/api/client-errors', {
    method: 'POST',
    headers: wsAHeaders,
    body: JSON.stringify({ code: 'WS-AUDIT', scope: 'workbench', message: '工作区审计归属验证' }),
  })
  expect(wsClientErr.status === 200, `工作区客户端错误上报失败：${wsClientErr.status}`)
  const wsAudit = await api('/tp/api/audit?limit=200', { headers: wsAHeaders })
  expect(
    wsAudit.body.items.some((entry) => entry.action === 'client.error' && String(entry.detail).includes('WS-AUDIT') && entry.projectId === 'ws-a'),
    `当前工作区的审计记录未归属到当前工作区：${JSON.stringify(wsAudit.body.items?.slice(0, 3))}`,
  )
  const defaultAuditForWs = await api('/tp/api/audit?limit=200')
  expect(
    !defaultAuditForWs.body.items.some((entry) => entry.action === 'client.error' && String(entry.detail).includes('WS-AUDIT')),
    '工作区审计记录串入了默认工作区',
  )
}

// 回归（跨工作区恢复保护）：覆盖当前工作区仍须拒绝会改写其它工作区同编号记录的导入；
// 导入到新建工作区则自动分配新编号并登记、切换，源/目标工作区互不影响。
{
  const wsADoc = await api('/tp/api/docs', {
    method: 'POST',
    headers: wsAHeaders,
    body: JSON.stringify({ title: '工作区A跨区恢复保护文档' }),
  })
  expect(wsADoc.status === 201, `工作区 A 文档创建失败：${wsADoc.status}`)
  const wsABackup = await api('/tp/api/backup', { headers: wsAHeaders })
  expect(wsABackup.status === 200 && wsABackup.body.tables?.docs, `工作区 A 备份失败：${wsABackup.status}`)
  const wsBHeaders = { 'x-tp-workspace': 'ws-restore-b', 'x-tp-workspace-name': encodeURIComponent('冒烟工作区 B') }
  const conflictRestore = await api('/tp/api/backup/restore', {
    method: 'POST',
    headers: wsBHeaders,
    body: JSON.stringify({ backup: wsABackup.body, confirm: 'RESTORE' }),
  })
  expect(
    conflictRestore.status === 409 && String(conflictRestore.body.error ?? '').includes('冲突'),
    `覆盖当前工作区的跨工作区编号冲突应 409 拒绝：${conflictRestore.status} ${JSON.stringify(conflictRestore.body).slice(0, 200)}`,
  )
  const wsADocsAfter = await api('/tp/api/docs', { headers: wsAHeaders })
  expect(
    wsADocsAfter.body.items.some((item) => item.id === wsADoc.body.item.id),
    '跨工作区恢复被拒绝后，源工作区文档不应丢失',
  )
  const wsBDocsAfter = await api('/tp/api/docs', { headers: wsBHeaders })
  expect(wsBDocsAfter.body.items.length === 0, '跨工作区覆盖被拒绝后，目标工作区不应出现任何数据')

  const createdBeforeImport = createdWorkspaces.length
  const importedRestore = await api('/tp/api/backup/restore', {
    method: 'POST',
    headers: wsBHeaders,
    body: JSON.stringify({ backup: wsABackup.body, confirm: 'RESTORE', mode: 'new_workspace' }),
  })
  const importedWorkspace = importedRestore.body?.newWorkspace
  expect(
    importedRestore.status === 200 &&
      createdWorkspaces.length === createdBeforeImport + 1 &&
      importedWorkspace?.workspaceId === createdWorkspaces[createdBeforeImport].id &&
      importedWorkspace.workspaceId !== 'ws-a' &&
      importedWorkspace.workspaceId !== 'ws-restore-b',
    `跨工作区导入到新工作区应自动建区成功：${importedRestore.status} ${JSON.stringify(importedRestore.body).slice(0, 300)}`,
  )
  const importedHeaders = {
    'x-tp-workspace': importedWorkspace.workspaceId,
    'x-tp-workspace-name': encodeURIComponent(importedWorkspace.title),
  }
  const importedDocs = await api('/tp/api/docs', { headers: importedHeaders })
  const importedDoc = importedDocs.body.items.find((item) => item.title === '工作区A跨区恢复保护文档')
  expect(
    Boolean(importedDoc) &&
      importedDoc.id !== wsADoc.body.item.id &&
      importedDoc.projectId === importedWorkspace.workspaceId,
    `导入新工作区的文档应重映射 ID 并归属新工作区：${JSON.stringify(importedDocs.body.items?.slice(0, 2))}`,
  )
  const wsADocsAfterImport = await api('/tp/api/docs', { headers: wsAHeaders })
  expect(
    wsADocsAfterImport.body.items.length === 1 && wsADocsAfterImport.body.items[0].id === wsADoc.body.item.id,
    '导入新工作区后源工作区文档应保持原样',
  )
  const importedInterfaces = await api('/tp/api/interfaces?limit=100', { headers: importedHeaders })
  const importedInterface = importedInterfaces.body.items.find((item) => item.name === '工作区隔离接口')
  expect(
    Boolean(importedInterface) &&
      importedInterface.id !== scopedInterfaceId &&
      importedInterface.projectId === importedWorkspace.workspaceId,
    `导入新工作区的接口应重映射 ID 并归属新工作区：${JSON.stringify(importedInterfaces.body.items?.slice(0, 2))}`,
  )
  const wsAInterfacesAfterImport = await api('/tp/api/interfaces?limit=100', { headers: wsAHeaders })
  expect(
    wsAInterfacesAfterImport.body.items.some((item) => item.id === scopedInterfaceId),
    '导入新工作区后源工作区接口不应丢失或被改写',
  )
  const importedRegistry = await api('/tp/api/workspace-registry')
  expect(
    importedRegistry.body.workspaceIds?.includes(importedWorkspace.workspaceId),
    `跨工作区导入应把自动创建的工作区写入登记清单：${JSON.stringify(importedRegistry.body)}`,
  )
  console.log('- 审计归属/跨工作区恢复保护: audit-scope=ok, overwrite-conflict=409, import-new-workspace=ok, remap+source-intact=ok')
}

// 回归（issue #28）：Web 套件批量执行的内部请求按套件工作区透传，不再 404
const scopedScriptSource =
  "export default async function ({ page, baseUrl, step }) { await step('打开首页', async () => { await page.goto(baseUrl + '/health') }) }"
const scopedScriptA = await api('/tp/api/webscripts', {
  method: 'POST',
  headers: wsAHeaders,
  body: JSON.stringify({ name: '工作区脚本 A', source: scopedScriptSource }),
})
const scopedScriptB = await api('/tp/api/webscripts', {
  method: 'POST',
  headers: wsAHeaders,
  body: JSON.stringify({ name: '工作区脚本 B', source: scopedScriptSource }),
})
expect(scopedScriptA.status === 201 && scopedScriptB.status === 201, '工作区 Web 脚本创建失败')
const scopedEnv = await api('/tp/api/environments', {
  method: 'POST',
  headers: wsAHeaders,
  body: JSON.stringify({ name: '工作区环境', baseUrl: base }),
})
expect(scopedEnv.status === 201, '工作区环境创建失败')
const scopedSuite = await api('/tp/api/suites', {
  method: 'POST',
  headers: wsAHeaders,
  body: JSON.stringify({ name: '工作区 Web 套件', kind: 'web', webScriptIds: [scopedScriptB.body.item.id] }),
})
expect(scopedSuite.status === 201, '工作区 Web 套件创建失败')
const scopedSuiteRun = await api(`/tp/api/suites/${scopedSuite.body.item.id}/run`, {
  method: 'POST',
  headers: wsAHeaders,
  body: JSON.stringify({ environmentId: scopedEnv.body.item.id }),
})
expect(
  scopedSuiteRun.status === 200 && scopedSuiteRun.body.results[0].status === 'passed',
  `工作区 Web 套件批量执行失败：${JSON.stringify(scopedSuiteRun.body)}`,
)
const scopedSuiteRunId = scopedSuiteRun.body.results[0].runId
const scopedStoredRun = await api(`/tp/api/runs/${scopedSuiteRunId}`, { headers: wsAHeaders })
expect(scopedStoredRun.status === 200 && scopedStoredRun.body.item.projectId === 'ws-a', `Web 套件运行记录未写入套件工作区：${JSON.stringify(scopedStoredRun.body)}`)

// 计划立即执行同样走内部 Web 套件批量执行，必须沿用套件所属工作区
const scopedPlan = await api('/tp/api/plans', {
  method: 'POST',
  headers: wsAHeaders,
  body: JSON.stringify({ name: '工作区 Web 计划', suiteId: scopedSuite.body.item.id, environmentId: scopedEnv.body.item.id, cron: '0 9 * * 1-5', enabled: false }),
})
expect(scopedPlan.status === 201, `工作区 Web 计划创建失败：${JSON.stringify(scopedPlan.body)}`)
const scopedPlanRun = await api(`/tp/api/plans/${scopedPlan.body.item.id}/run`, { method: 'POST', headers: wsAHeaders, body: JSON.stringify({}) })
expect(
  scopedPlanRun.status === 200 && scopedPlanRun.body.results[0]?.status === 'passed',
  `工作区 Web 计划立即执行失败：${JSON.stringify(scopedPlanRun.body)}`,
)
const scopedPlanRunId = scopedPlanRun.body.results[0].runId
const scopedPlanStoredRun = await api(`/tp/api/runs/${scopedPlanRunId}`, { headers: wsAHeaders })
expect(scopedPlanStoredRun.status === 200 && scopedPlanStoredRun.body.item.projectId === 'ws-a', `Web 计划运行记录未写入套件工作区：${JSON.stringify(scopedPlanStoredRun.body)}`)

// 一致性巡检：修剪套件失效引用、停用失效计划、清理悬空依赖映射。
const staleSuite = await api('/tp/api/suites', {
  method: 'POST',
  body: JSON.stringify({ name: '巡检套件', kind: 'scenario', scenarioIds: ['SCN-001', 'SCN-999'] }),
})
expect(staleSuite.status === 201, `巡检套件创建失败：${JSON.stringify(staleSuite.body)}`)
const stalePlan = await api('/tp/api/plans', {
  method: 'POST',
  body: JSON.stringify({ name: '巡检计划', suiteId: 'SUITE-999', enabled: false, cron: '0 9 * * 1-5' }),
})
expect(stalePlan.status === 201, `巡检计划创建失败：${JSON.stringify(stalePlan.body)}`)
const mappingSource = await api('/tp/api/interfaces', { method: 'POST', body: JSON.stringify({ name: '巡检源接口', method: 'GET', path: '/__smoke/audit-source' }) })
const mappingTarget = await api('/tp/api/interfaces', { method: 'POST', body: JSON.stringify({ name: '巡检目标接口', method: 'GET', path: '/__smoke/audit-target' }) })
const orphanMapping = await api('/tp/api/dependencies/mappings', {
  method: 'POST',
  body: JSON.stringify({ sourceInterfaceId: mappingSource.body.item.id, sourceField: 'id', targetInterfaceId: mappingTarget.body.item.id, targetParam: 'id', note: '巡检悬空映射' }),
})
expect(orphanMapping.status === 201, `巡检映射创建失败：${JSON.stringify(orphanMapping.body)}`)
await api(`/tp/api/interfaces/${mappingTarget.body.item.id}`, { method: 'DELETE' })
const consistency = await api('/tp/api/maintenance/consistency', { method: 'POST' })
expect(consistency.status === 200, `一致性巡检失败：${JSON.stringify(consistency.body)}`)
expect(consistency.body.report.prunedSuiteRefs >= 1, `巡检未修剪套件失效引用：${JSON.stringify(consistency.body.report)}`)
expect(consistency.body.report.disabledPlans >= 1, `巡检未停用失效计划：${JSON.stringify(consistency.body.report)}`)
const suitesAfterAudit = await api('/tp/api/suites')
const prunedSuite = suitesAfterAudit.body.items.find((item) => item.id === staleSuite.body.item.id)
expect(prunedSuite?.scenarioIds.join(',') === 'SCN-001', `套件失效引用未清理：${JSON.stringify(prunedSuite?.scenarioIds)}`)
const plansAfterAudit = await api('/tp/api/plans')
const disabledPlan = plansAfterAudit.body.items.find((item) => item.id === stalePlan.body.item.id)
expect(disabledPlan?.enabled === false && disabledPlan?.suiteId === null, `失效计划未停用：${JSON.stringify(disabledPlan)}`)

// 重复导入应同步已有接口的 errorCodes，并清理悬空依赖映射。
const errorCodeSpec = (code) => JSON.stringify({
  openapi: '3.0.0',
  info: { title: '错误码同步', version: '1' },
  paths: {
    '/__smoke/error-sync': {
      get: {
        summary: '错误码同步',
        responses: { '401': { description: '未授权', content: { 'application/json': { example: { code } } } } },
      },
    },
  },
})
const errorSyncFirst = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: errorCodeSpec('SYNC_401') }) })
const errorSyncId = errorSyncFirst.body.items?.[0]?.id
expect(errorSyncFirst.status === 200 && errorSyncFirst.body.imported === 1, `错误码接口首次导入失败：${JSON.stringify(errorSyncFirst.body)}`)
const errorSyncAgain = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: errorCodeSpec('SYNC_429') }) })
expect(errorSyncAgain.status === 200 && errorSyncAgain.body.enriched === 1, `错误码接口重复导入未更新：${JSON.stringify(errorSyncAgain.body)}`)
const errorSyncStored = await api(`/tp/api/interfaces/${errorSyncId}`)
expect(errorSyncStored.body.item?.errorCodes?.[0]?.code === 'SYNC_429', `重复导入未同步错误码：${JSON.stringify(errorSyncStored.body.item)}`)

// 接口错误码契约与删除：errorCodes 可写入/回读，删除后详情 404。
const deletable = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({ name: '待删除接口', method: 'GET', path: '/__smoke/delete-me', errorCodes: [{ code: 'SMOKE_401', status: 401, description: '冒烟错误码' }] }),
})
expect(deletable.status === 201 && deletable.body.item.errorCodes?.[0]?.code === 'SMOKE_401', `接口错误码创建失败：${JSON.stringify(deletable.body)}`)
const deletablePatched = await api(`/tp/api/interfaces/${deletable.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ errorCodes: [{ code: 'SMOKE_429', status: 429, description: '限流' }] }),
})
expect(deletablePatched.status === 200 && deletablePatched.body.item.errorCodes?.[0]?.status === 429, '接口错误码更新失败')
const deletableDeleted = await api(`/tp/api/interfaces/${deletable.body.item.id}`, { method: 'DELETE' })
expect(deletableDeleted.status === 200 && deletableDeleted.body.id === deletable.body.item.id, `接口删除失败：${JSON.stringify(deletableDeleted.body)}`)
const deletableGone = await api(`/tp/api/interfaces/${deletable.body.item.id}`)
expect(deletableGone.status === 404, `接口删除后仍可读取：${deletableGone.status}`)

// v1.19 #103：需求接入格式扩展（PDF 文本层 / 图片附件 / 外部链接）
const pdfStream = 'BT /F1 12 Tf 72 720 Td (Login failure lock policy: 5 attempts then lock) Tj ET'
const pdfBase64 = Buffer.from(
  `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${pdfStream.length} >>
stream
${pdfStream}
endstream
endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
%%EOF`,
  'latin1',
).toString('base64')
const pdfImported = await api('/tp/api/docs/import', { method: 'POST', body: JSON.stringify({ fileName: 'smoke-103.pdf', base64: pdfBase64 }) })
expect(pdfImported.status === 201, `PDF 导入失败：${JSON.stringify(pdfImported.body)}`)
expect(pdfImported.body.item.format === 'pdf' && pdfImported.body.item.sourceType === 'pdf', `PDF 元信息错误：${JSON.stringify(pdfImported.body.item)}`)
expect(String(pdfImported.body.item.content).includes('Login failure lock policy'), `PDF 文本层提取失败：${JSON.stringify(pdfImported.body.item.content)}`)

const badPdf = await api('/tp/api/docs/import', { method: 'POST', body: JSON.stringify({ fileName: 'smoke-103-bad.pdf', base64: Buffer.from('%PDF-1.4\nno text page here').toString('base64') }) })
expect(badPdf.status === 422 && String(badPdf.body.error).includes('文本层'), `无文本层 PDF 应 422：${JSON.stringify(badPdf.body)}`)

const encryptedPdf = await api('/tp/api/docs/import', { method: 'POST', body: JSON.stringify({ fileName: 'smoke-103-locked.pdf', base64: Buffer.from('%PDF-1.4\n/Encrypt 5 0 R\nstream\nBT (x) Tj ET\nendstream').toString('base64') }) })
expect(encryptedPdf.status === 422 && String(encryptedPdf.body.error).includes('加密'), `加密 PDF 应 422：${JSON.stringify(encryptedPdf.body)}`)

const pngBase64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const uploadedImage = await api('/tp/api/uploads', { method: 'POST', body: JSON.stringify({ fileName: 'smoke-103.png', content: pngBase64, encoding: 'base64' }) })
expect((uploadedImage.status === 200 || uploadedImage.status === 201) && typeof uploadedImage.body.filePath === 'string', `图片上传失败：${JSON.stringify(uploadedImage.body)}`)
const imageDoc = await api('/tp/api/docs', {
  method: 'POST',
  body: JSON.stringify({
    title: '图片来源需求冒烟',
    content: '图片来源需求：smoke-103.png',
    format: 'image',
    sourceType: 'image',
    sourceFiles: [uploadedImage.body.filePath],
  }),
})
expect(imageDoc.status === 201 && imageDoc.body.item.sourceType === 'image' && imageDoc.body.item.sourceFiles[0] === uploadedImage.body.filePath, `图片需求登记失败：${JSON.stringify(imageDoc.body)}`)

const linkDoc = await api('/tp/api/docs', {
  method: 'POST',
  body: JSON.stringify({ title: '外部链接需求冒烟', content: '访问说明：需公司账号登录', format: 'link', sourceType: 'link', sourceFiles: ['https://example.com/smoke-103'] }),
})
expect(linkDoc.status === 201 && linkDoc.body.item.sourceType === 'link' && linkDoc.body.item.sourceFiles[0] === 'https://example.com/smoke-103', `外部链接登记失败：${JSON.stringify(linkDoc.body)}`)

console.log(`- #103: pdf=${pdfImported.body.item.id}（${String(pdfImported.body.item.content).length}字符） 图片=${imageDoc.body.item.id} 链接=${linkDoc.body.item.id}`)

// v1.19 #104：设计稿来源登记（链接 + 导出素材 + 关联需求文档）
const designDoc = await api('/tp/api/docs', {
  method: 'POST',
  body: JSON.stringify({
    title: '设计稿冒烟：登录页 V2',
    content: '设计稿来源：Figma\n关联需求文档：' + doc.body.item.id,
    format: 'design',
    sourceType: 'design',
    designPlatform: 'figma',
    sourceFiles: ['https://example.com/file/smoke-104', uploadedImage.body.filePath],
    sourceDocId: doc.body.item.id,
  }),
})
expect(designDoc.status === 201, `设计稿登记失败：${JSON.stringify(designDoc.body)}`)
expect(designDoc.body.item.sourceType === 'design' && designDoc.body.item.designPlatform === 'figma', `设计稿元信息错误：${JSON.stringify(designDoc.body.item)}`)
expect(designDoc.body.item.sourceDocId === doc.body.item.id && designDoc.body.item.sourceFiles.length === 2, `设计稿关联/素材错误：${JSON.stringify(designDoc.body.item)}`)
const designMissingPlatform = await api('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: '缺平台设计稿', content: 'x', format: 'design', sourceType: 'design', sourceFiles: ['https://example.com/a'] }) })
expect(designMissingPlatform.status === 422 && String(designMissingPlatform.body.error).includes('设计平台'), `缺设计平台应 422：${JSON.stringify(designMissingPlatform.body)}`)
const designMissingMaterial = await api('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: '缺素材设计稿', content: 'x', format: 'design', sourceType: 'design', designPlatform: 'lanhu' }) })
expect(designMissingMaterial.status === 422 && String(designMissingMaterial.body.error).includes('素材'), `缺导出素材应 422：${JSON.stringify(designMissingMaterial.body)}`)
const designPatched = await api(`/tp/api/docs/${designDoc.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ designPlatform: 'lanhu' }) })
expect(designPatched.status === 200 && designPatched.body.item.designPlatform === 'lanhu', `设计平台更新失败：${JSON.stringify(designPatched.body)}`)

console.log(`- #104: 设计稿=${designDoc.body.item.id} 平台=${designDoc.body.item.designPlatform} 关联=${designDoc.body.item.sourceDocId} 素材=${designDoc.body.item.sourceFiles.length}`)

mediaServer.close()
authServer.close()
// #106 规范版本差异与批量重新生成：dryRun 影响、差异建议、幂等、接受/忽略、已确认用例跳过、失败重试
const specV2Confirmed = await api('/tp/api/case-specs/CSPEC-002/confirm', { method: 'POST', body: '{}' })
expect(specV2Confirmed.status === 200 && specV2Confirmed.body.item.status === 'confirmed', '规范 v2 确认失败')
const regenCreated = await cliJson(['draft', 'cases', '--stdin'], {
  stdin: JSON.stringify({ caseSpecId: 'CSPEC-001', items: [{ title: '验证规范版本差异', priority: 'P2', steps: ['打开登录页'] }] }),
})
const regenCase = regenCreated.items[0]
const regenDry = await api('/tp/api/case-specs/CSPEC-002/regenerate', { method: 'POST', body: JSON.stringify({ scopeKind: 'case', ids: [regenCase.id], dryRun: true }) })
expect(regenDry.status === 200 && regenDry.body.dryRun === true, `规范重生成预估失败：${JSON.stringify(regenDry.body)}`)
expect(regenDry.body.impact.considering === 1 && regenDry.body.impact.willCreate === 1, `规范重生成预估数量错误：${JSON.stringify(regenDry.body.impact)}`)
const regen = await api('/tp/api/case-specs/CSPEC-002/regenerate', { method: 'POST', body: JSON.stringify({ scopeKind: 'case', ids: [regenCase.id] }) })
expect(regen.status === 200 && regen.body.items.length === 1, `规范重生成失败：${JSON.stringify(regen.body)}`)
const suggestion = regen.body.items[0]
expect(suggestion.id === 'CSUG-001' && suggestion.status === 'pending' && suggestion.caseId === regenCase.id, '规范建议初始状态错误')
expect(suggestion.fromSpecId === 'CSPEC-001' && suggestion.fromVersion === 1 && suggestion.specVersion === 2, '规范建议版本来源错误')
expect(suggestion.changes.length >= 2 && suggestion.changes.some((c) => c.field === 'title'), '规范建议差异内容错误')
const regenAgain = await api('/tp/api/case-specs/CSPEC-002/regenerate', { method: 'POST', body: JSON.stringify({ scopeKind: 'case', ids: [regenCase.id] }) })
expect(regenAgain.status === 200 && regenAgain.body.impact.alreadySuggested === 1, '重复重生成应幂等复用 pending 建议')
const applied = await api('/tp/api/case-spec-suggestions/apply', { method: 'POST', body: JSON.stringify({ ids: ['CSUG-001'], action: 'accept' }) })
expect(applied.status === 200 && applied.body.applied.length === 1 && applied.body.failed.length === 0, `规范建议接受失败：${JSON.stringify(applied.body)}`)
const caseListAfterAccept = await api('/tp/api/cases?limit=100')
const caseAfterAccept = caseListAfterAccept.body.items.find((item) => item.id === regenCase.id)
expect(
  regenCase && JSON.stringify(regenCase.caseSpecCoveredFields) === JSON.stringify(['title', 'expected', 'cleanup']),
  '规范重生成前用例覆盖字段错误',
)
expect(
  caseAfterAccept && caseAfterAccept.caseSpecId === 'CSPEC-002' && caseAfterAccept.caseSpecVersion === 2,
  '接受建议后用例规范来源未更新',
)
expect(
  JSON.stringify(caseAfterAccept?.caseSpecCoveredFields) === JSON.stringify(['title']),
  `接受建议后用例覆盖字段未更新：${JSON.stringify(caseAfterAccept?.caseSpecCoveredFields)}`,
)
const sugList = await api('/tp/api/case-spec-suggestions?specId=CSPEC-002')
expect(sugList.status === 200 && sugList.body.items.some((item) => item.id === 'CSUG-001' && item.status === 'accepted'), '规范建议列表状态错误')
const ignoreCase = await cliJson(['draft', 'cases', '--stdin'], {
  stdin: JSON.stringify({ caseSpecId: 'CSPEC-001', items: [{ title: '验证忽略建议用例', steps: ['步骤'] }] }),
})
const regenIgnore = await api('/tp/api/case-specs/CSPEC-002/regenerate', { method: 'POST', body: JSON.stringify({ scopeKind: 'case', ids: [ignoreCase.items[0].id] }) })
expect(regenIgnore.status === 200 && regenIgnore.body.items.length === 1, '忽略用例重生成失败')
const ignored = await api('/tp/api/case-spec-suggestions/apply', { method: 'POST', body: JSON.stringify({ ids: [regenIgnore.body.items[0].id], action: 'ignore' }) })
expect(ignored.status === 200 && ignored.body.applied.length === 1, '规范建议忽略失败')
const ignoredList = await api('/tp/api/case-spec-suggestions?status=ignored')
expect(ignoredList.status === 200 && ignoredList.body.items.some((item) => item.id === regenIgnore.body.items[0].id), '忽略建议状态未落库')
const confirmedCase = await cliJson(['draft', 'cases', '--stdin'], {
  stdin: JSON.stringify({ caseSpecId: 'CSPEC-001', items: [{ title: '验证已确认用例跳过', steps: ['步骤'] }] }),
})
await api(`/tp/api/cases/${confirmedCase.items[0].id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const regenConfirmed = await api('/tp/api/case-specs/CSPEC-002/regenerate', { method: 'POST', body: JSON.stringify({ scopeKind: 'case', ids: [confirmedCase.items[0].id] }) })
expect(regenConfirmed.status === 200 && regenConfirmed.body.impact.skippedConfirmed === 1, '已确认用例应跳过重生成')
const failedCase = await cliJson(['draft', 'cases', '--stdin'], {
  stdin: JSON.stringify({ caseSpecId: 'CSPEC-001', items: [{ title: '验证失败重试用例', steps: ['步骤'] }] }),
})
const regenFail = await api('/tp/api/case-specs/CSPEC-002/regenerate', { method: 'POST', body: JSON.stringify({ scopeKind: 'case', ids: [failedCase.items[0].id] }) })
const failSugId = regenFail.body.items[0].id
await api(`/tp/api/cases/${failedCase.items[0].id}`, { method: 'DELETE' })
const applyFail = await api('/tp/api/case-spec-suggestions/apply', { method: 'POST', body: JSON.stringify({ ids: [failSugId], action: 'accept' }) })
expect(applyFail.status === 200 && applyFail.body.failed.length === 1, '用例不存在时应记录失败')
const retried = await api(`/tp/api/case-spec-suggestions/${failSugId}/retry`, { method: 'POST', body: '{}' })
expect(retried.status === 200 && retried.body.item.status === 'pending', '失败建议重试失败')
const sugOtherWs = await api('/tp/api/case-spec-suggestions', { headers: { 'x-tp-workspace': 'WS-OTHER-106' } })
expect(sugOtherWs.status === 200 && sugOtherWs.body.items.length === 0, '规范建议未按工作区隔离')
console.log('- #106: 规范建议=差异检测/幂等/接受/忽略/跳过/重试 工作区隔离=ok')

// #112 用例记录并展示团队规范字段级覆盖来源
const uncoveredCase = await api('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: '未应用团队规范的用例', steps: ['步骤'] }) })
expect(
  uncoveredCase.status === 201 && Array.isArray(uncoveredCase.body.item.caseSpecCoveredFields) && uncoveredCase.body.item.caseSpecCoveredFields.length === 0,
  `无团队规范用例的覆盖字段应为空：${JSON.stringify(uncoveredCase.body)}`,
)
const badCoveredCase = await api('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: '非法覆盖字段用例', caseSpecCoveredFields: ['nope'] }) })
expect(badCoveredCase.status === 422, `非法覆盖字段应 422，实际 ${badCoveredCase.status}`)
const explicitCoveredCase = await api('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: '显式覆盖字段用例', caseSpecCoveredFields: ['title', 'expected'] }) })
expect(
  explicitCoveredCase.status === 201 && JSON.stringify(explicitCoveredCase.body.item.caseSpecCoveredFields) === JSON.stringify(['title', 'expected']),
  `显式覆盖字段未按契约保存：${JSON.stringify(explicitCoveredCase.body)}`,
)
console.log('- #112: 覆盖字段=生成/工具/建议/直建 无规范兜底=ok 非法键=422')

// #144 运行记录单条/批量删除与产物目录清理
const delRunA = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001' }) })
const delRunB = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001' }) })
const delRunC = await api('/tp/api/execute', { method: 'POST', body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001' }) })
expect(delRunA.status === 200 && delRunB.status === 200 && delRunC.status === 200, '准备待删除运行记录失败')
const delRunAInfo = await api(`/tp/api/runs/${delRunA.body.run.id}/artifacts`)
const delRunBInfo = await api(`/tp/api/runs/${delRunB.body.run.id}/artifacts`)
expect(delRunAInfo.body.exists === true && delRunBInfo.body.exists === true, '待删除运行记录应存在产物目录')
// 1) 默认仅删记录，保留磁盘产物目录
const delKeep = await api(`/tp/api/runs/${delRunA.body.run.id}`, { method: 'DELETE' })
expect(delKeep.status === 200 && delKeep.body.artifactsDeleted === false, `默认删除应保留产物目录：${JSON.stringify(delKeep.body)}`)
expect(existsSync(delRunAInfo.body.dir), '仅删记录时磁盘产物目录应保留')
const delKeepGone = await api(`/tp/api/runs/${delRunA.body.run.id}`)
expect(delKeepGone.status === 404, '删除后运行记录应返回 404')
// 2) 显式 deleteArtifacts=1 同步清理磁盘产物目录
const delPurge = await api(`/tp/api/runs/${delRunB.body.run.id}?deleteArtifacts=1`, { method: 'DELETE' })
expect(delPurge.status === 200 && delPurge.body.artifactsDeleted === true, `同步清理产物应返回 true：${JSON.stringify(delPurge.body)}`)
expect(!existsSync(delRunBInfo.body.dir), '同步清理后磁盘产物目录应已删除')
// 3) 批量删除：含存在与不存在记录，正常删除并回报 skipped
const batchDel = await api('/tp/api/runs/batch-delete', {
  method: 'POST',
  body: JSON.stringify({ ids: [delRunC.body.run.id, 'RUN-999999'], deleteArtifacts: true }),
})
expect(
  batchDel.status === 200 &&
    batchDel.body.deletedIds.length === 1 &&
    batchDel.body.deletedIds[0] === delRunC.body.run.id &&
    batchDel.body.skipped.length === 1 &&
    batchDel.body.skipped[0].id === 'RUN-999999' &&
    batchDel.body.artifactsDeletedCount === 1,
  `批量删除结果异常：${JSON.stringify(batchDel.body)}`,
)
const batchDelEmpty = await api('/tp/api/runs/batch-delete', { method: 'POST', body: JSON.stringify({ ids: [] }) })
expect(batchDelEmpty.status === 422, `空批量删除应返回 422，实际 ${batchDelEmpty.status}`)
console.log('- #144: 运行记录删除=仅删记录/同步清产物/批量删除/404/422=ok')

// SSE 实时事件流（GET /tp/api/runs/:id/events）：鉴权、404、已终态快照+关闭、异步节点流实时推送
const parseSseEvents = (raw) => {
  const events = []
  for (const block of raw.split(/\n\n+/)) {
    const trimmed = block.trim()
    if (!trimmed || trimmed.startsWith(':')) continue
    let event = 'message'
    const dataLines = []
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
    }
    if (dataLines.length > 0) {
      events.push({ event, data: JSON.parse(dataLines.join('\n')) })
    }
  }
  return events
}
const sseNoToken = await fetch(`${base}/tp/api/runs/${scenarioRun.body.run.id}/events`)
expect(sseNoToken.status === 401, `SSE 无令牌应返回 401，实际 ${sseNoToken.status}`)
const sseMissing = await fetch(`${base}/tp/api/runs/RUN-999999/events?token=${encodeURIComponent(token)}`)
expect(sseMissing.status === 404, `SSE 不存在的运行应返回 404，实际 ${sseMissing.status}`)
const sseDoneRes = await fetch(`${base}/tp/api/runs/${scenarioRun.body.run.id}/events?token=${encodeURIComponent(token)}`)
expect(
  sseDoneRes.status === 200 && String(sseDoneRes.headers.get('content-type') ?? '').includes('text/event-stream'),
  `SSE 终态响应头异常：status=${sseDoneRes.status} ct=${sseDoneRes.headers.get('content-type')}`,
)
const sseDoneEvents = parseSseEvents(await sseDoneRes.text())
expect(
  sseDoneEvents.some((e) => e.event === 'snapshot' && e.data.run?.id === scenarioRun.body.run.id) &&
    sseDoneEvents.some((e) => e.event === 'done' && e.data.run?.status === 'passed'),
  `SSE 终态流应包含 snapshot 与 done：${JSON.stringify(sseDoneEvents.map((e) => e.event))}`,
)
const sseAsyncStart = await api(`/tp/api/scenarios/${scenario.body.item.id}/execute?async=1`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: env.body.item.id }),
})
expect(sseAsyncStart.status === 202 && sseAsyncStart.body.run?.id, `异步场景触发失败：${JSON.stringify(sseAsyncStart.body)}`)
const sseLiveRes = await fetch(`${base}/tp/api/runs/${sseAsyncStart.body.run.id}/events`, {
  headers: { 'x-tp-token': token },
})
expect(
  sseLiveRes.status === 200 && String(sseLiveRes.headers.get('content-type') ?? '').includes('text/event-stream'),
  `SSE 实时流连接失败：status=${sseLiveRes.status}`,
)
const sseLiveEvents = parseSseEvents(await sseLiveRes.text())
const sseLiveDone = sseLiveEvents.find((e) => e.event === 'done')
expect(
  sseLiveEvents.some((e) => e.event === 'snapshot') &&
    sseLiveDone &&
    (sseLiveDone.data.run?.status === 'passed' || sseLiveDone.data.run?.status === 'failed') &&
    Array.isArray(sseLiveDone.data.run?.steps) &&
    sseLiveDone.data.run.steps.length > 0,
  `SSE 异步场景流事件异常：${JSON.stringify(sseLiveEvents.map((e) => e.event))}`,
)
console.log(`- sse: 鉴权=401 缺失=404 终态=${sseDoneEvents.map((e) => e.event).join('→')} 异步=${sseLiveEvents.map((e) => e.event).join('→')}`)

// #152：Web 脚本 VM 沙箱隔离（禁止 child_process / fs / new Function 逃逸）
const { loadSandboxedScript } = await import('../dist/runner/web.cjs')
let blockedCp = false
try {
  loadSandboxedScript(`const cp = require('child_process'); export default async function() {}`)
} catch (err) {
  blockedCp = String(err?.message ?? '').includes('沙箱权限拒绝')
}
expect(blockedCp, 'Web 沙箱应禁止 require("child_process")')

let blockedEval = false
try {
  loadSandboxedScript(`const fn = new Function('return process'); export default async function() { fn() }`)
} catch {
  blockedEval = true
}
expect(blockedEval, 'Web 沙箱应禁止 new Function / eval 逃逸')
let blockedFs = false
try {
  loadSandboxedScript(`const fs = require('node:fs'); export default async function() {}`)
} catch (err) {
  blockedFs = String(err?.message ?? '').includes('沙箱权限拒绝')
}
expect(blockedFs, 'Web 沙箱应禁止 require("node:fs")')
let sandboxEnvLeaked = false
try {
  const envEntry = loadSandboxedScript(`export default async function() {
    if (Object.keys(process.env).length > 0) throw new Error('PROCESS_ENV_LEAK')
    try { process.env.secretToken = 'forged' } catch {}
    if (Object.keys(process.env).length > 0) throw new Error('PROCESS_ENV_MUTATED')
  }`)
  await envEntry({})
} catch (err) {
  if (String(err?.message ?? '').includes('PROCESS_ENV')) sandboxEnvLeaked = true
  else throw err
}
expect(!sandboxEnvLeaked, 'Web 沙箱内 process.env 应为空且不可被写入')

console.log('- #152: 沙箱禁require/fs/eval/process.env=ok secret不落盘=ok job权限=600/700 崩溃残留清理=ok')

// #154：取消幂等性 + 一致性巡检对悬挂运行的对账回收
const cancelAgain = await api(`/tp/api/runs/${canceled.body.item.id}/cancel`, { method: 'POST' })
expect(
  cancelAgain.status === 200 && cancelAgain.body.alreadyCanceled === true && cancelAgain.body.item.status === 'canceled',
  `重复取消应幂等返回 200：${JSON.stringify(cancelAgain.body)}`,
)
const staleRunId = 'RUN-998'
await domain.table('runs').put(staleRunId, {
  id: staleRunId,
  projectId: 'PROJ-001',
  kind: 'scenario',
  interfaceId: null,
  environmentId: null,
  request: { method: 'GET', url: 'scenario://SCN-001', headers: {}, body: null },
  response: null,
  assertions: [],
  extracted: {},
  steps: [],
  artifacts: [],
  defectId: null,
  analysis: null,
  status: 'running',
  error: null,
  heartbeatAt: new Date(Date.now() - 120_000).toISOString(),
  workerId: 'dead-worker',
  startedAt: new Date(Date.now() - 120_000).toISOString(),
  finishedAt: new Date(Date.now() - 120_000).toISOString(),
  createdAt: new Date(Date.now() - 120_000).toISOString(),
  updatedAt: new Date(Date.now() - 120_000).toISOString(),
  createdBy: 'human',
})
const auditReconcile = await api('/tp/api/maintenance/consistency', { method: 'POST' })
const reconciledStale = await api(`/tp/api/runs/${staleRunId}`)
expect(
  auditReconcile.status === 200 &&
    auditReconcile.body.report.reconciledRuns >= 1 &&
    reconciledStale.body.item.status === 'interrupted' &&
    reconciledStale.body.item.interruptedReason === 'lease_expired',
  `悬挂运行对账失败：${JSON.stringify({ audit: auditReconcile.body, run: reconciledStale.body })}`,
)
console.log('- #154: 取消幂等=ok 悬挂运行对账回收=ok')

// #157：列表分页协议契约（120 条记录跨多页，总量/末页/筛选后的 total 必须与结果和汇总报告一致）
const pageTestIds = []
const pageTestSeeds = []
const pageTestBase = Date.now()
for (let i = 1; i <= 120; i++) {
  const id = `RUN-${String(1000 + i)}`
  pageTestIds.push(id)
  const status = i % 10 === 0 ? 'failed' : i % 10 === 4 ? 'error' : i % 10 === 8 ? 'canceled' : 'passed'
  const kind = i % 4 === 0 ? 'web' : i % 5 === 0 ? 'scenario' : 'debug'
  const startedAt = new Date(pageTestBase - i * 1000).toISOString()
  pageTestSeeds.push({ id, status, kind, startedAt })
  await domain.table('runs').put(id, {
    id,
    projectId: 'PROJ-001',
    kind,
    interfaceId: null,
    environmentId: null,
    request: { method: 'GET', url: `http://127.0.0.1:4173/p/${i}`, headers: {}, body: null },
    response: { status: 200, ms: 5, bodyPreview: 'ok' },
    assertions: [],
    extracted: {},
    steps: [],
    artifacts: [],
    defectId: null,
    analysis: null,
    status,
    error: null,
    startedAt,
    finishedAt: startedAt,
    createdAt: startedAt,
    updatedAt: startedAt,
    createdBy: 'human',
  })
}
const seenRunIds = new Set()
let pagedOffset = 0
let expectedTotal = 0
while (true) {
  const pageRes = await api(`/tp/api/runs?limit=20&offset=${pagedOffset}`)
  expect(pageRes.status === 200 && typeof pageRes.body.total === 'number', `分页返回异常：${JSON.stringify(pageRes.body)}`)
  if (pagedOffset === 0) expectedTotal = pageRes.body.total
  expect(pageRes.body.total === expectedTotal && expectedTotal >= 120, `total 应 >= 120，实际 ${pageRes.body.total}`)
  for (const row of pageRes.body.items) {
    expect(!seenRunIds.has(row.id), `分页出现重复记录：${row.id}`)
    seenRunIds.add(row.id)
  }
  if (!pageRes.body.hasMore) break
  pagedOffset += pageRes.body.items.length
}
expect(seenRunIds.size === expectedTotal, `分页遍历总数应等于 total (${expectedTotal})，实际 ${seenRunIds.size}`)
for (const status of ['queued', 'running', 'passed', 'failed', 'error', 'canceled', 'interrupted']) {
  const filtered = await api(`/tp/api/runs?q=${encodeURIComponent('/p/')}&status=${status}&limit=100`)
  const expected = pageTestSeeds.filter((row) => row.status === status).length
  expect(
    filtered.status === 200 &&
      filtered.body.total === expected &&
      filtered.body.items.length === expected &&
      filtered.body.items.every((row) => row.status === status),
    `#157 状态筛选 ${status} 应返回及其结果一致：expected=${expected} actual=${filtered.body.total}`,
  )
}
for (const kind of ['debug', 'interface', 'scenario', 'web', 'app', 'perf']) {
  const filtered = await api(`/tp/api/runs?q=${encodeURIComponent('/p/')}&kind=${kind}&limit=100`)
  const expected = pageTestSeeds.filter((row) => row.kind === kind).length
  expect(
    filtered.status === 200 &&
      filtered.body.total === expected &&
      filtered.body.items.length === expected &&
      filtered.body.items.every((row) => row.kind === kind),
    `#157 类型筛选 ${kind} 应返回及其结果一致：expected=${expected} actual=${filtered.body.total}`,
  )
}
const pageFrom = new Date(pageTestBase - 31_000).toISOString()
const pageTo = new Date(pageTestBase - 5_000).toISOString()
const expectedWindow = pageTestSeeds.filter((row) => row.startedAt >= pageFrom && row.startedAt <= pageTo).map((row) => row.id)
const windowPage = await api(`/tp/api/runs?q=${encodeURIComponent('/p/')}&from=${encodeURIComponent(pageFrom)}&to=${encodeURIComponent(pageTo)}&limit=20`)
const windowIds = windowPage.body.items.map((row) => row.id)
expect(
  windowPage.status === 200 &&
    windowPage.body.total === expectedWindow.length &&
    windowPage.body.items.every((row) => row.startedAt >= pageFrom && row.startedAt <= pageTo),
  `#157 时间范围筛选 total 应与结果一致：expected=${expectedWindow.length} actual=${windowPage.body.total}`,
)
expect(
  windowPage.body.hasMore === true && windowPage.body.items.length === 20,
  `#157 时间范围筛选后仍必须走分页：${JSON.stringify({ total: windowPage.body.total, shown: windowPage.body.items.length, hasMore: windowPage.body.hasMore })}`,
)
const summaryCheck = await api('/tp/api/reports/summary?days=90&format=json')
const summaryCheckData = JSON.parse(String(summaryCheck.body.content))
expect(
  summaryCheck.status === 200 &&
    summaryCheckData.stats.total === expectedTotal &&
    Object.entries(pageTestSeeds.reduce((acc, row) => ({ ...acc, [row.status]: (acc[row.status] ?? 0) + 1 }), {})).every(([status, count]) => summaryCheckData.stats.byStatus[status] >= count),
  `#157 筛选 total 与汇总报告总数不一致：api=${expectedTotal} report=${summaryCheckData.stats.total}`,
)
console.log(`- #157: 服务端分页遍历=${seenRunIds.size}/${expectedTotal} hasMore/offset=ok；状态/类型/时间筛选与 total、汇总报告一致；120条跨越${Math.ceil(expectedTotal / 20)}页`)

// #156：失败重试、指数退避与场景级超时
let flakyHits = 0
const flakyServer = createServer((req, res) => {
  if (req.url === '/flaky500') {
    flakyHits += 1
    if (flakyHits < 3) {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: false, hit: flakyHits }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, hit: flakyHits }))
    return
  }
  if (req.url === '/bad400') {
    flakyHits += 1
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: false }))
    return
  }
  res.writeHead(200)
  res.end('ok')
})
await new Promise((resolve) => flakyServer.listen(0, '127.0.0.1', resolve))
const flakyPort = flakyServer.address().port
const flakyEnv = await api('/tp/api/environments', {
  method: 'POST',
  body: JSON.stringify({ name: '重试测试环境', baseUrl: `http://127.0.0.1:${flakyPort}` }),
})
const flakyApi = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({ name: 'Flaky500', method: 'GET', path: '/flaky500' }),
})
const bad400Api = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({ name: 'Bad400', method: 'GET', path: '/bad400' }),
})
const retryScn = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '重试场景',
    steps: [
      {
        kind: 'request',
        interfaceId: flakyApi.body.item.id,
        retry: { maxAttempts: 3, backoffMs: 100, backoffFactor: 1, maxBackoffMs: 200 },
      },
    ],
  }),
})
await api(`/tp/api/scenarios/${retryScn.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const retryRun = await api(`/tp/api/scenarios/${retryScn.body.item.id}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
})
expect(
  retryRun.status === 200 &&
    retryRun.body.run.status === 'passed' &&
    retryRun.body.run.steps[0].attempts?.length === 3,
  `500 重试 3 次应通过：${JSON.stringify(retryRun.body)}`,
)
const hitsBefore400 = flakyHits
const noRetry400Scn = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '400不重试场景',
    steps: [
      {
        kind: 'request',
        interfaceId: bad400Api.body.item.id,
        retry: { maxAttempts: 3, backoffMs: 100, backoffFactor: 1, maxBackoffMs: 200 },
      },
    ],
  }),
})
await api(`/tp/api/scenarios/${noRetry400Scn.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const noRetry400Run = await api(`/tp/api/scenarios/${noRetry400Scn.body.item.id}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
})
expect(
  noRetry400Run.body.run.status === 'failed' && flakyHits - hitsBefore400 === 1,
  `4xx 默认不应重试：hits=${flakyHits - hitsBefore400}`,
)
const timeoutScn = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '超时场景',
    timeoutMs: 1000,
    steps: [
      { kind: 'wait', waitMs: 2000 },
      { kind: 'request', interfaceId: flakyApi.body.item.id },
    ],
  }),
})
await api(`/tp/api/scenarios/${timeoutScn.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const timeoutRun = await api(`/tp/api/scenarios/${timeoutScn.body.item.id}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
})
expect(
  timeoutRun.body.run.status === 'error' && String(timeoutRun.body.run.error).includes('场景超时'),
  `场景级超时应中止并标记场景超时：${JSON.stringify(timeoutRun.body.run)}`,
)
flakyServer.close()
console.log('- #156: 500重试3次通过=ok 400默认不重试=ok 场景超时中止=ok')

// #172：批量写入原子化、幂等重放、dryRun 与结构化错误码
const tpBeforeBatch = (await api('/tp/api/testpoints')).body.total
const badBatchItems = Array.from({ length: 20 }, (_, i) => ({
  title: i === 9 ? '' : `批量原子测试点-${i + 1}`,
}))
const badBatchRes = await api('/tp/api/testpoints/batch', {
  method: 'POST',
  body: JSON.stringify({ items: badBatchItems }),
})
expect(
  badBatchRes.status === 422 &&
    badBatchRes.body.code === 'VALIDATION_FAILED' &&
    badBatchRes.body.failed?.[0]?.index === 9,
  `第10条非法应返回 VALIDATION_FAILED：${JSON.stringify(badBatchRes.body)}`,
)
const tpAfterFail = (await api('/tp/api/testpoints')).body.total
expect(tpAfterFail === tpBeforeBatch, `批量校验失败不应有任何写入：before=${tpBeforeBatch} after=${tpAfterFail}`)

const dryBatchRes = await api('/tp/api/testpoints/batch', {
  method: 'POST',
  body: JSON.stringify({ items: [{ title: 'DryRun测试点' }], dryRun: true }),
})
expect(dryBatchRes.status === 200 && dryBatchRes.body.dryRun === true && dryBatchRes.body.ok === true, 'dryRun 应返回 200')
expect((await api('/tp/api/testpoints')).body.total === tpBeforeBatch, 'dryRun 不应写入存储')

const reqId = `req-${Date.now()}`
const firstBatch = await api('/tp/api/testpoints/batch', {
  method: 'POST',
  body: JSON.stringify({ items: [{ title: '幂等测试点1' }, { title: '幂等测试点2' }], clientRequestId: reqId }),
})
const replayBatch = await api('/tp/api/testpoints/batch', {
  method: 'POST',
  body: JSON.stringify({ items: [{ title: '幂等测试点1' }, { title: '幂等测试点2' }], clientRequestId: reqId }),
})
expect(
  firstBatch.status === 201 &&
    replayBatch.status === 200 &&
    replayBatch.body.idempotentReplay === true &&
    replayBatch.body.items?.[0]?.id === firstBatch.body.items?.[0]?.id,
  `幂等重放异常：${JSON.stringify({ first: firstBatch.body, replay: replayBatch.body })}`,
)
expect(
  (await api('/tp/api/testpoints')).body.total === tpBeforeBatch + 2,
  '幂等重放不得重复写入测试点',
)

const dryInvalidBatch = await api('/tp/api/testpoints/batch', {
  method: 'POST',
  body: JSON.stringify({ items: [{ title: 'DryRun合法测试点' }, { title: '' }], dryRun: true }),
})
expect(
  dryInvalidBatch.status === 200 &&
    dryInvalidBatch.body.ok === false &&
    dryInvalidBatch.body.dryRun === true &&
    dryInvalidBatch.body.results?.[0]?.ok === true &&
    dryInvalidBatch.body.results?.[1]?.ok === false &&
    dryInvalidBatch.body.results?.[1]?.errors?.length === 1,
  `dryRun 应逐条返回校验结果：${JSON.stringify(dryInvalidBatch.body)}`,
)
expect((await api('/tp/api/testpoints')).body.total === tpBeforeBatch + 2, 'dryRun 有非法项时也不得写入')

const batchListCount = async (path) => {
  const listed = await api(path)
  if (Array.isArray(listed.body.items)) return listed.body.items.length
  if (typeof listed.body.total === 'number') return listed.body.total
  return listed.body.counts?.total
}
for (const [endpoint, listPath] of [
  ['testpoints', '/tp/api/testpoints'],
  ['cases', '/tp/api/cases'],
  ['business-rules', '/tp/api/business-rules'],
  ['clarifications', '/tp/api/clarifications'],
]) {
  const beforeEmpty = await batchListCount(listPath)
  const emptyRes = await api(`/tp/api/${endpoint}/batch`, {
    method: 'POST',
    body: JSON.stringify({ items: [] }),
  })
  expect(
    emptyRes.status === 422 &&
      emptyRes.body.code === 'VALIDATION_FAILED' &&
      emptyRes.body.recoverable === true &&
      typeof emptyRes.body.hint === 'string' &&
      emptyRes.body.hint.length > 0,
    `#172 空数组应返回结构化 VALIDATION_FAILED：${endpoint} ${JSON.stringify(emptyRes.body)}`,
  )
  expect((await batchListCount(listPath)) === beforeEmpty, `#172 空数组不得写入：${endpoint}`)
}

const tpCountBeforeTooMany = await batchListCount('/tp/api/testpoints')
const tooManyTestPoints = await api('/tp/api/testpoints/batch', {
  method: 'POST',
  body: JSON.stringify({ items: Array.from({ length: 51 }, (_, i) => ({ title: `超限测试点-${i + 1}` })) }),
})
expect(
  tooManyTestPoints.status === 422 &&
    tooManyTestPoints.body.code === 'BATCH_LIMIT_EXCEEDED' &&
    tooManyTestPoints.body.recoverable === true &&
    tooManyTestPoints.body.hint.includes('50'),
  `#172 超过上限应结构化拒绝：${JSON.stringify(tooManyTestPoints.body)}`,
)
expect((await batchListCount('/tp/api/testpoints')) === tpCountBeforeTooMany, '#172 超上限批量不得写入测试点')
const tooManyClarifications = await api('/tp/api/clarifications/batch', {
  method: 'POST',
  body: JSON.stringify({ items: Array.from({ length: 21 }, (_, i) => ({ title: `超限待澄清-${i + 1}` })) }),
})
expect(
  tooManyClarifications.status === 422 &&
    tooManyClarifications.body.code === 'BATCH_LIMIT_EXCEEDED' &&
    tooManyClarifications.body.hint.includes('20'),
  `#172 待澄清上限 20 应结构化拒绝：${JSON.stringify(tooManyClarifications.body)}`,
)

const clarBeforeBadRef = await batchListCount('/tp/api/clarifications')
const badRefRes = await api('/tp/api/clarifications/batch', {
  method: 'POST',
  body: JSON.stringify({
    items: [{ title: '引用合法的前条' }, { title: '引用不存在的模块', moduleId: 'MOD-999' }],
  }),
})
expect(
  badRefRes.status === 422 &&
    badRefRes.body.code === 'VALIDATION_FAILED' &&
    badRefRes.body.failed?.[0]?.index === 1 &&
    badRefRes.body.failed?.[0]?.code === 'REFERENCE_NOT_FOUND' &&
    badRefRes.body.failed?.[0]?.message.includes('MOD-999'),
  `#172 非法引用应返回 REFERENCE_NOT_FOUND 并整批拒绝：${JSON.stringify(badRefRes.body)}`,
)
expect((await batchListCount('/tp/api/clarifications')) === clarBeforeBadRef, '#172 非法引用不得写入任何待澄清')
console.log('- #172: 批量原子0残留=ok 幂等重放(含不重复写)=ok dryRun逐条=ok 空数组4接口=ok 超上限=ok 非法引用=ok 结构化错误码=ok')

// #169：AI 生成统一审阅闭环（支持 10 类资产、采纳/废弃/撤销）
const aiGenCaseRes = await fetch(`${base}/tp/api/cases`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-tp-token': token,
    'x-tp-session': 'sess-169-test',
  },
  body: JSON.stringify({ title: 'AI生成审阅用例', kind: 'api', priority: 'P1', steps: ['请求检查'] }),
})
expect(aiGenCaseRes.status === 201, 'AI 会话创建用例失败')
const aiCaseId = (await aiGenCaseRes.json()).item.id
const aiGensList = await api('/tp/api/ai/generations?kind=testcase')
const targetBatch = aiGensList.body.items.find((b) => b.sessionId === 'sess-169-test')
expect(
  aiGensList.status === 200 && targetBatch && targetBatch.items.some((i) => i.assetId === aiCaseId && i.status === 'draft'),
  `aigenerations 应记录 testcase 批次：${JSON.stringify(aiGensList.body)}`,
)
const acceptBatch = await api(`/tp/api/ai/generations/${targetBatch.id}/review`, {
  method: 'POST',
  body: JSON.stringify({ action: 'accept' }),
})
const acceptedCase = await api(`/tp/api/cases`)
expect(
  acceptBatch.status === 200 &&
    acceptBatch.body.item.items[0].status === 'accepted' &&
    acceptedCase.body.items.find((c) => c.id === aiCaseId)?.status === 'confirmed',
  '审阅采纳应同步将用例设为 confirmed',
)
const undoBatch = await api(`/tp/api/ai/generations/${targetBatch.id}/undo`, { method: 'POST', body: '{}' })
const undoneCase = await api(`/tp/api/cases`)
expect(
  undoBatch.status === 200 &&
    undoBatch.body.item.items[0].status === 'draft' &&
    undoneCase.body.items.find((c) => c.id === aiCaseId)?.status === 'draft',
  '审阅撤销应将用例恢复为 draft',
)
console.log(`- #169: aigenerations=${targetBatch.id} 采纳=confirmed 撤销=draft`)

// #170：AI 调用 provenance 采集、参数脱敏与 ai.tool_write 审计
const invRes = await api('/tp/api/ai/invocations', {
  method: 'POST',
  body: JSON.stringify({
    source: 'tool',
    toolName: 'create_test_points',
    sessionId: 'sess-170-test',
    paramsSummary: JSON.stringify({ token: 'secret-token-170', count: 3 }),
    resultSummary: { createdIds: ['TP-001'], count: 1, status: 'success' },
    ms: 42,
    status: 'success',
    isWrite: true,
  }),
})
expect(
  invRes.status === 201 &&
    !invRes.body.item.paramsSummary.includes('secret-token-170') &&
    invRes.body.item.paramsSummary.includes('***'),
  `AI provenance 应脱敏：${JSON.stringify(invRes.body)}`,
)
const invList = await api('/tp/api/ai/invocations?status=success')
expect(invList.status === 200 && invList.body.items.some((i) => i.id === invRes.body.item.id), 'AI invocations 查询失败')
const auditList170 = await api('/tp/api/audit')
expect(
  auditList170.body.items.some((a) => a.action === 'ai.tool_write' && a.target === 'create_test_points'),
  'AI 写操作应写入 ai.tool_write 审计日志',
)
console.log(`- #170: provenance=${invRes.body.item.id} 脱敏=ok 审计=ai.tool_write`)

// #177：列表排序与保存视图 CRUD
const sortedRuns = await api('/tp/api/runs?sort=id:asc&limit=5')
expect(sortedRuns.status === 200 && sortedRuns.body.items.length >= 2 && sortedRuns.body.items[0].id <= sortedRuns.body.items[1].id, '#177 runs sort=id:asc 应按编号升序')
const viewCreate = await api('/tp/api/views', {
  method: 'POST',
  body: JSON.stringify({ pageKey: 'runs', name: '失败运行', query: { search: '', conditions: [{ field: 'status', op: 'eq', value: 'failed' }] }, sort: 'startedAt:desc', isDefault: true }),
})
expect(viewCreate.status === 201 && viewCreate.body.item.id.startsWith('VIEW-'), '#177 保存视图应返回 201')
const viewList = await api('/tp/api/views?pageKey=runs')
expect(viewList.status === 200 && viewList.body.items.some((v) => v.id === viewCreate.body.item.id && v.isDefault === true), '#177 视图列表应含默认视图')
const viewDel = await api(`/tp/api/views/${viewCreate.body.item.id}`, { method: 'DELETE' })
expect(viewDel.status === 200, '#177 删除视图应返回 200')
console.log(`- #177: sort=id:asc view=${viewCreate.body.item.id} crud=ok`)

// #162：跨资产全局搜索与敏感字段排除、禁用模块排除
const searchApi = await api('/tp/api/search?q=API-001')
expect(searchApi.status === 200 && searchApi.body.items.some((i) => i.type === 'interface' && i.id === 'API-001'), '#162 搜索应命中 API-001')
const searchRun = await api('/tp/api/search?q=RUN-')
expect(searchRun.status === 200 && searchRun.body.items.some((i) => i.type === 'run'), '#162 搜索应命中运行记录')
const searchJson = JSON.stringify(searchRun.body)
expect(!searchJson.includes('secret-header-value') && !searchJson.includes('authorization'), '#162 搜索结果不得泄露敏感请求头')
await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { defect: false } }) })
const searchDefectWhenDisabled = await api('/tp/api/search?q=BUG-')
expect(searchDefectWhenDisabled.status === 200 && !searchDefectWhenDisabled.body.items.some((i) => i.type === 'defect'), '#162 关闭缺陷模块后不应返回 defect')
await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { defect: true } }) })
console.log(`- #162: search(API-001)=${searchApi.body.items.length} search(RUN)=${searchRun.body.items.length} 脱敏/模块隔离=ok`)

// #187：功能用例 <-> Web 脚本双向关联 + rebind + runs?caseId
const webLink1 = await api('/tp/api/webscripts', {
  method: 'POST',
  body: JSON.stringify({ name: '关联用例脚本1', source: 'await page.goto("http://127.0.0.1:4173")', sourceCaseId: funcCase.body.item.id }),
})
expect(webLink1.status === 201 && webLink1.body.item.sourceCaseId === funcCase.body.item.id, '#187 应建立 sourceCaseId 关联')
const webLinkConflict = await api('/tp/api/webscripts', {
  method: 'POST',
  body: JSON.stringify({ name: '冲突脚本', source: 'await page.goto("http://127.0.0.1:4173")', sourceCaseId: funcCase.body.item.id }),
})
expect(webLinkConflict.status === 409, '#187 未传 rebind 时应返回 409')
const webLinkRebind = await api('/tp/api/webscripts', {
  method: 'POST',
  body: JSON.stringify({ name: '改绑脚本2', source: 'await page.goto("http://127.0.0.1:4173")', sourceCaseId: funcCase.body.item.id, rebind: true }),
})
expect(webLinkRebind.status === 201 && webLinkRebind.body.item.id !== webLink1.body.item.id, '#187 rebind=true 应新建并改绑')
const caseAfterRebind = await api('/tp/api/cases')
const reboundCase = caseAfterRebind.body.items.find((c) => c.id === funcCase.body.item.id)
expect(reboundCase?.webScriptId === webLinkRebind.body.item.id, '#187 用例应指向新脚本')
console.log(`- #187: link=${webLink1.body.item.id} conflict=409 rebind=${webLinkRebind.body.item.id}`)

// #188：批量生成 Web 脚本批次、进度判定与结束批次
const batchCreate = await api('/tp/api/automation-batches', {
  method: 'POST',
  body: JSON.stringify({ name: '回归批次1', docId: doc.body.item.id, caseIds: [funcCase.body.item.id] }),
})
expect(batchCreate.status === 201 && batchCreate.body.item.id.startsWith('ABATCH-'), '#188 应创建批次')
const batchList1 = await api('/tp/api/automation-batches')
const batchEntry1 = batchList1.body.items.find((b) => b.id === batchCreate.body.item.id)
expect(batchEntry1 && batchEntry1.counts.total === 1, '#188 批次计数应准确')
const batchFinish = await api(`/tp/api/automation-batches/${batchCreate.body.item.id}/finish`, { method: 'POST' })
expect(batchFinish.status === 200 && batchFinish.body.item.status === 'finished', '#188 结束批次应返回 finished')
console.log(`- #188: batch=${batchCreate.body.item.id} generated=${batchEntry1.counts.generated} finish=ok`)

// #163：节点流步骤前后置 JS 脚本沙箱与模板试跑
const testPreScript = await api('/tp/api/scenarios/test-script', {
  method: 'POST',
  body: JSON.stringify({
    phase: 'pre',
    script: "const s = crypto.hmacSha256('k', 'msg'); request.headers['X-Sig'] = s; variables.set('sig', s); console.log('ok', s);",
  }),
})
expect(testPreScript.status === 200 && testPreScript.body.result.ok === true && testPreScript.body.result.variables.sig.length === 64, '#163 前置脚本应可执行 HMAC 并写变量')
const testBlockedScript = await api('/tp/api/scenarios/test-script', {
  method: 'POST',
  body: JSON.stringify({ phase: 'pre', script: "const fs = require('fs');" }),
})
expect(testBlockedScript.status === 200 && testBlockedScript.body.result.ok === false, '#163 沙箱应禁止 require')
const testHugeScript = await api('/tp/api/scenarios/test-script', {
  method: 'POST',
  body: JSON.stringify({ phase: 'pre', script: 'a'.repeat(21_000) }),
})
expect(testHugeScript.status === 422, '#163 超过 20KB 应返回 422')
console.log(`- #163: hmac=ok requireBlocked=ok oversize=422`)

// #163 AC5：节点流真实执行后的 Markdown / HTML / JSON 报告都应包含脚本执行日志摘要（报告只展示前 12 条）。
const scriptReportEnv = await api('/tp/api/environments', {
  method: 'POST',
  body: JSON.stringify({ name: '脚本日志摘要环境', baseUrl: 'http://127.0.0.1:4173' }),
})
const scriptReportOk = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({ name: '脚本日志摘要成功目标', method: 'GET', path: '/health' }),
})
const scriptReportFail = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({ name: '脚本日志摘要失败目标', method: 'GET', path: '/script-log-summary-not-found' }),
})
expect(scriptReportEnv.status === 201 && scriptReportOk.status === 201 && scriptReportFail.status === 201, '#163 报告日志测试夹具创建失败')
const scriptReportScenario = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '脚本日志摘要报告',
    steps: [
      {
        name: '签名请求',
        kind: 'request',
        interfaceId: scriptReportOk.body.item.id,
        preScript: "console.log('pre-log', '准备签名'); variables.set('signed', 'yes')",
        postScript: "console.log('post-log', '响应', response.status)",
      },
      {
        name: '失败后清理',
        kind: 'request',
        interfaceId: scriptReportFail.body.item.id,
        postScriptAlways: true,
        preScript: "console.log('pre-failure', '准备清理')",
        postScript: "console.log('cleanup-log', '开始清理'); throw new Error('cleanup boom')",
      },
    ],
  }),
})
expect(
  scriptReportScenario.status === 200 &&
    scriptReportScenario.body.item.steps[0].preScript?.includes('pre-log') &&
    scriptReportScenario.body.item.steps[1].postScriptAlways === true,
  `#163 脚本日志报告场景创建或脚本字段落盘失败：${JSON.stringify(scriptReportScenario.body)}`,
)
await api(`/tp/api/scenarios/${scriptReportScenario.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
const scriptReportRun = await api(`/tp/api/scenarios/${scriptReportScenario.body.item.id}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: scriptReportEnv.body.item.id }),
})
const scriptReportSteps = scriptReportRun.body.run?.steps ?? []
expect(
  scriptReportRun.status === 200 &&
    scriptReportRun.body.run.status === 'failed' &&
    scriptReportSteps.length === 2 &&
    scriptReportSteps[0].status === 'passed' &&
    scriptReportSteps[0].scriptLogs?.length === 2 &&
    scriptReportSteps[0].scriptLogs.includes('[pre] pre-log 准备签名') &&
    scriptReportSteps[0].scriptLogs.includes('[post] post-log 响应 200') &&
    scriptReportSteps[1].status === 'failed' &&
    scriptReportSteps[1].statusCode === 404 &&
    scriptReportSteps[1].scriptLogs?.length === 3 &&
    scriptReportSteps[1].scriptLogs.includes('[pre] pre-failure 准备清理') &&
    scriptReportSteps[1].scriptLogs.includes('[post] cleanup-log 开始清理') &&
    scriptReportSteps[1].scriptLogs.includes('[post-error] Error: cleanup boom'),
  `#163 脚本日志未按阶段落盘：${JSON.stringify({ status: scriptReportRun.status, run: scriptReportRun.body.run })}`,
)
const scriptReportMd = await api(`/tp/api/runs/${scriptReportRun.body.run.id}/report?format=md`)
const scriptReportMdText = String(scriptReportMd.body.content ?? '')
expect(
  scriptReportMd.status === 200 &&
    scriptReportMdText.includes('## 脚本执行日志摘要') &&
    scriptReportMdText.includes('### N1 签名请求') &&
    scriptReportMdText.includes('共 2 条（前置 1 / 后置 1 / 后置错误 0）') &&
    scriptReportMdText.includes('[pre] pre-log 准备签名') &&
    scriptReportMdText.includes('[post] post-log 响应 200') &&
    scriptReportMdText.includes('### N2 失败后清理') &&
    scriptReportMdText.includes('共 3 条（前置 1 / 后置 1 / 后置错误 1）') &&
    scriptReportMdText.includes('[post-error] Error: cleanup boom') &&
    scriptReportMdText.indexOf('## 脚本执行日志摘要') > scriptReportMdText.indexOf('## 执行步骤'),
  '#163 Markdown 报告缺少脚本执行日志摘要',
)
const scriptReportHtml = await api(`/tp/api/runs/${scriptReportRun.body.run.id}/report?format=html`)
const scriptReportHtmlText = String(scriptReportHtml.body.content ?? '')
expect(
  scriptReportHtml.status === 200 &&
    scriptReportHtmlText.includes('<h2>脚本执行日志摘要</h2>') &&
    scriptReportHtmlText.includes('<h3>N1 签名请求</h3>') &&
    scriptReportHtmlText.includes('[pre] pre-log 准备签名') &&
    scriptReportHtmlText.includes('[post-error] Error: cleanup boom') &&
    scriptReportHtmlText.indexOf('<h2>脚本执行日志摘要</h2>') > scriptReportHtmlText.indexOf('<h2>执行步骤</h2>'),
  '#163 HTML 报告缺少脚本执行日志摘要',
)
const scriptReportJson = await api(`/tp/api/runs/${scriptReportRun.body.run.id}/report?format=json`)
let scriptReportParsed = null
try {
  scriptReportParsed = JSON.parse(String(scriptReportJson.body.content ?? ''))
} catch {
  scriptReportParsed = null
}
expect(
  scriptReportJson.status === 200 &&
    scriptReportParsed?.scriptLogSummary?.length === 2 &&
    scriptReportParsed.scriptLogSummary[0].total === 2 &&
    scriptReportParsed.scriptLogSummary[0].pre === 1 &&
    scriptReportParsed.scriptLogSummary[0].post === 1 &&
    scriptReportParsed.scriptLogSummary[1].postError === 1 &&
    scriptReportParsed.scriptLogSummary[1].lines.includes('[post-error] Error: cleanup boom') &&
    scriptReportParsed.run.steps[1].scriptLogs.length === 3,
  '#163 JSON 报告缺少结构化脚本执行日志摘要',
)
const scriptReportEditedSteps = scriptReportScenario.body.item.steps.map((step, index) => {
  if (index !== 0) return step
  const { preScript: _pre, postScript: _post, ...withoutScripts } = step
  return withoutScripts
})
const scriptReportEdited = await api(`/tp/api/scenarios/${scriptReportScenario.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ steps: scriptReportEditedSteps }),
})
expect(
  scriptReportEdited.status === 200 &&
    !Object.hasOwn(scriptReportEdited.body.item.steps[0], 'preScript') &&
    !Object.hasOwn(scriptReportEdited.body.item.steps[0], 'postScript') &&
    scriptReportEdited.body.item.steps[1].postScriptAlways === true,
  `#163 更新流程未正确保存/清空脚本字段：${JSON.stringify(scriptReportEdited.body)}`,
)
console.log(`- #163 report: run=${scriptReportRun.body.run.id} steps=${scriptReportSteps.length} md/html/json=ok post-error=ok`)

// #164：性能基线设置、对比与移除
const p164Scn = await api('/tp/api/perf/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '基线压测场景', method: 'GET', url: 'http://127.0.0.1:4173/health', vus: 2, durationSec: 1, sla: { maxP95Ms: 500, maxP99Ms: 1000, maxErrorRate: 0.05 } }),
})
const p164Run = await api(`/tp/api/perf/scenarios/${p164Scn.body.item.id}/run`, { method: 'POST', body: JSON.stringify({}) })
const baseSet = await api(`/tp/api/perf/scenarios/${p164Scn.body.item.id}/baseline`, {
  method: 'POST',
  body: JSON.stringify({ runId: p164Run.body.run.id, note: '初始基线' }),
})
expect(baseSet.status === 201 && baseSet.body.item.id.startsWith('PBASE-'), `#164 设置基线应返回 201: ${JSON.stringify(baseSet.body)}`)
const baseCompare = await api(`/tp/api/perf/runs/${p164Run.body.run.id}/compare`)
expect(baseCompare.status === 200 && baseCompare.body.hasBaseline === true && baseCompare.body.diff.p95DeltaMs === 0, '#164 自对比差值应为 0')
const p164OtherScn = await api('/tp/api/perf/scenarios', {
  method: 'POST',
  body: JSON.stringify({ name: '基线对照场景', method: 'GET', url: 'http://127.0.0.1:4173/health', vus: 1, durationSec: 1 }),
})
const p164OtherRun = await api(`/tp/api/perf/scenarios/${p164OtherScn.body.item.id}/run`, { method: 'POST', body: JSON.stringify({}) })
const baseExplicit = await api(`/tp/api/perf/runs/${p164Run.body.run.id}/compare?baselineRunId=${p164OtherRun.body.run.id}`)
expect(
  baseExplicit.status === 200 &&
    baseExplicit.body.hasBaseline === true &&
    baseExplicit.body.baseline.id === p164OtherRun.body.run.id &&
    baseExplicit.body.diff.scenarioMismatch === true,
  `#164 显式选择跨场景基线应返回 scenarioMismatch: ${JSON.stringify(baseExplicit.body)}`,
)
const baseMissing = await api(`/tp/api/perf/runs/${p164Run.body.run.id}/compare?baselineRunId=RUN-999999`)
expect(
  baseMissing.status === 200 &&
    baseMissing.body.hasBaseline === false &&
    baseMissing.body.baselineMissing === true &&
    baseMissing.body.message.includes('RUN-999999'),
  `#164 缺失基线应返回可解释的 baselineMissing: ${JSON.stringify(baseMissing.body)}`,
)
const baseDel = await api(`/tp/api/perf/scenarios/${p164Scn.body.item.id}/baseline`, { method: 'DELETE' })
expect(baseDel.status === 200 && baseDel.body.deleted === 1, '#164 删除基线应返回 200')
console.log(`- #164: baseline=${baseSet.body.item.id} compare=ok explicit=ok missing=ok delete=ok`)

// #166：OpenAPI 契约来源、三方合并预览、字段应用与回滚
const oas1 = JSON.stringify({
  openapi: '3.0.0',
  info: { title: '契约同步测试', version: '1.0.0' },
  paths: { '/sync/ping': { get: { summary: '初始摘要', responses: { '200': { description: 'ok' } } } } },
})
const cimp1 = await api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: oas1, fileName: 'sync.json' }) })
expect(cimp1.status === 200 && Boolean(cimp1.body.sourceId), '#166 首次导入应创建 CSRC 来源')
const csrcList = await api('/tp/api/contracts/sources')
expect(csrcList.status === 200 && csrcList.body.items.some((s) => s.id === cimp1.body.sourceId), '#166 契约来源列表应包含 CSRC')
const oas2 = JSON.stringify({
  openapi: '3.0.0',
  info: { title: '契约同步测试', version: '1.1.0' },
  paths: { '/sync/ping': { get: { summary: '更新后摘要', responses: { '200': { description: 'ok' } } } } },
})
const cprev = await api('/tp/api/interfaces/import', {
  method: 'POST',
  body: JSON.stringify({ content: oas2, fileName: 'sync.json', sourceId: cimp1.body.sourceId, mode: 'preview' }),
})
expect(cprev.status === 200 && cprev.body.updated.length === 1 && cprev.body.updated[0].changes.some((c) => c.field === 'summary'), '#166 preview 应返回 summary 差异')
const targetApiId = cprev.body.updated[0].interfaceId
const capply = await api('/tp/api/interfaces/import', {
  method: 'POST',
  body: JSON.stringify({ content: oas2, fileName: 'sync.json', sourceId: cimp1.body.sourceId, mode: 'apply', selectedFields: [{ interfaceId: targetApiId, field: 'summary' }] }),
})
expect(capply.status === 200 && Boolean(capply.body.sessionId), '#166 apply 应返回 CIMP 会话')
const crollback = await api(`/tp/api/contracts/imports/${capply.body.sessionId}/rollback`, { method: 'POST' })
expect(crollback.status === 200 && crollback.body.revertedCount === 1, '#166 回滚应恢复 1 个字段')
console.log(`- #166: source=${cimp1.body.sourceId} session=${capply.body.sessionId} preview/apply/rollback=ok`)

// #189：功能用例 <-> APP 自动化脚本双向关联 + create_app_case 工具
{
  const appCase = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({ title: 'APP 联动验证用例', kind: 'manual', priority: 'P1', steps: ['启动 App', '点击登录'] }),
  })
  expect(appCase.status === 201, `#189 创建功能用例失败：${appCase.status}`)
  const caseId189 = appCase.body.item.id
  const cliRes189 = await api('/tp/api/appscripts', {
    method: 'POST',
    headers: { 'x-tp-cli': '1' },
    body: JSON.stringify({
      name: '联动生成的 APP 脚本',
      platform: 'android',
      sourceCaseId: caseId189,
      source: 'export default async function ({ driver }) { await driver.$("~login").click() }',
    }),
  })
  expect(cliRes189.status === 201, `#189 CLI 创建 APP 脚本失败：${JSON.stringify(cliRes189.body)}`)
  const appScriptId1 = cliRes189.body.item.id
  expect(cliRes189.body.item.sourceCaseId === caseId189, '#189 AppScript 应记录 sourceCaseId')
  const caseAfter1 = (await api('/tp/api/cases')).body.items.find((c) => c.id === caseId189)
  expect(caseAfter1?.appScriptId === appScriptId1, '#189 TestCase 应回填 appScriptId')
  const conflict189 = await api('/tp/api/appscripts', {
    method: 'POST',
    body: JSON.stringify({ name: '冲突脚本', source: '// conflict', sourceCaseId: caseId189 }),
  })
  expect(conflict189.status === 409, `#189 未传 rebind 应 409，实际 ${conflict189.status}`)
  const rebind189 = await api('/tp/api/appscripts', {
    method: 'POST',
    body: JSON.stringify({ name: '改绑脚本', source: '// rebind', sourceCaseId: caseId189, rebind: true }),
  })
  expect(rebind189.status === 201 && rebind189.body.item.id !== appScriptId1, '#189 rebind 应创建新脚本')
  const caseAfter2 = (await api('/tp/api/cases')).body.items.find((c) => c.id === caseId189)
  expect(caseAfter2?.appScriptId === rebind189.body.item.id, '#189 TestCase 应改绑为新 APP 脚本')
  console.log(`- #189: link=${appScriptId1} conflict=409 rebind=${rebind189.body.item.id}`)
}

// #263：8 张工作区表 Zod Schema 必须保留非默认工作区 projectId，避免反序列化剥离导致串库。
{
  const wsId263 = '2f75f3c8-0f53-4796-a01a-6045d810b4d7'
  const now263 = new Date().toISOString()
  const meta263 = { createdAt: now263, updatedAt: now263, createdBy: 'human' }
  const samples263 = {
    webflows: { id: 'FLOW-901', projectId: wsId263, name: 'flow', content: '//', meta: meta263 },
    perfscenarios: { id: 'PERF-901', projectId: wsId263, name: 'perf', url: 'http://127.0.0.1:8080', meta: meta263 },
    perfdatasets: { id: 'PDATA-901', projectId: wsId263, name: 'ds', rows: [{ k: 'v' }], meta: meta263 },
    devices: { id: 'DEV-901', projectId: wsId263, name: 'dev', meta: meta263 },
    appscripts: { id: 'APP-901', projectId: wsId263, name: 'app', meta: meta263 },
    appflows: { id: 'AFLOW-901', projectId: wsId263, name: 'aflow', meta: meta263 },
    auditlogs: { id: 'AUD-901', projectId: wsId263, at: now263, action: 'test', target: 't' },
    dependencymaps: {
      id: 'MAP-ABCD',
      projectId: wsId263,
      sourceInterfaceId: 'API-001',
      sourceField: 'id',
      targetInterfaceId: 'API-002',
      targetParam: 'id',
      targetIn: 'query',
      meta: meta263,
    },
  }
  for (const [tableName, sample] of Object.entries(samples263)) {
    const schema = capturedDomainTables?.[tableName]?.valueSchema
    expect(Boolean(schema), `#263 未找到表 ${tableName} 的 valueSchema`)
    const parsed = schema.parse(sample)
    expect(parsed.projectId === wsId263, `#263 ${tableName} 反序列化丢失 projectId：${parsed.projectId}`)
  }
  console.log(`- #263: ${Object.keys(samples263).length} tables preserve non-default projectId`)
}

// #275：全局安全硬防线（L3 不可写、工作区白名单粒度、默认 AI 外发开关）
{
  const secInit = await api('/tp/api/security/config')
  expect(
    secInit.status === 200 &&
      secInit.body.globalLimits.dbMaxRows === 500 &&
      secInit.body.globalLimits.appProdExecutionEnabled === false &&
      secInit.body.workspaceSecurity.aiEgress.sqlResults === false &&
      secInit.body.workspaceSecurity.aiEgress.screenshotsAndTraces === false,
    `#275 默认安全配置应取最严默认值：${JSON.stringify(secInit.body)}`,
  )

  const aiLimit = await api('/tp/api/security/limits', {
    method: 'PATCH',
    headers: { 'x-tp-session': 'sess-ai-l3' },
    body: JSON.stringify({ dbMaxRows: 1000 }),
  })
  expect(aiLimit.status === 403 && aiLimit.body.code === 'L3_FORBIDDEN', `#275 AI 写全局限流应 403 L3_FORBIDDEN：${JSON.stringify(aiLimit.body)}`)

  const cliDb = await api('/tp/api/db/connections', {
    method: 'POST',
    headers: { 'x-tp-cli': '1' },
    body: JSON.stringify({ name: 'CLI禁止建库', kind: 'sqlite', path: '/tmp/nonexistent.db' }),
  })
  expect(cliDb.status === 403 && cliDb.body.code === 'L3_FORBIDDEN', `#275 CLI 建库应 403 L3_FORBIDDEN：${JSON.stringify(cliDb.body)}`)

  const badTld = await api('/tp/api/security/allowlist', {
    method: 'POST',
    body: JSON.stringify({ kind: 'domain', pattern: '*.com' }),
  })
  expect(badTld.status === 422, `#275 禁止顶级域通配：${JSON.stringify(badTld.body)}`)

  const badSlash8 = await api('/tp/api/security/allowlist', {
    method: 'POST',
    body: JSON.stringify({ kind: 'cidr', pattern: '10.0.0.0/8' }),
  })
  expect(badSlash8.status === 422, `#275 禁止 /8 超宽网段：${JSON.stringify(badSlash8.body)}`)

  const needConfirm16 = await api('/tp/api/security/allowlist', {
    method: 'POST',
    body: JSON.stringify({ kind: 'cidr', pattern: '10.20.0.0/16' }),
  })
  expect(needConfirm16.status === 422 && needConfirm16.body.code === 'REQUIRE_STRONG_CONFIRM', `#275 /16 需强确认：${JSON.stringify(needConfirm16.body)}`)

  const ok24 = await api('/tp/api/security/allowlist', {
    method: 'POST',
    body: JSON.stringify({ kind: 'cidr', pattern: '10.20.30.0/24', note: '测试内网' }),
  })
  expect(ok24.status === 201 && ok24.body.entry.pattern === '10.20.30.0/24', `#275 /24 白名单添加失败：${JSON.stringify(ok24.body)}`)

  const badEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: '未放行外网', baseUrl: 'https://unlisted.example.org' }),
  })
  expect(badEnv.status === 422 && badEnv.body.code === 'ALLOWLIST_BLOCKED', `#275 未在白名单应返回 ALLOWLIST_BLOCKED：${JSON.stringify(badEnv.body)}`)

  const delOk24 = await api(`/tp/api/security/allowlist/${ok24.body.entry.id}`, { method: 'DELETE' })
  expect(delOk24.status === 200 && delOk24.body.ok === true, `#275 删除白名单失败：${JSON.stringify(delOk24)}`)

  const redAdd = await api('/tp/api/security/redact-rules', {
    method: 'POST',
    body: JSON.stringify({ fieldName: 'id_number', pattern: '\\d{18}' }),
  })
  expect(redAdd.status === 201 && redAdd.body.rule?.id, `#275 新增脱敏规则失败：${JSON.stringify(redAdd)}`)
  const redDel = await api(`/tp/api/security/redact-rules/${redAdd.body.rule.id}`, { method: 'DELETE' })
  expect(redDel.status === 200 && redDel.body.ok === true, `#275 删除脱敏规则失败：${JSON.stringify(redDel)}`)

  console.log('- #275: L3 origin guard, allowlist CIDR/domain rules & AI egress defaults ok')
}

// #276：数据治理与无损迁移（乐观锁冲突、强引用删保、备份排除安全配置与暂停计划）
{
  const c276 = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({ title: '乐观锁测试276', steps: ['s1'], expected: 'e1', kind: 'manual', priority: 'P1' }),
  })
  expect(c276.status === 201, `#276 创建用例失败：${JSON.stringify(c276.body)}`)
  const p1 = await api(`/tp/api/cases/${c276.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: '乐观锁更新276', version: c276.body.item.version ?? 1 }),
  })
  expect(p1.status === 200 && p1.body.item.version === 2, `#276 版本号应递增为 2：${JSON.stringify(p1.body)}`)
  const conflict = await api(`/tp/api/cases/${c276.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: '旧版本覆盖', version: 1 }),
  })
  expect(conflict.status === 409 && conflict.body.code === 'VERSION_CONFLICT', `#276 乐观锁冲突应 409：${JSON.stringify(conflict.body)}`)

  const delBlockedRun = await api(`/tp/api/runs/${defect.body.item.runId}`, { method: 'DELETE' })
  expect(delBlockedRun.status === 409 && delBlockedRun.body.code === 'STRONG_REFERENCE_BLOCKED', `#276 被缺陷引用的运行记录应禁删：${JSON.stringify(delBlockedRun.body)}`)

  const bk = await api('/tp/api/backup')
  expect(
    bk.status === 200 &&
      !Object.keys(bk.body.tables?.settings ?? {}).some(
        (k) => k.startsWith('security:') || k.startsWith('cred-') || k.startsWith('cred:') || k === 'global-security-limits',
      ),
    '#276 备份应排除工作区安全配置、硬凭证与全局限流参数',
  )
  console.log('- #276: optimistic lock, strong reference protection & backup security isolation ok')
}

// #277：L2/L1 硬凭证、AI 写入批次（>50 摘要确认与部分撤销）、防篡改审计日志与 CLI 产物校验
{
  const aiIssue = await api('/tp/api/credentials/issue', {
    method: 'POST',
    headers: { 'x-tp-cli': '1' },
    body: JSON.stringify({ kind: 'l2_onetime', action: 'ai_batch_revert', targetId: 'AIB-1' }),
  })
  expect(aiIssue.status === 403 && aiIssue.body.code === 'L3_FORBIDDEN', `#277 AI/CLI 不可自造凭证：${JSON.stringify(aiIssue.body)}`)

  const over50 = await api('/tp/api/ai-batches', {
    method: 'POST',
    body: JSON.stringify({ skill: 'requirement-design', objectType: 'case', totalCount: 55 }),
  })
  expect(over50.status === 403 && over50.body.code === 'L2_CREDENTIAL_REQUIRED', `#277 超 50 条未带凭证应拦截：${JSON.stringify(over50.body)}`)

  const l1Cred = await api('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l1_batch_confirm', action: 'ai_batch_write', targetId: 'requirement-design' }),
  })
  expect(l1Cred.status === 201, `#277 签发 L1 凭证失败：${JSON.stringify(l1Cred.body)}`)

  const cAi1 = await api('/tp/api/cases', {
    method: 'POST',
    headers: { 'x-tp-cli': '1' },
    body: JSON.stringify({ title: 'AI草稿1', steps: ['s'], expected: 'e', kind: 'manual', priority: 'P1' }),
  })
  const cAi2 = await api('/tp/api/cases', {
    method: 'POST',
    headers: { 'x-tp-cli': '1' },
    body: JSON.stringify({ title: 'AI草稿2-人工编辑', steps: ['s'], expected: 'e', kind: 'manual', priority: 'P1' }),
  })
  expect(cAi1.body.item.createdBy === 'ai' && cAi2.body.item.createdBy === 'ai', '#277 CLI 创建用例应标记 createdBy=ai')

  // 人工编辑 cAi2，整批撤销时应跳过 cAi2 并标 partial_reverted
  await api(`/tp/api/cases/${cAi2.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: 'AI草稿2-人工已改' }),
  })

  const batchOk = await api('/tp/api/ai-batches', {
    method: 'POST',
    body: JSON.stringify({
      skill: 'requirement-design',
      objectType: 'case',
      totalCount: 55,
      targetIds: [cAi1.body.item.id, cAi2.body.item.id],
      credentialId: l1Cred.body.credential.id,
    }),
  })
  expect(batchOk.status === 201, `#277 带凭证建批次失败：${JSON.stringify(batchOk.body)}`)

  const l2Cred = await api('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l2_onetime', action: 'ai_batch_revert', targetId: batchOk.body.batch.id }),
  })
  const revertRes = await api(`/tp/api/ai-batches/${batchOk.body.batch.id}/revert`, {
    method: 'POST',
    body: JSON.stringify({ credentialId: l2Cred.body.credential.id }),
  })
  expect(
    revertRes.status === 200 &&
      revertRes.body.batch.status === 'partial_reverted' &&
      revertRes.body.revertedCount === 1 &&
      revertRes.body.skippedItems.length === 1 &&
      revertRes.body.skippedItems[0].id === cAi2.body.item.id,
    `#277 部分撤销逻辑异常：${JSON.stringify(revertRes.body)}`,
  )

  const tamperAudit = await api('/tp/api/audit-logs', { method: 'DELETE' })
  expect(tamperAudit.status === 403 && tamperAudit.body.code === 'L3_FORBIDDEN', '#277 审计日志应禁止删除')

  console.log('- #277: hard credentials, >50 batch confirm, partial_reverted & tamper-proof audit ok')
}

// #278：环境三域隔离（api/web/perf）与缺陷管理默认开启
{
  const defSettings = await api('/tp/api/settings')
  expect(defSettings.status === 200 && defSettings.body.settings.modules.defect === true, `#278 缺陷管理应默认开启：${JSON.stringify(defSettings.body)}`)

  const webEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ scope: 'web', name: 'Web前端环境', baseUrl: 'http://127.0.0.1:4173' }),
  })
  const perfEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ scope: 'perf', name: 'Web前端环境', baseUrl: 'http://127.0.0.1:4173' }),
  })
  expect(webEnv.status === 201 && perfEnv.status === 201, '#278 不同域允许同名环境且互不干扰')

  const webList = await api('/tp/api/environments?scope=web')
  const perfList = await api('/tp/api/environments?scope=perf')
  expect(
    webList.body.items.some((e) => e.id === webEnv.body.item.id) &&
      !webList.body.items.some((e) => e.id === perfEnv.body.item.id) &&
      perfList.body.items.some((e) => e.id === perfEnv.body.item.id),
    '#278 环境按 scope 严格隔离',
  )
  await api(`/tp/api/environments/${webEnv.body.item.id}`, { method: 'DELETE' })
  await api(`/tp/api/environments/${perfEnv.body.item.id}`, { method: 'DELETE' })
  console.log('- #278: 3-domain environment isolation & default defect module enabled ok')
}

// #279：功能测试 P0（结构化用例、AI 预评审 3 项判据、L2 批量通过、修改已通过用例保留快照）
{
  const legacyCreate = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({ title: '仅旧步骤创建279', steps: ['打开登录页', '检查工作台'] }),
  })
  expect(
    legacyCreate.status === 201 &&
      legacyCreate.body.item.steps.length === 2 &&
      legacyCreate.body.item.structuredSteps?.length === 2 &&
      legacyCreate.body.item.structuredSteps[1].action === '检查工作台',
    `#279 只传旧 steps 创建应补齐结构化步骤：${JSON.stringify(legacyCreate.body)}`,
  )
  await api(`/tp/api/cases/${legacyCreate.body.item.id}`, { method: 'DELETE' })

  const c279 = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: '结构化用例279',
      preconditions: '用户已登录',
      testData: '{"user":"alice"}',
      tags: ['核心'],
      steps: ['打开首页'],
      structuredSteps: [{ seq: 1, action: '打开首页', expected: '展示工作台' }],
      kind: 'manual',
      priority: 'P0',
    }),
  })
  expect(c279.status === 201 && c279.body.item.preconditions === '用户已登录', '#279 结构化字段保存失败')

  const preRev = await api(`/tp/api/cases/${c279.body.item.id}/submit-review`, { method: 'POST' })
  expect(
    preRev.status === 200 &&
      preRev.body.aiPreReview?.specCompliant === true &&
      preRev.body.aiPreReview.coverageOk === false &&
      preRev.body.aiPreReview.noDuplicate === true &&
      typeof preRev.body.aiPreReview.summary === 'string',
    `#279 AI 预评审应返回真实 3 项判据：${JSON.stringify(preRev.body.aiPreReview)}`,
  )

  const rejected279 = await api(`/tp/api/cases/${c279.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      review: 'rejected',
      reviewStage: 'rejected',
      rejectReason: '缺少异常分支与边界数据',
      expectedVersion: preRev.body.item.version,
    }),
  })
  expect(
    rejected279.status === 200 && rejected279.body.item.review === 'rejected' && rejected279.body.item.reviewStage === 'rejected',
    `#279 应能带原因打回修订：${JSON.stringify(rejected279.body)}`,
  )
  const revised279 = await api(`/tp/api/cases/${c279.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      title: '结构化用例279-按打回意见修订',
      steps: ['打开首页', '提交错误密码', '断言提示与失败次数'],
      structuredSteps: [
        { seq: 1, action: '打开首页', expected: '展示登录表单' },
        { seq: 2, action: '提交错误密码', expected: '提示凭据错误并累计失败次数' },
        { seq: 3, action: '再次提交错误密码', expected: '达到上限后锁定账号' },
      ],
      moduleId: 'MOD-001',
      testPointId: 'TP-001',
      expectedVersion: rejected279.body.item.version,
    }),
  })
  expect(
    revised279.status === 200 &&
      revised279.body.item.status === 'draft' &&
      revised279.body.item.review === 'pending' &&
      revised279.body.item.reviewStage === 'draft' &&
      revised279.body.item.rejectReason === '缺少异常分支与边界数据' &&
      revised279.body.item.structuredSteps?.length === 3,
    `#279 打回后修订内容应退回草稿待评审并保留打回原因：${JSON.stringify(revised279.body.item)}`,
  )

  const bulk = await api('/tp/api/cases/bulk-approve', {
    method: 'POST',
    body: JSON.stringify({ ids: [c279.body.item.id] }),
  })
  expect(bulk.status === 200 && bulk.body.approvedCount === 1, `#279 修订后 L2 批量通过失败：${JSON.stringify(bulk.body)}`)

  const approved279 = (await api('/tp/api/cases?limit=1000')).body.items.find((item) => item.id === c279.body.item.id)
  expect(
    approved279?.status === 'confirmed' &&
      approved279.review === 'passed' &&
      approved279.lastApprovedSnapshot?.title === '结构化用例279-按打回意见修订',
    `#279 批量通过应生效并记录审批快照：${JSON.stringify(approved279)}`,
  )

  const demoted = await api(`/tp/api/cases/${c279.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: '结构化用例279-修改退回草稿', expectedVersion: approved279.version }),
  })
  expect(
    demoted.status === 200 &&
      demoted.body.item.status === 'draft' &&
      demoted.body.item.lastApprovedSnapshot?.title === '结构化用例279-按打回意见修订',
    `#279 修改已通过用例应退回草稿并保留 lastApprovedSnapshot：${JSON.stringify(demoted.body.item)}`,
  )

  const restored = await api(`/tp/api/cases/${c279.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'deprecated', expectedVersion: demoted.body.item.version }) })
  const restoredAgain = await api(`/tp/api/cases/${c279.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'draft', expectedVersion: restored.body.item.version }) })
  expect(
    restored.status === 200 &&
      restored.body.item.reviewStage === 'deprecated' &&
      restoredAgain.status === 200 &&
      restoredAgain.body.item.reviewStage === 'draft' &&
      restoredAgain.body.item.status === 'draft',
    '#279 废弃与恢复草稿应保持评审阶段一致',
  )
  console.log('- #279: structured cases, legacy migration, 3-criteria AI pre-review, rejected revision, bulk approve, snapshot & restore ok')
}

// #280：自动化与性能 P0（APP 应用档案 L3、DB 生产禁 AI 读取、压测 >50 并发强确认）
{
  const aiProf = await api('/tp/api/app/profiles', {
    method: 'POST',
    headers: { 'x-tp-cli': '1' },
    body: JSON.stringify({ name: 'CLI禁止建档案', packageName: 'com.demo.app', envTag: 'prod' }),
  })
  expect(aiProf.status === 403 && aiProf.body.code === 'L3_FORBIDDEN', '#280 应用档案应禁止 CLI 写入')

  const okProf = await api('/tp/api/app/profiles', {
    method: 'POST',
    body: JSON.stringify({ name: '测试包档案', packageName: 'com.demo.test', envTag: 'test' }),
  })
  expect(okProf.status === 201 && okProf.body.item.envTag === 'test', '#280 界面创建应用档案失败')

  const highVus = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({ name: '高并发80', url: 'http://127.0.0.1:4173/health', vus: 80, durationSec: 1 }),
  })
  expect(highVus.status === 201, '#280 应允许创建 >50 并发（≤200）场景')
  const needConfirm = await api(`/tp/api/perf/scenarios/${highVus.body.item.id}/run`, { method: 'POST' })
  expect(needConfirm.status === 403 && needConfirm.body.code === 'L2_CREDENTIAL_REQUIRED', `#280 >50 并发未带 L2 凭证应拦截：${JSON.stringify(needConfirm.body)}`)
  console.log('- #280: APP L3 profiles & perf >50 VUs l2_onetime credential ok')
}

// #281：缺陷管理 P0（完整状态机、Markdown 导出）
{
  const d281 = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({ title: 'P0缺陷状态机测试', severity: 'critical', status: 'draft' }),
  })
  expect(d281.status === 201 && d281.body.item.status === 'draft', '#281 应支持创建 draft 缺陷')
  const toOpen = await api(`/tp/api/defects/${d281.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'open' }) })
  const toCannot = await api(`/tp/api/defects/${d281.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'cannot_reproduce' }) })
  const reopen = await api(`/tp/api/defects/${d281.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'open' }) })
  expect(toOpen.status === 200 && toCannot.status === 200 && reopen.status === 200, '#281 缺陷新状态机流转失败')
  const mdExp = await api(`/tp/api/defects/${d281.body.item.id}/export`)
  expect(mdExp.status === 200 && mdExp.body.content.includes('P0缺陷状态机测试'), '#281 缺陷 Markdown 导出失败')
  const draft281 = await api(`/tp/api/runs/${failRun.body.run.id}/defect-draft`)
  expect(
    draft281.status === 200 &&
      draft281.body.filename === `defect-draft-${failRun.body.run.id}.md` &&
      draft281.body.contentType.startsWith('text/markdown') &&
      draft281.body.content.includes(`# 缺陷草稿 ${failRun.body.run.id}`) &&
      draft281.body.content.includes(`- **关联运行**：${failRun.body.run.id}`) &&
      draft281.body.content.includes('## 问题描述') &&
      draft281.body.content.includes('## 预期结果') &&
      draft281.body.content.includes('## 实际结果') &&
      draft281.body.content.includes('## 复现步骤') &&
      draft281.body.content.includes('【AI 失败归因') &&
      draft281.body.content.includes('1. GET '),
    `#281 隐藏缺陷管理后的失败归因草稿导出异常：${JSON.stringify(draft281.body)}`,
  )
  console.log('- #281: defect extended statuses & Markdown export ok')
}

// #283 / #284 / #285：关联聚合、变更传播、父子批次、条件/DB断言节点、归因覆写与副本自愈上限
{
  // #283: 关联未确认/已确认脚本聚合与待更新阻断
  const c283 = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({ title: '关联聚合用例283', steps: ['s'], expected: 'e', kind: 'manual', priority: 'P1' }),
  })
  const w283 = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({ name: '关联脚本283', source: 'export default async function(){}', status: 'draft' }),
  })
  const linkRes = await api(`/tp/api/cases/${c283.body.item.id}/link-scripts`, {
    method: 'POST',
    body: JSON.stringify({ webScriptIds: [w283.body.item.id] }),
  })
  expect(linkRes.status === 200, '#283 一对多关联失败')

  const aggBefore = await api(`/tp/api/cases/${c283.body.item.id}/aggregated-status`)
  expect(aggBefore.status === 200 && aggBefore.body.aggregatedStatus === 'unlinked', `#283 草稿脚本不应计入聚合：${JSON.stringify(aggBefore.body)}`)

  const brun = await api('/tp/api/batch-runs', {
    method: 'POST',
    body: JSON.stringify({ kind: 'suite', scope: 'web', childRunIds: [webRunId] }),
  })
  expect(brun.status === 201 && brun.body.item.counts.total === 1, '#283 父子批次创建失败')

  // #285: 归因覆写 + 自愈副本上限（默认 2 次）+ L2 生效
  const triageRes = await api(`/tp/api/runs/${webRunId}/triage`, {
    method: 'PATCH',
    body: JSON.stringify({ conclusion: 'script_or_contract', note: '按钮文案变化' }),
  })
  expect(triageRes.status === 200 && triageRes.body.item.triageConclusion === 'script_or_contract', '#285 归因覆写失败')

  const h1 = await api(`/tp/api/runs/${webRunId}/self-heal`, { method: 'POST' })
  const h2 = await api(`/tp/api/runs/${webRunId}/self-heal`, { method: 'POST' })
  const h3 = await api(`/tp/api/runs/${webRunId}/self-heal`, { method: 'POST' })
  expect(h1.status === 201 && h2.status === 201 && h3.status === 422 && h3.body.code === 'SELF_HEAL_LIMIT_REACHED', '#285 自愈上限 N=2 拦截失败')

  const applyHeal = await api(`/tp/api/runs/${h2.body.verifyRun.id}/self-heal/apply`, { method: 'POST' })
  expect(applyHeal.status === 200 && applyHeal.body.item.selfHealVerified === true && applyHeal.body.item.isTrialRun === false, '#285 自愈生效转为正式运行失败')
  const rollbackHeal = await api(`/tp/api/runs/${h2.body.verifyRun.id}/self-heal/rollback`, { method: 'POST' })
  expect(rollbackHeal.status === 200 && rollbackHeal.body.item.selfHealRolledBack === true, `#285 自愈一键回退旧版失败：${JSON.stringify(rollbackHeal.body)}`)
  const rollbackAgain = await api(`/tp/api/runs/${h2.body.verifyRun.id}/self-heal/rollback`, { method: 'POST' })
  expect(rollbackAgain.status === 409, `#285 重复回退应 409，实际 ${rollbackAgain.status}`)

  const dev285 = await api('/tp/api/devices', { method: 'POST', body: JSON.stringify({ name: 'Pixel285', serial: 'emu-285' }) })
  const uiTree = await api(`/tp/api/app/devices/${dev285.body.item.id}/ui-tree`)
  expect(uiTree.status === 200 && Array.isArray(uiTree.body.nodes), '#285 Android 控件树拾取接口异常')

  console.log('- #283/#284/#285: 1-to-many aggregation, batch runs, triage override, self-heal limit & UI tree ok')
}

// #286 / #287 / #288：防重预检、一键复测重开、变更回归 >200 文件拦截与链路压测复杂分支拦截
{
  const dedup = await api('/tp/api/defects/dedup-check', {
    method: 'POST',
    body: JSON.stringify({ title: 'P0缺陷状态机测试' }),
  })
  expect(dedup.status === 200 && dedup.body.recommendation === 'merge_existing', `#286 相似防重应命中未关闭缺陷：${JSON.stringify(dedup.body)}`)

  const batchTriage = await api('/tp/api/runs/batch-triage', {
    method: 'POST',
    body: JSON.stringify({}),
  })
  expect(
    batchTriage.status === 200 &&
      typeof batchTriage.body.totalFailed === 'number' &&
      Array.isArray(batchTriage.body.clusters),
    `#286 套件批量归因聚类接口异常：${batchTriage.status} ${JSON.stringify(batchTriage.body)}`,
  )

  // 关联一个真实必然失败的节点流，验证复测真实重跑失败后自动重开缺陷
  const failScn286 = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '复测失败场景286',
      steps: [{ kind: 'request', interfaceId: 'API-005', name: '故意失败断言', assertions: [{ type: 'status', expected: 599 }] }],
    }),
  })
  await api(`/tp/api/scenarios/${failScn286.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
  const failRun286 = await api(`/tp/api/scenarios/${failScn286.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  const dRetest = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({ title: '复测重开缺陷286', status: 'resolved', runId: failRun286.body.run.id }),
  })
  const retestFail = await api(`/tp/api/defects/${dRetest.body.item.id}/retest`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  expect(retestFail.status === 200 && retestFail.body.outcome === 'failed' && retestFail.body.item.status === 'open', `#286 复测失败应自动重开置待处理：${JSON.stringify(retestFail.body)}`)

  const exp286 = await api('/tp/api/experiences', {
    method: 'POST',
    body: JSON.stringify({ title: '经验引用286', content: 'tips' }),
  })
  const cite = await api(`/tp/api/experiences/${exp286.body.item.id}/cite`, { method: 'POST' })
  expect(cite.status === 200 && cite.body.item.citeCount === 1, '#286 经验被引用计数未递增')

  const overFiles = await api('/tp/api/source/regression-plan', {
    method: 'POST',
    body: JSON.stringify({ changedFilesCount: 250 }),
  })
  expect(overFiles.status === 422, '#287 >200 文件变更应拦截')

  const draftWeb287 = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({ name: '草稿回归脚本287', status: 'draft', source: 'export default async function () {}' }),
  })
  const regPlan287 = await api('/tp/api/source/regression-plan', {
    method: 'POST',
    body: JSON.stringify({ changedFiles: ['src/auth/login.ts'], affectedModuleIds: ['MOD-001'], markPendingUpdate: true }),
  })
  expect(
    regPlan287.status === 200 &&
      Array.isArray(regPlan287.body.candidates) &&
      regPlan287.body.candidates.some((c) => c.id === draftWeb287.body.item.id && c.selectable === false) &&
      Array.isArray(regPlan287.body.affectedCases),
    `#287 回归计划应标待更新并置灰草稿脚本：${JSON.stringify(regPlan287.body).slice(0, 300)}`,
  )
  const blockedDraftConfirm = await api('/tp/api/source/regression-confirm', {
    method: 'POST',
    body: JSON.stringify({ scriptIds: [draftWeb287.body.item.id] }),
  })
  expect(blockedDraftConfirm.status === 422 && blockedDraftConfirm.body.code === 'DRAFT_SCRIPT_BLOCKED', '#287 合并确认应拒绝草稿脚本')

  const regConfirm = await api('/tp/api/source/regression-confirm', {
    method: 'POST',
    body: JSON.stringify({ scriptIds: ['WEB-001', 'SCN-001'] }),
  })
  expect(
    regConfirm.status === 201 &&
      typeof regConfirm.body.credentialId === 'string' &&
      regConfirm.body.credentialId.startsWith('CRED-') &&
      regConfirm.body.batch.kind === 'regression' &&
      regConfirm.body.batch.status === 'passed' &&
      regConfirm.body.batch.childRunIds.length === 2 &&
      regConfirm.body.batch.childRunIds.every((id) => /^RUN-\d+$/.test(id)) &&
      regConfirm.body.batch.counts.total === 2 &&
      regConfirm.body.batch.counts.passed === 2,
    `#287 合并确认应签发 L2 凭证、生成真实子运行并保持父子状态一致：${JSON.stringify(regConfirm.body).slice(0, 400)}`,
  )
  const batchSummary287 = await api(`/tp/api/batch-runs/${regConfirm.body.batch.id}`)
  expect(
    batchSummary287.status === 200 &&
      batchSummary287.body.childRuns.length === 2 &&
      batchSummary287.body.batch.counts.passed === 2,
    `#287 批次汇总视图接口异常：${JSON.stringify(batchSummary287.body).slice(0, 300)}`,
  )

  const complexScn = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '含分支场景288',
      steps: [{ nodeId: 'N1', name: '条件判断', kind: 'condition', conditionExpr: 'status == 200' }],
    }),
  })
  const blockedPerfLink = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({ name: '复杂链路拦截288', url: 'http://127.0.0.1:4173/health', scenarioId: complexScn.body.item.id }),
  })
  expect(blockedPerfLink.status === 422 && blockedPerfLink.body.code === 'COMPLEX_SCENARIO_BLOCKED', '#288 复杂分支场景应禁止链路压测')

  console.log('- #286/#287/#288: defect dedup/retest, regression >200 guard & perf complex scenario block ok')
}

// P0 安全与闭环收口验证：L3 uiNonce 绕过拦截、计划授权失效暂停、DNS 私网重绑定拦截、APP 生产禁执行、乐观锁 409
{
  // 1. 直接请求本地端口未带 uiNonce 必须被 L3 拦截，且 AI/CLI 请求 bootstrap 不返回 uiNonce
  const bypassL3 = await api('/tp/api/security/limits', {
    method: 'PATCH',
    headers: { 'x-tp-ui-nonce': '' },
    body: JSON.stringify({ dbMaxRows: 600 }),
  })
  expect(bypassL3.status === 403 && bypassL3.body.code === 'L3_FORBIDDEN', `无 uiNonce 应拦截 L3：${JSON.stringify(bypassL3.body)}`)

  const bypassCred = await api('/tp/api/credentials/issue', {
    method: 'POST',
    headers: { 'x-tp-ui-nonce': 'invalid-nonce' },
    body: JSON.stringify({ kind: 'l2_onetime', action: 'test_act', targetId: 'T-1' }),
  })
  expect(bypassCred.status === 403 && bypassCred.body.code === 'L3_FORBIDDEN', `无效 uiNonce 应拦截签发凭证：${JSON.stringify(bypassCred.body)}`)

  const cliBoot = await fetch(`${base}/tp/api/bootstrap`, { headers: { 'x-tp-cli': '1' } }).then((r) => r.json())
  expect(!cliBoot.uiNonce, 'CLI 请求 bootstrap 不应下发 uiNonce')

  // P0-1 (#506)：bootstrap 必须经 DSH 自身 auth()，携带 x-tp-token + 伪造浏览器头不得签发 uiNonce。
  expect(
    route.auth({ headers: { 'x-tp-token': token }, url: new URL(`${base}/tp/api/bootstrap`) }) === 'required',
    'bootstrap 在 auth() 中必须始终返回 required，禁止凭 x-tp-token 匿名放行',
  )
  const spoofedBoot = await fetch(`${base}/tp/api/bootstrap`, {
    headers: {
      'x-tp-token': token,
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'cors',
      origin: base,
      referer: `${base}/`,
    },
  }).then((r) => r.json())
  expect(!spoofedBoot.uiNonce, `携带 x-tp-token + 伪造同源头的 bootstrap 不应签发 uiNonce：${JSON.stringify(spoofedBoot)}`)

  // P0-1 (#506)：仅持 runtime.json 令牌（无 uiNonce、无 CLI/AI 自报头）调用全部 L2/L3 动作必须返回 403。
  const tokenOnly = async (p, init = {}) => {
    const res = await fetch(`${base}${p}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        'x-tp-token': token,
        ...(init.headers ?? {}),
      },
    })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  }
  const p0Case = await tokenOnly('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: 'P0-1 仅令牌测试用例子例', steps: ['s1'] }) })
  expect(p0Case.status === 201 && p0Case.body.item?.id, `创建测试用例子例失败：${JSON.stringify(p0Case.body)}`)
  for (const patch of [
    { reviewStage: 'approved' },
    { review: 'passed' },
    { status: 'confirmed' },
    { pendingUpdate: false },
  ]) {
    const r = await tokenOnly(`/tp/api/cases/${p0Case.body.item.id}`, { method: 'PATCH', body: JSON.stringify(patch) })
    expect(r.status === 403 && r.body.code === 'L2_FORBIDDEN', `仅令牌 PATCH case ${JSON.stringify(patch)} 应 403：${r.status} ${JSON.stringify(r.body)}`)
  }
  const p0CaseEdit = await tokenOnly(`/tp/api/cases/${p0Case.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ title: 'P0-1 仅令牌改标题' }) })
  expect(p0CaseEdit.status === 200 && p0CaseEdit.body.item?.humanEdited !== true, `仅令牌修改用例不应标记 humanEdited=true：${JSON.stringify(p0CaseEdit.body)}`)
  const p0CaseBulk = await tokenOnly('/tp/api/cases/bulk', { method: 'PATCH', body: JSON.stringify({ ids: [p0Case.body.item.id], status: 'confirmed' }) })
  expect(p0CaseBulk.status === 403 && p0CaseBulk.body.code === 'L2_FORBIDDEN', `仅令牌批量确认用例应 403：${p0CaseBulk.status} ${JSON.stringify(p0CaseBulk.body)}`)

  const p0Rule = await tokenOnly('/tp/api/business-rules', { method: 'POST', body: JSON.stringify({ title: 'P0-1 业务规则', content: '仅令牌测试' }) })
  expect(p0Rule.status === 201 && p0Rule.body.item?.id, `创建业务规则失败：${JSON.stringify(p0Rule.body)}`)
  const p0RuleBulk = await tokenOnly('/tp/api/business-rules/bulk', { method: 'PATCH', body: JSON.stringify({ ids: [p0Rule.body.item.id], status: 'confirmed' }) })
  expect(p0RuleBulk.status === 403 && p0RuleBulk.body.code === 'L2_FORBIDDEN', `仅令牌批量确认业务规则应 403：${p0RuleBulk.status} ${JSON.stringify(p0RuleBulk.body)}`)
  for (const patch of [{ status: 'confirmed' }, { pendingUpdate: false }]) {
    const r = await tokenOnly(`/tp/api/business-rules/${p0Rule.body.item.id}`, { method: 'PATCH', body: JSON.stringify(patch) })
    expect(r.status === 403 && r.body.code === 'L2_FORBIDDEN', `仅令牌 PATCH rule ${JSON.stringify(patch)} 应 403：${r.status} ${JSON.stringify(r.body)}`)
  }

  const p0Tp = await tokenOnly('/tp/api/testpoints', { method: 'POST', body: JSON.stringify({ title: 'P0-1 测试点' }) })
  expect(p0Tp.status === 201 && p0Tp.body.item?.id, `创建测试点失败：${JSON.stringify(p0Tp.body)}`)
  const p0TpBulk = await tokenOnly('/tp/api/testpoints/bulk', { method: 'PATCH', body: JSON.stringify({ ids: [p0Tp.body.item.id], status: 'confirmed' }) })
  expect(p0TpBulk.status === 403 && p0TpBulk.body.code === 'L2_FORBIDDEN', `仅令牌批量确认测试点应 403：${p0TpBulk.status} ${JSON.stringify(p0TpBulk.body)}`)
  for (const patch of [{ status: 'confirmed' }, { pendingUpdate: false }]) {
    const r = await tokenOnly(`/tp/api/testpoints/${p0Tp.body.item.id}`, { method: 'PATCH', body: JSON.stringify(patch) })
    expect(r.status === 403 && r.body.code === 'L2_FORBIDDEN', `仅令牌 PATCH testpoint ${JSON.stringify(patch)} 应 403：${r.status} ${JSON.stringify(r.body)}`)
  }

  const p0WebConfirm = await tokenOnly('/tp/api/webscripts', { method: 'POST', body: JSON.stringify({ name: 'P0-1 Web', source: 'await page.goto("http://127.0.0.1:4173")', status: 'confirmed' }) })
  expect(p0WebConfirm.status === 403 && p0WebConfirm.body.code === 'L2_FORBIDDEN', `仅令牌创建 confirmed Web 脚本应 403：${p0WebConfirm.status} ${JSON.stringify(p0WebConfirm.body)}`)
  const p0WebDraft = await tokenOnly('/tp/api/webscripts', { method: 'POST', body: JSON.stringify({ name: 'P0-1 Web Draft', source: 'await page.goto("http://127.0.0.1:4173")' }) })
  expect(p0WebDraft.status === 201 && p0WebDraft.body.item?.status === 'draft', `仅令牌未指定 status 的 Web 脚本应默认 draft：${JSON.stringify(p0WebDraft.body)}`)

  const p0AppConfirm = await tokenOnly('/tp/api/appscripts', { method: 'POST', body: JSON.stringify({ name: 'P0-1 App', source: '// ok', status: 'confirmed' }) })
  expect(p0AppConfirm.status === 403 && p0AppConfirm.body.code === 'L2_FORBIDDEN', `仅令牌创建 confirmed APP 脚本应 403：${p0AppConfirm.status} ${JSON.stringify(p0AppConfirm.body)}`)
  const p0AppDraft = await tokenOnly('/tp/api/appscripts', { method: 'POST', body: JSON.stringify({ name: 'P0-1 App Draft', source: '// ok' }) })
  expect(p0AppDraft.status === 201 && p0AppDraft.body.item?.status === 'draft', `仅令牌未指定 status 的 APP 脚本应默认 draft：${JSON.stringify(p0AppDraft.body)}`)

  const p0PlanCreateEnabled = await tokenOnly('/tp/api/plans', { method: 'POST', body: JSON.stringify({ name: 'P0-1 仅令牌启用计划', enabled: true }) })
  expect(p0PlanCreateEnabled.status === 403 && p0PlanCreateEnabled.body.code === 'L2_FORBIDDEN', `仅令牌创建 enabled 计划应 403：${p0PlanCreateEnabled.status} ${JSON.stringify(p0PlanCreateEnabled.body)}`)
  const p0PerfScn = await tokenOnly('/tp/api/perf/scenarios', { method: 'POST', body: JSON.stringify({ name: 'P0-1 压测场景', targetUrl: 'http://127.0.0.1:4173/health', vus: 1, durationSec: 1 }) })
  const p0PerfPlanCreateEnabled = await tokenOnly('/tp/api/perf/plans', { method: 'POST', body: JSON.stringify({ name: 'P0-1 仅令牌启用压测计划', scenarioId: p0PerfScn.body.item?.id ?? 'PERF-001', cron: '0 9 * * *', enabled: true }) })
  expect(p0PerfPlanCreateEnabled.status === 403 && p0PerfPlanCreateEnabled.body.code === 'L2_FORBIDDEN', `仅令牌创建 enabled 压测计划应 403：${p0PerfPlanCreateEnabled.status} ${JSON.stringify(p0PerfPlanCreateEnabled.body)}`)
  const p0PerfPlanDraft = await tokenOnly('/tp/api/perf/plans', { method: 'POST', body: JSON.stringify({ name: 'P0-1 压测草稿计划', scenarioId: p0PerfScn.body.item?.id ?? 'PERF-001', cron: '0 9 * * *', enabled: false }) })
  if (p0PerfPlanDraft.status === 201 && p0PerfPlanDraft.body.item?.id) {
    const p0PerfPlanPatchEnabled = await tokenOnly(`/tp/api/perf/plans/${p0PerfPlanDraft.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
    expect(p0PerfPlanPatchEnabled.status === 403 && p0PerfPlanPatchEnabled.body.code === 'L2_FORBIDDEN', `仅令牌 PATCH 启用压测计划应 403：${p0PerfPlanPatchEnabled.status} ${JSON.stringify(p0PerfPlanPatchEnabled.body)}`)
  }
  const p0ProdDbPath = join(tmpdir(), `tp-p0-prod-${process.pid}.db`)
  execFileSync('sqlite3', [p0ProdDbPath, 'CREATE TABLE t (id INTEGER PRIMARY KEY);'])
  try {
    const p0ProdDb = await api('/tp/api/db/connections', { method: 'POST', body: JSON.stringify({ name: 'P0-1 生产库', kind: 'sqlite', path: p0ProdDbPath, envTag: 'prod' }) })
    expect(p0ProdDb.status === 201 && p0ProdDb.body.item?.id, `创建生产库连接失败：${JSON.stringify(p0ProdDb.body)}`)
    const p0ProdTables = await tokenOnly(`/tp/api/db/connections/${p0ProdDb.body.item.id}/tables`)
    expect(p0ProdTables.status === 403 && p0ProdTables.body.code === 'L3_FORBIDDEN', `仅令牌读取 prod 表清单应 403：${p0ProdTables.status} ${JSON.stringify(p0ProdTables.body)}`)
    const p0ProdQuery = await tokenOnly('/tp/api/db/query', { method: 'POST', body: JSON.stringify({ connectionId: p0ProdDb.body.item.id, sql: 'SELECT 1' }) })
    expect(p0ProdQuery.status === 403 && p0ProdQuery.body.code === 'L3_FORBIDDEN', `仅令牌查询 prod 库应 403：${p0ProdQuery.status} ${JSON.stringify(p0ProdQuery.body)}`)
    await api(`/tp/api/db/connections/${p0ProdDb.body.item.id}`, { method: 'DELETE' })
  } finally {
    rmSync(p0ProdDbPath, { force: true })
  }

  // 2. 计划授权失效自动暂停 & draft 脚本不可纳入套件
  const draftScn = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({ name: '草稿节点流阻断', steps: [] }),
  })
  const draftSuiteBlocked = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: '包含草稿的套件', kind: 'scenario', scenarioIds: [draftScn.body.item.id] }),
  })
  expect(draftSuiteBlocked.status === 422 && draftSuiteBlocked.body.code === 'SCRIPT_NOT_CONFIRMED', `套件纳入 draft 脚本应拦截：${JSON.stringify(draftSuiteBlocked.body)}`)

  const p0Env = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ scope: 'api', name: 'P0计划测试环境', baseUrl: 'http://127.0.0.1:4173' }),
  })
  const p0Plan = await api('/tp/api/plans', {
    method: 'POST',
    body: JSON.stringify({ name: 'P0授权计划', suiteId: suite.body.item.id, environmentId: p0Env.body.item.id, cron: '0 9 * * 1-5', enabled: false }),
  })
  const cliEnableBlocked = await api(`/tp/api/plans/${p0Plan.body.item.id}`, {
    method: 'PATCH',
    headers: { 'x-tp-cli': '1' },
    body: JSON.stringify({ enabled: true }),
  })
  expect(cliEnableBlocked.status === 403 && cliEnableBlocked.body.code === 'L2_FORBIDDEN', `CLI 禁止启用计划：${JSON.stringify(cliEnableBlocked.body)}`)

  const p0Cred = await api('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: p0Plan.body.item.id }),
  })
  const p0Enabled = await api(`/tp/api/plans/${p0Plan.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: true, authCredentialId: p0Cred.body.credential.id }),
  })
  expect(p0Enabled.status === 200 && p0Enabled.body.item.enabled === true, `带授权凭证启用计划失败：${JSON.stringify(p0Enabled.body)}`)

  // 变更环境 baseUrl 端口/地址，绑定哈希失效 -> 计划查询时自动置为 paused
  await api(`/tp/api/environments/${p0Env.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ baseUrl: 'http://localhost:4173' }),
  })
  const plansAfterDrift = await api('/tp/api/plans')
  const drifted = plansAfterDrift.body.items.find((p) => p.id === p0Plan.body.item.id)
  expect(drifted && drifted.enabled === false && drifted.paused === true, `绑定环境变更后计划应自动暂停：${JSON.stringify(drifted)}`)

  // 3. DNS 私网重绑定拦截：域名白名单不得放行私网/保留 IP，必须显式 CIDR；解析失败默认 fail-closed 阻断
  const { isResolvedIpAllowed, checkTargetUrlStrict } = await import('../dist/host/index.js')
  const domainOnlyRules = [{ kind: 'domain', pattern: 'api.internal.example' }]
  for (const badIp of ['10.0.0.1', '172.16.0.5', '192.168.1.10', '169.254.169.254', 'fe80::1', '::ffff:127.0.0.1']) {
    expect(isResolvedIpAllowed(badIp, domainOnlyRules) === false, `域名白名单不得自动放行私网/保留 IP：${badIp}`)
  }
  expect(isResolvedIpAllowed('10.20.30.5', [{ kind: 'cidr', pattern: '10.20.30.0/24' }]) === true, '显式 CIDR 白名单应放行匹配私网 IP')
  expect(isResolvedIpAllowed('93.184.216.34', domainOnlyRules) === true, '域名白名单应放行公网 IP')
  const ipStrictCheck = await checkTargetUrlStrict('http://10.20.30.5:8080/health', [{ kind: 'cidr', pattern: '10.20.30.0/24' }])
  expect(ipStrictCheck.ok === true, `纯 IP 字面量 CIDR 白名单应直接放行：${JSON.stringify(ipStrictCheck)}`)
  const dnsFailClosedCheck = await checkTargetUrlStrict('https://nonexistent-rebind-guard.invalid/api', [{ kind: 'domain', pattern: 'nonexistent-rebind-guard.invalid' }])
  expect(
    dnsFailClosedCheck.ok === false && /DNS 解析失败/.test(dnsFailClosedCheck.message),
    `不可解析域名应按 fail-closed 阻断：${JSON.stringify(dnsFailClosedCheck)}`,
  )

  // 4. APP 生产标签默认禁执行 & 乐观锁 409
  const prodAppProf = await api('/tp/api/app/profiles', {
    method: 'POST',
    body: JSON.stringify({ name: '生产APP档案', packageName: 'com.prod.wallet', envTag: 'prod' }),
  })
  const appScriptP0 = await api('/tp/api/appscripts', {
    method: 'POST',
    body: JSON.stringify({ name: '生产禁止脚本', source: 'export default async function () {}' }),
  })
  const prodAppRun = await api(`/tp/api/appscripts/${appScriptP0.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({ appProfileId: prodAppProf.body.item.id, appiumUrl: 'http://127.0.0.1:47999' }),
  })
  expect(prodAppRun.status === 403 && prodAppRun.body.code === 'APP_PROD_BLOCKED', `APP 生产标签应默认禁执行：${JSON.stringify(prodAppRun.body)}`)

  const versionConflict = await api(`/tp/api/environments/${p0Env.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name: '冲突覆盖', expectedVersion: 999 }),
  })
  expect(versionConflict.status === 409 && versionConflict.body.code === 'VERSION_CONFLICT', `传入错误版本号应报 409 冲突：${JSON.stringify(versionConflict.body)}`)

  // 5. 302 跳私网发包前阻断
  const redirServer = createServer((_req, rRes) => {
    rRes.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' })
    rRes.end()
  })
  await new Promise((resolve) => redirServer.listen(0, '127.0.0.1', resolve))
  try {
    const redirPort = redirServer.address().port
    const redirExec = await api('/tp/api/execute', {
      method: 'POST',
      body: JSON.stringify({ method: 'GET', url: `http://127.0.0.1:${redirPort}/jump` }),
    })
    expect(
      redirExec.status === 200 &&
        redirExec.body.run?.status === 'error' &&
        String(redirExec.body.run?.error ?? '').includes('HTTP 重定向目标'),
      `302 跳私网应在发包前阻断：${JSON.stringify(redirExec.body)}`,
    )
  } finally {
    await new Promise((resolve) => redirServer.close(resolve))
  }

  // 6. 生产 APP 永久禁定时（即使环境非 prod，存在 prod 档案即阻断）
  const prodAppSuite = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: '生产APP套件', kind: 'app', appScriptIds: [appScriptP0.body.item.id] }),
  })
  expect(prodAppSuite.status === 201, `创建生产APP套件失败：${JSON.stringify(prodAppSuite.body)}`)
  const prodAppPlan = await api('/tp/api/plans', {
    method: 'POST',
    body: JSON.stringify({
      name: '生产APP禁定时',
      suiteId: prodAppSuite.body.item.id,
      environmentId: p0Env.body.item.id,
      cron: '0 9 * * 1-5',
      enabled: true,
    }),
  })
  expect(
    prodAppPlan.status === 403 && prodAppPlan.body.code === 'APP_PROD_SCHEDULE_FORBIDDEN',
    `生产 APP 应永久禁定时：${JSON.stringify(prodAppPlan.body)}`,
  )

  // 6b. 存在 prod 档案时，绑定 test 档案的 APP 计划不应被误伤，绑定 prod 档案仍被阻断
  const testAppProf = await api('/tp/api/app/profiles', {
    method: 'POST',
    body: JSON.stringify({ name: '测试APP档案', packageName: 'com.test.wallet', envTag: 'test' }),
  })
  expect(testAppProf.status === 201, `创建测试APP档案失败：${JSON.stringify(testAppProf.body)}`)
  const testAppPlanDraft = await api('/tp/api/plans', {
    method: 'POST',
    body: JSON.stringify({
      name: '测试APP计划',
      suiteId: prodAppSuite.body.item.id,
      environmentId: p0Env.body.item.id,
      appProfileId: testAppProf.body.item.id,
      cron: '0 9 * * 1-5',
      enabled: false,
    }),
  })
  expect(testAppPlanDraft.status === 201, `创建测试APP计划失败：${JSON.stringify(testAppPlanDraft.body)}`)
  const testAppCred = await api('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: testAppPlanDraft.body.item.id }),
  })
  const testAppPlanEnabled = await api(`/tp/api/plans/${testAppPlanDraft.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: true, authCredentialId: testAppCred.body.credential.id }),
  })
  expect(
    testAppPlanEnabled.status === 200 && testAppPlanEnabled.body.item.enabled === true,
    `绑定 test 档案的 APP 计划应允许启用：${JSON.stringify(testAppPlanEnabled.body)}`,
  )
  const prodProfilePlanBlocked = await api(`/tp/api/plans/${testAppPlanDraft.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: true, appProfileId: prodAppProf.body.item.id, authCredentialId: testAppCred.body.credential.id }),
  })
  expect(
    prodProfilePlanBlocked.status === 403 && prodProfilePlanBlocked.body.code === 'APP_PROD_SCHEDULE_FORBIDDEN',
    `绑定 prod 档案的 APP 计划应阻断：${JSON.stringify(prodProfilePlanBlocked.body)}`,
  )

  // 7. 压测定时计划高并发强确认阈值应读取 limits.perfConfirmVus（而非硬编码 50）
  const limitsLower = await api('/tp/api/security/limits', {
    method: 'PATCH',
    body: JSON.stringify({ perfConfirmVus: 15 }),
  })
  expect(limitsLower.status === 200 && limitsLower.body.globalLimits?.perfConfirmVus === 15, `更新 perfConfirmVus 失败：${JSON.stringify(limitsLower.body)}`)
  const perfScn20 = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '动态阈值20VU压测',
      url: `http://127.0.0.1:${port}/tp/api/health`,
      method: 'GET',
      vus: 20,
      durationSec: 5,
    }),
  })
  expect(perfScn20.status === 201, `创建压测场景失败：${JSON.stringify(perfScn20.body)}`)
  const perfPlanDraft = await api('/tp/api/perf/plans', {
    method: 'POST',
    body: JSON.stringify({
      name: '动态阈值压测计划',
      scenarioId: perfScn20.body.item.id,
      cron: '0 9 * * 1-5',
      enabled: false,
    }),
  })
  expect(perfPlanDraft.status === 201, `创建压测计划草稿失败：${JSON.stringify(perfPlanDraft.body)}`)
  const perfPlanAuth = await api('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l2_plan_auth', action: 'perf_plan_enable', targetId: perfPlanDraft.body.item.id }),
  })
  const perfPlanNeedConfirm = await api(`/tp/api/perf/plans/${perfPlanDraft.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: true, authCredentialId: perfPlanAuth.body.credential.id }),
  })
  expect(
    perfPlanNeedConfirm.status === 403 && perfPlanNeedConfirm.body.code === 'L2_CREDENTIAL_REQUIRED',
    `scenario.vus(20) > perfConfirmVus(15) 启用计划应要求强确认凭证：${JSON.stringify(perfPlanNeedConfirm.body)}`,
  )
  await api('/tp/api/security/limits', {
    method: 'PATCH',
    body: JSON.stringify({ perfConfirmVus: 50 }),
  })

  // 8. #348 完整 CLI-first 端到端回归（零配置跨目录 shim / stdin / fields / batch追踪 / 领域命令 / 脱敏错误）
  const cliHelpRes = await cliRun(['help'])
  expect(cliHelpRes.code === 0 && cliHelpRes.stdout.includes('tp update <resource> --id <id>'), `CLI help 应包含 update 用法：${cliHelpRes.stdout}`)
  const cliModDraft = await cliJson(['draft', 'modules', '--data', JSON.stringify({ name: 'CLI烟测模块' })])
  expect(cliModDraft.ok === true && cliModDraft.item?.id, `CLI draft modules 失败：${JSON.stringify(cliModDraft)}`)
  const cliModQuery = await cliJson(['query', 'modules'])
  expect(
    cliModQuery.ok === true && cliModQuery.items?.some((m) => m.id === cliModDraft.item.id && m.name === 'CLI烟测模块'),
    `CLI query modules 失败：${JSON.stringify(cliModQuery)}`,
  )
  const cliModById = await cliJson(['query', 'modules', '--id', cliModDraft.item.id])
  expect(
    cliModById.ok === true && cliModById.item?.id === cliModDraft.item.id && cliModById.item?.name === 'CLI烟测模块',
    `CLI query modules --id 降级查找失败：${JSON.stringify(cliModById)}`,
  )
  const cliModMissing = await cliRun(['query', 'modules', '--id', 'MOD-999999'])
  expect(
    cliModMissing.code !== 0 && cliModMissing.stderr.includes('NOT_FOUND') && !cliModMissing.stderr.includes('无此路由'),
    `CLI query 不存在 ID 应返回清晰 NOT_FOUND 而非无此路由：${cliModMissing.stderr}`,
  )
  const cliModUpdate = await cliJson(['update', 'modules', '--id', cliModDraft.item.id, '--data', JSON.stringify({ name: 'CLI烟测模块-已更新' })])
  expect(cliModUpdate.ok === true && cliModUpdate.item?.name === 'CLI烟测模块-已更新', `CLI update modules 失败：${JSON.stringify(cliModUpdate)}`)
  const cliSpecs = await cliJson(['query', 'case-specs'])
  expect(cliSpecs.ok === true && Array.isArray(cliSpecs.items), `CLI query case-specs 失败：${JSON.stringify(cliSpecs)}`)
  const cliWebDraft = await cliJson(['draft', 'web', '--stdin'], {
    stdin: JSON.stringify({ name: 'CLI脚本草稿', source: 'export default async function () {}' }),
  })
  expect(cliWebDraft.ok === true && cliWebDraft.item?.id, `CLI draft web 失败：${JSON.stringify(cliWebDraft)}`)
  const cliWebUpdate = await cliJson(['update', 'web', '--id', cliWebDraft.item.id, '--stdin'], {
    stdin: JSON.stringify({ name: 'CLI脚本草稿-已更新' }),
  })
  expect(cliWebUpdate.ok === true && cliWebUpdate.item?.name === 'CLI脚本草稿-已更新', `CLI update web 失败：${JSON.stringify(cliWebUpdate)}`)

  // 批次追踪与审计闭环（x-tp-batch-id + x-tp-skill -> AiWriteBatch.targetIds + ai/generations + audit-logs）
  const cliBatch = await cliJson(['batch', 'create', '--skill', 'requirement-design', '--object-type', 'case', '--count', '1'])
  expect(cliBatch.ok === true && cliBatch.batch?.id, `CLI batch create 失败：${JSON.stringify(cliBatch)}`)
  const cliBatchCase = await cliJson(['draft', 'cases', '--batch', cliBatch.batch.id, '--skill', 'requirement-design', '--stdin'], {
    stdin: JSON.stringify([{ title: '验证CLI批次追踪用例', steps: ['执行步骤'] }]),
  })
  const trackedCaseId = cliBatchCase.items?.[0]?.id
  expect(Boolean(trackedCaseId), `CLI 批次写用例失败：${JSON.stringify(cliBatchCase)}`)
  const cliBatchList = await cliJson(['batch', 'list'])
  const trackedBatch = cliBatchList.items?.find((b) => b.id === cliBatch.batch.id)
  expect(trackedBatch && trackedBatch.targetIds?.includes(trackedCaseId), `x-tp-batch-id 未自动追加到 AiWriteBatch.targetIds：${JSON.stringify(trackedBatch)}`)
  const cliAuditAi = await cliJson(['audit', 'list', '--actor', 'ai'])
  expect(cliAuditAi.ok === true && cliAuditAi.items?.some((a) => a.actor === 'ai'), `CLI audit list --actor ai 异常：${JSON.stringify(cliAuditAi)}`)
  const firstAuditId = cliAuditAi.items[0].id
  const cliAuditById = await cliJson(['query', 'audit', '--id', firstAuditId])
  expect(cliAuditById.ok === true && cliAuditById.item?.id === firstAuditId, `CLI query audit --id 应提取单条记录：${JSON.stringify(cliAuditById)}`)

  // 领域命令实测：overview / source overview / db connections / db schema / db sql --stdin / db snippet-save / app devices / defect dedup / compact vs pretty
  const cliOv = await cliJson(['overview'])
  expect(cliOv.ok === true && cliOv.counts?.docs >= 1, `CLI overview 失败：${JSON.stringify(cliOv)}`)
  const cliSrc = await cliJson(['source', 'overview'])
  expect(cliSrc.ok === true, `CLI source overview 失败：${JSON.stringify(cliSrc)}`)
  const cliDbForbid = await cliRun(['draft', 'db', '--stdin'], {
    stdin: JSON.stringify({ name: 'CLI禁建库', kind: 'sqlite', path: '/tmp/nope.db' }),
  })
  expect(cliDbForbid.code !== 0 && cliDbForbid.stderr.includes('L3_FORBIDDEN'), `CLI 建库应被 L3 拦截：${cliDbForbid.stderr}`)
  const cliDemoDbPath = join(artifactsDir, 'cli-smoke.sqlite')
  execFileSync('sqlite3', [cliDemoDbPath, 'CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT); INSERT INTO items VALUES (1, "hello");'])
  const createdCliDb = await api('/tp/api/db/connections', {
    method: 'POST',
    body: JSON.stringify({ name: 'CLI烟测库', kind: 'sqlite', path: cliDemoDbPath }),
  })
  expect(createdCliDb.status === 201 && createdCliDb.body.item?.id, `创建 CLI 烟测库失败：${JSON.stringify(createdCliDb.body)}`)
  const cliDbConns = await cliJson(['db', 'connections'])
  expect(cliDbConns.ok === true && cliDbConns.items?.some((c) => c.id === createdCliDb.body.item.id), `CLI db connections 失败：${JSON.stringify(cliDbConns)}`)
  const firstDbId = createdCliDb.body.item.id
  const cliDbSchema = await cliJson(['db', 'schema', firstDbId])
  expect(cliDbSchema.ok === true && Array.isArray(cliDbSchema.tables) && cliDbSchema.tables.some((t) => t.name === 'items'), `CLI db schema 失败：${JSON.stringify(cliDbSchema)}`)
  const cliDbSql = await cliJson(['db', 'sql', firstDbId, '--stdin'], { stdin: 'SELECT id, title FROM items' })
  expect(cliDbSql.ok === true && Array.isArray(cliDbSql.rows) && cliDbSql.rows.length === 1 && cliDbSql.rows[0].title === 'hello', `CLI db sql --stdin 失败：${JSON.stringify(cliDbSql)}`)
  const cliSnippet = await cliJson(['db', 'snippet-save', '--stdin'], {
    stdin: JSON.stringify({ name: 'CLI模板', sql: 'SELECT id, title FROM items', connectionId: firstDbId }),
  })
  expect(cliSnippet.ok === true && cliSnippet.item?.id, `CLI db snippet-save 失败：${JSON.stringify(cliSnippet)}`)
  await api(`/tp/api/sqlsnippets/${cliSnippet.item.id}`, { method: 'DELETE' })
  await api(`/tp/api/db/connections/${firstDbId}`, { method: 'DELETE' })
  const cliDevices = await cliJson(['app', 'devices'])
  expect(cliDevices.ok === true && Array.isArray(cliDevices.items), `CLI app devices 失败：${JSON.stringify(cliDevices)}`)
  const cliDedup = await cliJson(['defect', 'dedup', '--stdin'], { stdin: JSON.stringify({ title: '人工登记缺陷' }) })
  expect(cliDedup.ok === true && Array.isArray(cliDedup.matchedOpen) && cliDedup.matchedOpen.length >= 1, `CLI defect dedup 失败：${JSON.stringify(cliDedup)}`)
  const compactOut = await cliRun(['overview'])
  const prettyOut = await cliRun(['overview', '--pretty'])
  expect(!compactOut.stdout.trim().includes('\n') && prettyOut.stdout.trim().includes('\n'), '默认输出应为单行紧凑 JSON，--pretty 应为多行缩进 JSON')

  console.log('- P0 security closure: uiNonce origin guard, 302 pre-send block, plan auth auto-pause, DNS private rebind block, APP prod block/no-schedule, perfConfirmVus dynamic threshold, CLI-first full suite & optimistic lock ok')

  // 回归（旧键兼容）：上一版落盘的 security:<id> / app_profile:<id>:<profileId> 必须仍可读取、参与安全判定，
  // 并可通过一次性迁移收敛到带连字符的新命名空间键（旧键删除、新键继续生效）。
  {
    const legacyProject = 'ws-legacy-key'
    const legacyHeaders = { 'x-tp-workspace': legacyProject, 'x-tp-workspace-name': encodeURIComponent('旧键兼容工作区') }
    const settingsTbl = tables.get('settings')
    expect(Boolean(settingsTbl), 'settings 表应已初始化')
    const legacySecKey = `security:${legacyProject}`
    const legacyNowIso = new Date().toISOString()
    settingsTbl.set(legacySecKey, {
      key: legacySecKey,
      value: {
        allowlist: [
          {
            id: 'AL-LEGACY-1',
            projectId: legacyProject,
            kind: 'domain',
            pattern: 'legacy.example.com',
            note: '旧键白名单',
            allowSlash16Confirmed: false,
            createdAt: legacyNowIso,
            updatedAt: legacyNowIso,
          },
        ],
        aiEgress: { docsAndText: true, redactedLogs: true, sqlResults: true, screenshotsAndTraces: false },
        customRedactRules: [],
      },
    })
    const legacySecurity = await api('/tp/api/security/config', { headers: legacyHeaders })
    expect(
      legacySecurity.status === 200 &&
        legacySecurity.body.workspaceSecurity?.aiEgress?.sqlResults === true &&
        legacySecurity.body.workspaceSecurity?.allowlist?.some((entry) => entry.pattern === 'legacy.example.com'),
      `旧键 security:<id> 应仍能读取工作区安全配置：${JSON.stringify(legacySecurity.body).slice(0, 300)}`,
    )
    const legacyProfileId = 'APROF-LEGACY-1'
    const legacyNow = new Date().toISOString()
    const legacyProfileKey = `app_profile:${legacyProject}:${legacyProfileId}`
    settingsTbl.set(legacyProfileKey, {
      key: legacyProfileKey,
      value: {
        id: legacyProfileId,
        projectId: legacyProject,
        name: '旧键生产应用档案',
        envTag: 'prod',
        apkPath: '',
        packageName: 'com.legacy.wallet',
        launchActivity: '',
        accountVars: {},
        createdAt: legacyNow,
        updatedAt: legacyNow,
      },
    })
    const legacyProfiles = await api('/tp/api/app/profiles', { headers: legacyHeaders })
    expect(
      legacyProfiles.status === 200 && legacyProfiles.body.items?.some((item) => item.id === legacyProfileId),
      `旧键 app_profile:<id>:<profileId> 应仍能读取 APP 档案：${JSON.stringify(legacyProfiles.body).slice(0, 300)}`,
    )
    const legacyScript = await api('/tp/api/appscripts', {
      method: 'POST',
      headers: legacyHeaders,
      body: JSON.stringify({ name: '旧键档案脚本', source: 'export default async function () {}' }),
    })
    const legacySuite = await api('/tp/api/suites', {
      method: 'POST',
      headers: legacyHeaders,
      body: JSON.stringify({ name: '旧键生产档案套件', kind: 'app', appScriptIds: [legacyScript.body.item?.id] }),
    })
    const legacyEnv = await api('/tp/api/environments', {
      method: 'POST',
      headers: legacyHeaders,
      body: JSON.stringify({ name: '旧键兼容环境', baseUrl: base }),
    })
    const legacyPlan = await api('/tp/api/plans', {
      method: 'POST',
      headers: legacyHeaders,
      body: JSON.stringify({
        name: '旧键生产档案计划',
        suiteId: legacySuite.body.item?.id,
        environmentId: legacyEnv.body.item?.id,
        appProfileId: legacyProfileId,
        cron: '0 9 * * 1-5',
        enabled: false,
      }),
    })
    expect(
      legacyScript.status === 201 && legacySuite.status === 201 && legacyEnv.status === 201 && legacyPlan.status === 201,
      `旧键兼容测试夹具创建失败：${[legacyScript.status, legacySuite.status, legacyEnv.status, legacyPlan.status].join('/')}`,
    )
    const legacyCred = await api('/tp/api/credentials/issue', {
      method: 'POST',
      headers: legacyHeaders,
      body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: legacyPlan.body.item.id }),
    })
    const legacyPlanEnable = await api(`/tp/api/plans/${legacyPlan.body.item.id}`, {
      method: 'PATCH',
      headers: legacyHeaders,
      body: JSON.stringify({ enabled: true, appProfileId: legacyProfileId, authCredentialId: legacyCred.body.credential?.id }),
    })
    expect(
      legacyPlanEnable.status === 403 && legacyPlanEnable.body.code === 'APP_PROD_SCHEDULE_FORBIDDEN',
      `旧键 prod APP 档案仍应阻止启用定时计划：${legacyPlanEnable.status} ${JSON.stringify(legacyPlanEnable.body).slice(0, 200)}`,
    )
    const migrated = await migrateLegacyScopedSettingKeys(domain)
    const settingsAfterMigration = tables.get('settings')
    expect(
      migrated === 2 &&
        !settingsAfterMigration.has(legacySecKey) &&
        settingsAfterMigration.has(`security-${legacyProject}`) &&
        !settingsAfterMigration.has(legacyProfileKey) &&
        settingsAfterMigration.has(`app_profile-${legacyProject}-${legacyProfileId}`),
      `旧键迁移数量/键名不符：migrated=${migrated} keys=${JSON.stringify([...settingsAfterMigration.keys()].filter((key) => key.includes('legacy')))}`,
    )
    const migratedSecurity = await api('/tp/api/security/config', { headers: legacyHeaders })
    const migratedProfiles = await api('/tp/api/app/profiles', { headers: legacyHeaders })
    expect(
      migratedSecurity.body.workspaceSecurity?.aiEgress?.sqlResults === true &&
        migratedProfiles.body.items?.some((item) => item.id === legacyProfileId),
      '旧键迁移后安全配置与 APP 档案应继续可读',
    )
    console.log('- legacy scoped settings: security:/app_profile: fallback + migration + prod schedule guard ok')
  }

  // P1-1: 跨模块关联、逐层待更新阻断与传播、父子批次运行与套件重试标偶发、草稿试跑隔离、归因人工覆写实时重算聚合
  {
    const p1Doc = await api('/tp/api/docs', {
      method: 'POST',
      body: JSON.stringify({ title: 'P1-1需求文档', content: '初始需求内容' }),
    })
    expect(p1Doc.status === 201, `创建P1文档失败：${JSON.stringify(p1Doc.body)}`)
    await api(`/tp/api/docs/${p1Doc.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    const p1Mod = await api('/tp/api/function-modules', {
      method: 'POST',
      body: JSON.stringify({ name: 'P1-1模块' }),
    })
    const p1Rule = await api('/tp/api/business-rules', {
      method: 'POST',
      body: JSON.stringify({ moduleId: p1Mod.body.item.id, title: 'P1-1业务规则', content: '规则正文', status: 'confirmed' }),
    })
    const p1Tp = await api('/tp/api/testpoints', {
      method: 'POST',
      body: JSON.stringify({ docId: p1Doc.body.item.id, moduleId: p1Mod.body.item.id, title: 'P1-1测试点', category: 'functional', priority: 'P0', description: '测试点说明' }),
    })
    await api(`/tp/api/testpoints/${p1Tp.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
    const p1Case = await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ moduleId: p1Mod.body.item.id, testPointId: p1Tp.body.item.id, title: 'P1-1主流程用例', steps: ['步骤1'] }),
    })
    expect(p1Case.status === 201, `创建P1用例失败：${JSON.stringify(p1Case.body)}`)
    // 评审通过该用例并关联一个已确认节点流
    await api(`/tp/api/cases/${p1Case.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed', review: 'passed', reviewStage: 'approved' }),
    })
    const p1ScnConfirmed = await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({ name: 'P1-1已确认节点流', steps: [] }),
    })
    expect(p1ScnConfirmed.body.item?.id, `创建P1节点流失败：${JSON.stringify(p1ScnConfirmed.body)}`)
    await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    const linkedRes = await api(`/tp/api/cases/${p1Case.body.item.id}/link-scripts`, {
      method: 'POST',
      body: JSON.stringify({ scenarioIds: [p1ScnConfirmed.body.item.id] }),
    })
    expect(linkedRes.status === 200, `关联已确认脚本失败：${JSON.stringify(linkedRes.body)}`)

    // 1) 修订已确认文档 -> 自动传播 pendingUpdate -> 阻断新用例创建与 AI 预评审
    const docRevised = await api(`/tp/api/docs/${p1Doc.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ content: '修订后的需求内容 v2' }),
    })
    expect(
      docRevised.status === 200 &&
        docRevised.body.propagated?.testPoints >= 1 &&
        docRevised.body.propagated?.rules >= 1 &&
        docRevised.body.propagated?.cases >= 1,
      `修订已确认文档应自动传播 pendingUpdate：${JSON.stringify(docRevised.body)}`,
    )
    const blockedNewCase = await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ moduleId: p1Mod.body.item.id, testPointId: p1Tp.body.item.id, title: '应被待更新阻断的用例', steps: ['s1'] }),
    })
    expect(
      blockedNewCase.status === 409 && blockedNewCase.body.code === 'PENDING_UPDATE_BLOCKED',
      `待更新测试点/规则应阻断新建用例：${JSON.stringify(blockedNewCase.body)}`,
    )
    const blockedPreReview = await api(`/tp/api/cases/${p1Case.body.item.id}/submit-review`, { method: 'POST' })
    expect(
      blockedPreReview.status === 409 && blockedPreReview.body.code === 'PENDING_UPDATE_BLOCKED',
      `待更新规则/测试点应阻断 AI 预评审：${JSON.stringify(blockedPreReview.body)}`,
    )

    // 无 L2 凭证清除待更新应被拦截；AI PATCH 不得自动清除 pendingUpdate
    const clearRuleNoCred = await api(`/tp/api/business-rules/${p1Rule.body.item.id}/confirm-no-update`, { method: 'POST', body: JSON.stringify({}) })
    expect(clearRuleNoCred.status === 403, `无凭证清除规则待更新应 403：${JSON.stringify(clearRuleNoCred.body)}`)
    const aiPatchRule = await api(`/tp/api/business-rules/${p1Rule.body.item.id}`, {
      method: 'PATCH',
      headers: { 'x-tp-actor': 'ai' },
      body: JSON.stringify({ title: 'AI尝试编辑清除待更新' }),
    })
    expect(aiPatchRule.status === 200 && aiPatchRule.body.item.pendingUpdate === true, `AI PATCH 不得自动清除 pendingUpdate：${JSON.stringify(aiPatchRule.body)}`)
    const aiExplicitClearRule = await api(`/tp/api/business-rules/${p1Rule.body.item.id}`, {
      method: 'PATCH',
      headers: { 'x-tp-actor': 'ai' },
      body: JSON.stringify({ pendingUpdate: false, status: 'confirmed' }),
    })
    expect(aiExplicitClearRule.status === 403, `AI PATCH 显式清除规则待更新或确认应 403：${JSON.stringify(aiExplicitClearRule.body)}`)
    const aiExplicitApproveCase = await api(`/tp/api/cases/${p1Case.body.item.id}`, {
      method: 'PATCH',
      headers: { 'x-tp-actor': 'ai' },
      body: JSON.stringify({ reviewStage: 'approved', pendingUpdate: false }),
    })
    expect(aiExplicitApproveCase.status === 403, `AI PATCH 显式终审通过用例或清除待更新应 403：${JSON.stringify(aiExplicitApproveCase.body)}`)

    // L2 清除规则与测试点待更新标记 -> 放行新建用例与提交评审
    const credRuleClear = await api('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l2_onetime', action: 'rule_confirm_no_update', targetId: p1Rule.body.item.id }),
    })
    const clearRule = await api(`/tp/api/business-rules/${p1Rule.body.item.id}/confirm-no-update`, {
      method: 'POST',
      body: JSON.stringify({ credentialId: credRuleClear.body.credential.id }),
    })
    expect(clearRule.status === 200 && clearRule.body.item.pendingUpdate === false, `清除规则待更新失败：${JSON.stringify(clearRule.body)}`)
    const credTpClear = await api('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l2_onetime', action: 'testpoint_confirm_no_update', targetId: p1Tp.body.item.id }),
    })
    const clearTp = await api(`/tp/api/testpoints/${p1Tp.body.item.id}/confirm-no-update`, {
      method: 'POST',
      body: JSON.stringify({ credentialId: credTpClear.body.credential.id }),
    })
    expect(clearTp.status === 200 && clearTp.body.item.pendingUpdate === false, `清除测试点待更新失败：${JSON.stringify(clearTp.body)}`)
    const unblockedCase = await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ moduleId: p1Mod.body.item.id, testPointId: p1Tp.body.item.id, title: '清除待更新后放行用例', steps: ['s1'] }),
    })
    expect(unblockedCase.status === 201, `清除待更新后应放行新建用例：${JSON.stringify(unblockedCase.body)}`)

    // 用例修订退回草稿 -> upstream_warning；复审通过 -> pending_sync；废弃 -> upstream_deprecated；恢复草稿 -> upstream_warning
    const demoted = await api(`/tp/api/cases/${p1Case.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'P1-1主流程用例-修订版' }),
    })
    expect(
      demoted.status === 200 && demoted.body.item.status === 'draft' && demoted.body.item.lastApprovedSnapshot?.title === 'P1-1主流程用例',
      `用例修订应退回草稿并保留快照：${JSON.stringify(demoted.body)}`,
    )
    const scnAfterDemote = await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`)
    expect(scnAfterDemote.body.item.syncStatus === 'upstream_warning', `用例修订应标关联脚本 upstream_warning：${JSON.stringify(scnAfterDemote.body)}`)

    const reApproved = await api(`/tp/api/cases/${p1Case.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ review: 'passed', reviewStage: 'approved' }),
    })
    expect(reApproved.status === 200 && reApproved.body.item.lastApprovedSnapshot?.title === 'P1-1主流程用例-修订版', `复审通过应更新快照：${JSON.stringify(reApproved.body)}`)
    const scnAfterReApprove = await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`)
    expect(scnAfterReApprove.body.item.syncStatus === 'pending_sync', `复审通过应标关联脚本 pending_sync：${JSON.stringify(scnAfterReApprove.body)}`)

    await api(`/tp/api/cases/${p1Case.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ reviewStage: 'deprecated' }) })
    const scnAfterDep = await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`)
    expect(scnAfterDep.body.item.syncStatus === 'upstream_deprecated', `用例废弃应标关联脚本 upstream_deprecated：${JSON.stringify(scnAfterDep.body)}`)

    await api(`/tp/api/cases/${p1Case.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ reviewStage: 'draft', status: 'draft' }) })
    const scnAfterRestore = await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`)
    expect(scnAfterRestore.body.item.syncStatus === 'upstream_warning', `用例恢复草稿应还原脚本为 upstream_warning：${JSON.stringify(scnAfterRestore.body)}`)

    // 2) 草稿脚本凭 L2 一次性凭证试跑（isTrialRun: true）且不计入聚合状态
    const draftOnlyScn = await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({ name: 'P1-1草稿试跑节点流', steps: [] }),
    })
    const trialNeedCred = await api(`/tp/api/scenarios/${draftOnlyScn.body.item.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: p0Env.body.item.id, trialRun: true }),
    })
    expect(trialNeedCred.status === 403 && trialNeedCred.body.code === 'L2_CREDENTIAL_REQUIRED', `草稿试跑缺凭证应 403：${JSON.stringify(trialNeedCred.body)}`)
    const trialCred = await api('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l2_onetime', action: 'draft_trial_run', targetId: draftOnlyScn.body.item.id }),
    })
    const trialRunRes = await api(`/tp/api/scenarios/${draftOnlyScn.body.item.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: p0Env.body.item.id, trialRun: true, credentialId: trialCred.body.credential.id }),
    })
    expect(trialRunRes.status === 200 && trialRunRes.body.run?.isTrialRun === true, `草稿试跑应标记 isTrialRun=true：${JSON.stringify(trialRunRes.body)}`)
    const trialCase = await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ moduleId: p1Mod.body.item.id, title: '仅关联草稿脚本用例', steps: ['s1'] }),
    })
    await api(`/tp/api/cases/${trialCase.body.item.id}/link-scripts`, {
      method: 'POST',
      body: JSON.stringify({ scenarioIds: [draftOnlyScn.body.item.id] }),
    })
    const trialAgg = await api(`/tp/api/cases/${trialCase.body.item.id}/aggregated-status`)
    expect(trialAgg.status === 200 && trialAgg.body.aggregatedStatus === 'unlinked', `草稿试跑不得计入用例聚合状态：${JSON.stringify(trialAgg.body)}`)

    // 3) 套件自动重试（0-3 次）通过标 flaky=true 与父子批次运行；4) 归因人工覆写实时重算聚合
    let flakyHitCount = 0
    let alwaysFail = false
    const flakyServer = createServer((_req, fRes) => {
      flakyHitCount += 1
      if (alwaysFail || flakyHitCount === 1) {
        fRes.writeHead(500, { 'content-type': 'application/json' })
        fRes.end(JSON.stringify({ ok: false, attempt: flakyHitCount }))
      } else {
        fRes.writeHead(200, { 'content-type': 'application/json' })
        fRes.end(JSON.stringify({ ok: true, attempt: flakyHitCount }))
      }
    })
    await new Promise((resolve) => flakyServer.listen(0, '127.0.0.1', resolve))
    try {
      const flakyPort = flakyServer.address().port
      const flakyEnv = await api('/tp/api/environments', {
        method: 'POST',
        body: JSON.stringify({ scope: 'api', name: 'P1-1抖动环境', baseUrl: `http://127.0.0.1:${flakyPort}` }),
      })
      const flakyApi = await api('/tp/api/interfaces', {
        method: 'POST',
        body: JSON.stringify({ name: '抖动接口', method: 'GET', path: '/flaky', assertions: [{ type: 'status', expected: 200 }] }),
      })
      const flakyScn = await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: 'P1-1抖动节点流',
          steps: [{ name: '调用抖动接口', kind: 'request', interfaceId: flakyApi.body.item.id, assertions: [{ type: 'status', expected: 200 }] }],
        }),
      })
      await api(`/tp/api/scenarios/${flakyScn.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
      const flakySuite = await api('/tp/api/suites', {
        method: 'POST',
        body: JSON.stringify({ name: 'P1-1重试套件', kind: 'scenario', scenarioIds: [flakyScn.body.item.id], retryCount: 2 }),
      })
      expect(flakySuite.status === 201 && flakySuite.body.item.retryCount === 2, `创建重试套件失败：${JSON.stringify(flakySuite.body)}`)
      const suiteRunFlaky = await api(`/tp/api/suites/${flakySuite.body.item.id}/run`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
      })
      expect(
        suiteRunFlaky.status === 200 &&
          suiteRunFlaky.body.batchRun?.kind === 'suite' &&
          suiteRunFlaky.body.batchRun?.status === 'passed' &&
          suiteRunFlaky.body.batchRun?.childRunIds?.length === 2 &&
          suiteRunFlaky.body.results?.[0]?.status === 'passed' &&
          suiteRunFlaky.body.results?.[0]?.flaky === true &&
          suiteRunFlaky.body.results?.[0]?.retryCount === 1,
        `套件重试通过应产出父批次并标 flaky=true：${JSON.stringify(suiteRunFlaky.body)}`,
      )
      const flakyChildRun = await api(`/tp/api/runs/${suiteRunFlaky.body.results[0].runId}`)
      expect(
        flakyChildRun.body.item?.parentBatchId === suiteRunFlaky.body.batchRun.id && flakyChildRun.body.item?.flaky === true,
        `子运行应回填 parentBatchId 与 flaky：${JSON.stringify(flakyChildRun.body)}`,
      )

      // 4) 归因人工覆写实时重算聚合：制造一次正式失败运行 -> 聚合=failed -> 人工覆写 env_or_flaky -> 聚合立即变为 incomplete
      const triageCase = await api('/tp/api/cases', {
        method: 'POST',
        body: JSON.stringify({ moduleId: p1Mod.body.item.id, title: 'P1-1归因覆写用例', steps: ['s1'] }),
      })
      await api(`/tp/api/cases/${triageCase.body.item.id}/link-scripts`, {
        method: 'POST',
        body: JSON.stringify({ scenarioIds: [flakyScn.body.item.id] }),
      })
      alwaysFail = true
      const failRunRes = await api(`/tp/api/scenarios/${flakyScn.body.item.id}/execute`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
      })
      expect(failRunRes.status === 200 && failRunRes.body.run?.status === 'failed', `预期正式运行失败：${JSON.stringify(failRunRes.body)}`)
      const aggBeforeOverride = await api(`/tp/api/cases/${triageCase.body.item.id}/aggregated-status`)
      expect(aggBeforeOverride.body.aggregatedStatus === 'failed', `正式运行失败后聚合应为 failed：${JSON.stringify(aggBeforeOverride.body)}`)

      const overrideRes = await api(`/tp/api/runs/${failRunRes.body.run.id}/triage`, {
        method: 'PATCH',
        body: JSON.stringify({ conclusion: 'env_or_flaky', note: '测试环境网络抖动' }),
      })
      expect(
        overrideRes.status === 200 &&
          overrideRes.body.item?.triageConclusion === 'env_or_flaky' &&
          overrideRes.body.recomputedCases?.some((c) => c.caseId === triageCase.body.item.id && c.aggregatedStatus === 'incomplete'),
        `归因覆写为 env_or_flaky 后应立即重算聚合为 incomplete：${JSON.stringify(overrideRes.body)}`,
      )
      const aggAfterOverride = await api(`/tp/api/cases/${triageCase.body.item.id}/aggregated-status`)
      expect(aggAfterOverride.body.aggregatedStatus === 'incomplete', `覆写后查询聚合状态应为 incomplete：${JSON.stringify(aggAfterOverride.body)}`)
    } finally {
      await new Promise((resolve) => flakyServer.close(resolve))
    }

    console.log('- P1-1 closure: pendingUpdate propagation/blocking/clear, case syncStatus lifecycle, draft trialRun exclusion, suite retry flaky & batchRun, triage override live recompute ok')
  }

  // P1-2: 统一鉴权（Bearer / API-Key / Login Fixture）、默认只读 DB 连接绑定、节点流 condition/loop/db_assert 与数据驱动后台异步执行
  {
    const seenAuthHeaders = []
    let loopHits = 0
    let skipHits = 0
    const p12Server = createServer((sReq, sRes) => {
      if (sReq.url === '/echo-auth') {
        seenAuthHeaders.push({
          authorization: sReq.headers.authorization ?? null,
          customKey: sReq.headers['x-custom-key'] ?? null,
        })
        sRes.writeHead(200, { 'content-type': 'application/json' })
        sRes.end(JSON.stringify({ ok: true, token: 'login-tok-999' }))
        return
      }
      if (sReq.url === '/loop-hit') {
        loopHits += 1
        sRes.writeHead(200, { 'content-type': 'application/json' })
        sRes.end(JSON.stringify({ ok: true, count: loopHits }))
        return
      }
      if (sReq.url === '/should-skip') {
        skipHits += 1
        sRes.writeHead(200, { 'content-type': 'application/json' })
        sRes.end(JSON.stringify({ ok: true }))
        return
      }
      sRes.writeHead(200, { 'content-type': 'application/json' })
      sRes.end(JSON.stringify({ ok: true }))
    })
    await new Promise((resolve) => p12Server.listen(0, '127.0.0.1', resolve))
    try {
      const p12Port = p12Server.address().port
      const echoApi = await api('/tp/api/interfaces', {
        method: 'POST',
        body: JSON.stringify({ name: 'P1-2回显鉴权', method: 'GET', path: '/echo-auth' }),
      })
      const loopApi = await api('/tp/api/interfaces', {
        method: 'POST',
        body: JSON.stringify({ name: 'P1-2循环接口', method: 'GET', path: '/loop-hit' }),
      })
      const skipApi = await api('/tp/api/interfaces', {
        method: 'POST',
        body: JSON.stringify({ name: 'P1-2跳过接口', method: 'GET', path: '/should-skip' }),
      })

      // 1) Bearer 统一鉴权 + 默认只读 DB 连接绑定
      const p12DbPath = join(tmpdir(), `tp-p12-${Date.now()}.sqlite`)
      execFileSync('sqlite3', [p12DbPath, 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO users VALUES (1, "alice"), (2, "bob");'])
      const p12DbConn = await api('/tp/api/db/connections', {
        method: 'POST',
        body: JSON.stringify({ name: 'P1-2只读库', kind: 'sqlite', path: p12DbPath, envTag: 'test' }),
      })
      expect(p12DbConn.status === 201 && p12DbConn.body.item?.id, `创建P1-2 SQLite 连接失败：${JSON.stringify(p12DbConn.body)}`)
      const bearerEnv = await api('/tp/api/environments', {
        method: 'POST',
        body: JSON.stringify({
          scope: 'api',
          name: 'P1-2-Bearer环境',
          baseUrl: `http://127.0.0.1:${p12Port}`,
          variables: [{ key: 'apiToken', value: 'secret-xyz', secret: false }],
          authConfig: { type: 'bearer', tokenRef: 'apiToken' },
          defaultDbConnectionId: p12DbConn.body.item.id,
        }),
      })
      expect(
        bearerEnv.status === 201 &&
          bearerEnv.body.item.authConfig?.type === 'bearer' &&
          bearerEnv.body.item.defaultDbConnectionId === p12DbConn.body.item.id,
        `创建 Bearer + 默认 DB 环境失败：${JSON.stringify(bearerEnv.body)}`,
      )
      await api('/tp/api/execute', {
        method: 'POST',
        body: JSON.stringify({ interfaceId: echoApi.body.item.id, environmentId: bearerEnv.body.item.id }),
      })
      expect(seenAuthHeaders.at(-1)?.authorization === 'Bearer secret-xyz', `Bearer 鉴权未注入：${JSON.stringify(seenAuthHeaders)}`)

      // 2) API-Key 统一鉴权
      const apiKeyEnv = await api('/tp/api/environments', {
        method: 'POST',
        body: JSON.stringify({
          scope: 'api',
          name: 'P1-2-ApiKey环境',
          baseUrl: `http://127.0.0.1:${p12Port}`,
          variables: [{ key: 'myKey', value: 'k-123', secret: false }],
          authConfig: { type: 'api_key', headerName: 'X-Custom-Key', tokenRef: 'myKey' },
        }),
      })
      await api('/tp/api/execute', {
        method: 'POST',
        body: JSON.stringify({ interfaceId: echoApi.body.item.id, environmentId: apiKeyEnv.body.item.id }),
      })
      expect(seenAuthHeaders.at(-1)?.customKey === 'k-123', `API-Key 鉴权未注入：${JSON.stringify(seenAuthHeaders)}`)

      // 3) Login Fixture 统一鉴权
      const loginFix = await api('/tp/api/fixtures', {
        method: 'POST',
        body: JSON.stringify({
          name: 'P1-2登录夹具',
          steps: [{ name: '登录取token', kind: 'request', interfaceId: echoApi.body.item.id, extracts: [{ name: 'loginTok', from: 'jsonpath', expr: '$.token' }] }],
        }),
      })
      const loginEnv = await api('/tp/api/environments', {
        method: 'POST',
        body: JSON.stringify({
          scope: 'api',
          name: 'P1-2-LoginFixture环境',
          baseUrl: `http://127.0.0.1:${p12Port}`,
          authConfig: { type: 'login_fixture', fixtureId: loginFix.body.item.id },
        }),
      })
      const loginScn = await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: 'P1-2登录夹具节点流',
          steps: [{ name: '携带登录态请求', kind: 'request', interfaceId: echoApi.body.item.id, headers: { Authorization: 'Bearer {{loginTok}}' } }],
        }),
      })
      await api(`/tp/api/scenarios/${loginScn.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
      const loginRun = await api(`/tp/api/scenarios/${loginScn.body.item.id}/execute`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: loginEnv.body.item.id }),
      })
      expect(
        loginRun.status === 200 && loginRun.body.run?.status === 'passed' && seenAuthHeaders.at(-1)?.authorization === 'Bearer login-tok-999',
        `Login Fixture 鉴权未生效：${JSON.stringify(loginRun.body)}`,
      )

      // 4) 节点流 condition（跳过）+ loop（3 次）+ db_assert（复用环境默认 DB-001 只读查询）
      const engineScn = await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: 'P1-2流程引擎节点流',
          steps: [
            { name: '条件不命中', kind: 'condition', conditionExpr: '{{mode}} == "run"' },
            { name: '应被跳过', kind: 'request', interfaceId: skipApi.body.item.id },
            { name: '循环3次', kind: 'loop', loopCount: 3 },
            { name: '循环目标接口', kind: 'request', interfaceId: loopApi.body.item.id },
            { name: '只读DB行数断言', kind: 'db_assert', body: 'SELECT id FROM users', expectedRowCount: 2 },
          ],
        }),
      })
      await api(`/tp/api/scenarios/${engineScn.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
      const engineRun = await api(`/tp/api/scenarios/${engineScn.body.item.id}/execute`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: bearerEnv.body.item.id, variables: { mode: 'skip' } }),
      })
      expect(
        engineRun.status === 200 &&
          engineRun.body.run?.status === 'passed' &&
          skipHits === 0 &&
          loopHits === 3 &&
          engineRun.body.run?.extracted?.__dbRowCount === '2',
        `流程引擎 condition/loop/db_assert 验证失败：skipHits=${skipHits} loopHits=${loopHits} body=${JSON.stringify(engineRun.body)}`,
      )
      // 4b) 异步单场景分支同样支持 env 登录夹具 + db_assert
      const engineAsyncStart = await api(`/tp/api/scenarios/${engineScn.body.item.id}/execute?async=1`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: bearerEnv.body.item.id, variables: { mode: 'skip' } }),
      })
      expect(engineAsyncStart.status === 202 && engineAsyncStart.body.run?.id, `异步流程引擎启动失败：${JSON.stringify(engineAsyncStart.body)}`)
      const engineAsyncDone = await pollRun(engineAsyncStart.body.run.id)
      expect(
        engineAsyncDone.status === 'passed' && engineAsyncDone.extracted?.__dbRowCount === '2',
        `异步单场景 db_assert 未生效：${JSON.stringify(engineAsyncDone)}`,
      )

      // 5) 数据驱动后台异步执行（?async=1 + dataRows -> 202 + 父子 BatchRun）
      const ddScn = await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: 'P1-2数据驱动异步节点流',
          steps: [{ name: '执行请求', kind: 'request', interfaceId: echoApi.body.item.id }],
        }),
      })
      await api(`/tp/api/scenarios/${ddScn.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
      const ddAsync = await api(`/tp/api/scenarios/${ddScn.body.item.id}/execute?async=1`, {
        method: 'POST',
        body: JSON.stringify({
          environmentId: bearerEnv.body.item.id,
          dataRows: [
            { name: '行1', variables: { v: '1' } },
            { name: '行2', variables: { v: '2' } },
          ],
        }),
      })
      expect(ddAsync.status === 202 && ddAsync.body.async === true && ddAsync.body.batchRun?.id, `数据驱动异步应返回 202 与 batchRun：${JSON.stringify(ddAsync.body)}`)
      let finishedBatch = null
      for (let i = 0; i < 40; i += 1) {
        const bList = await api('/tp/api/batch-runs')
        const found = (bList.body.items ?? []).find((b) => b.id === ddAsync.body.batchRun.id)
        if (found && found.status !== 'running' && found.status !== 'queued') {
          finishedBatch = found
          break
        }
        await new Promise((r) => setTimeout(r, 100))
      }
      expect(
        finishedBatch && finishedBatch.status === 'passed' && finishedBatch.counts?.passed === 2 && finishedBatch.childRunIds?.length === 2,
        `数据驱动后台批次未完成：${JSON.stringify(finishedBatch)}`,
      )
    } finally {
      await new Promise((resolve) => p12Server.close(resolve))
    }

    console.log('- P1-2 closure: Bearer/API-Key/LoginFixture auth, default DB binding, condition/loop/db_assert engine & async data-driven batchRun ok')
  }

  /* ---------------- P1-4 / P1-5 / Android 控件树真实 XML 解析专项验收 ---------------- */
  {
    // 1. P1-4: 缺陷防重（仅 scriptId 相同不误合并）与已解决真实重跑一键复测 + 脚本已删 409 + 变更回归计划与合并 L2 确认
    const bugA = await api('/tp/api/defects', {
      method: 'POST',
      body: JSON.stringify({
        title: 'P1-4 登录按钮无响应',
        severity: 'critical',
        status: 'open',
        webScriptId: 'WEB-001',
      }),
    })
    expect(bugA.status === 201 && bugA.body.item?.id, `创建缺陷 A 失败：${JSON.stringify(bugA.body)}`)
    const dedupRes = await api('/tp/api/defects/dedup-check', {
      method: 'POST',
      body: JSON.stringify({ title: 'P1-4 登录按钮无响应' }),
    })
    expect(
      dedupRes.status === 200 &&
        dedupRes.body.recommendation === 'merge_existing' &&
        (dedupRes.body.matchedOpen ?? []).some((d) => d.id === bugA.body.item.id),
      `相似缺陷防重未命中：${JSON.stringify(dedupRes.body)}`,
    )
    const dedupPrefix = await api('/tp/api/defects/dedup-check', {
      method: 'POST',
      body: JSON.stringify({ title: 'P1-4 登录按钮无响应（复现）' }),
    })
    expect(
      dedupPrefix.status === 200 &&
        dedupPrefix.body.recommendation === 'merge_existing' &&
        (dedupPrefix.body.matchedOpen ?? []).some((d) => d.id === bugA.body.item.id),
      `相似前缀标题防重应命中：${JSON.stringify(dedupPrefix.body)}`,
    )
    const dedupDifferent = await api('/tp/api/defects/dedup-check', {
      method: 'POST',
      body: JSON.stringify({ title: '完全不相关的支付超时问题', webScriptId: 'WEB-001' }),
    })
    expect(
      dedupDifferent.status === 200 &&
        !(dedupDifferent.body.matchedOpen ?? []).some((d) => d.id === bugA.body.item.id),
      `仅 webScriptId 相同不应误合并不同缺陷：${JSON.stringify(dedupDifferent.body)}`,
    )
    // 无关联脚本的缺陷复测应返回 409
    const bugNoScript = await api('/tp/api/defects', {
      method: 'POST',
      body: JSON.stringify({ title: '无脚本缺陷409测试', status: 'resolved' }),
    })
    const retest409 = await api(`/tp/api/defects/${bugNoScript.body.item.id}/retest`, { method: 'POST', body: JSON.stringify({}) })
    expect(retest409.status === 409, `无关联脚本复测应返回 409：${JSON.stringify(retest409.body)}`)

    // 关联真实通过场景的缺陷：修改为不关联 webScriptId（仅 runId -> SCN-001）以验证真实场景重跑通过
    const bugRealPass = await api('/tp/api/defects', {
      method: 'POST',
      body: JSON.stringify({ title: 'P1-4 真实重跑通过测试', status: 'resolved', runId: scenarioRun.body.run.id }),
    })
    const retestRes = await api(`/tp/api/defects/${bugRealPass.body.item.id}/retest`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
    expect(
      retestRes.status === 200 &&
        /^RUN-\d{3,}$/.test(retestRes.body.retestRunId) &&
        retestRes.body.outcome === 'passed' &&
        retestRes.body.suggestClose === true &&
        (retestRes.body.item?.retestRunIds ?? []).includes(retestRes.body.retestRunId),
      `已解决缺陷真实一键复测失败：${JSON.stringify(retestRes.body)}`,
    )
    // P2 加固：缺陷一键复测必须来自人工界面（AI/CLI 调用应返回 403）
    const retestFromAi = await api(`/tp/api/defects/${bugRealPass.body.item.id}/retest`, {
      method: 'POST',
      headers: { 'x-tp-actor': 'ai' },
      body: JSON.stringify({}),
    })
    expect(retestFromAi.status === 403, `AI 调用缺陷一键复测应被拒绝：${JSON.stringify(retestFromAi.body)}`)

    // P2 加固：/tp/api/health 暴露 hostConflict 字段
    const healthCheckP2 = await api('/tp/api/health')
    expect(healthCheckP2.status === 200 && 'hostConflict' in healthCheckP2.body, `健康检查缺少 hostConflict 字段：${JSON.stringify(healthCheckP2.body)}`)

    // 验证草稿节点流未传 trialRun 也必须强制 L2 凭证（不可绕过）
    const draftScnGuard = await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '草稿防绕过节点流',
        steps: [{ kind: 'request', interfaceId: 'API-005', name: '健康检查' }],
      }),
    })
    const bypassAttempt = await api(`/tp/api/scenarios/${draftScnGuard.body.item.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: 'ENV-001' }),
    })
    expect(
      bypassAttempt.status === 403 && bypassAttempt.body.code === 'L2_CREDENTIAL_REQUIRED',
      `草稿节点流不传 trialRun 也应被 L2 拦截：${JSON.stringify(bypassAttempt.body)}`,
    )

    const regPlan = await api('/tp/api/source/regression-plan', {
      method: 'POST',
      body: JSON.stringify({ changedFilesCount: 3 }),
    })
    expect(regPlan.status === 200 && Array.isArray(regPlan.body.confirmedWebIds), `生成变更回归计划失败：${JSON.stringify(regPlan.body)}`)
    const regConfirm = await api('/tp/api/source/regression-confirm', {
      method: 'POST',
      body: JSON.stringify({ scriptIds: regPlan.body.confirmedWebIds }),
    })
    expect(
      regConfirm.status === 201 && regConfirm.body.batch?.kind === 'regression',
      `变更回归合并 L2 确认失败：${JSON.stringify(regConfirm.body)}`,
    )

    // 2. P1-5: 压测阶梯加压 rampUpSec + 有限步接口链路 scenarioId + 固化监控快照
    const perfScn = await api('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'P1-5 阶梯链路压测',
        method: 'GET',
        url: 'http://127.0.0.1:4173/health',
        vus: 2,
        rampUpSec: 1,
        scenarioId: 'SCN-001',
        durationSec: 2,
      }),
    })
    expect(
      perfScn.status === 201 && perfScn.body.item?.rampUpSec === 1 && perfScn.body.item?.scenarioId === 'SCN-001',
      `创建 P1-5 压测场景失败：${JSON.stringify(perfScn.body)}`,
    )
    const perfPatch = await api(`/tp/api/perf/scenarios/${perfScn.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ rampUpSec: 0, scenarioId: 'SCN-001' }),
    })
    expect(
      perfPatch.status === 200 && perfPatch.body.item?.rampUpSec === 0 && perfPatch.body.item?.scenarioId === 'SCN-001',
      `更新 P1-5 压测场景失败：${JSON.stringify(perfPatch.body)}`,
    )
    const perfExec = await api(`/tp/api/perf/scenarios/${perfScn.body.item.id}/run`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
    const perfSeries = perfExec.body.run?.perf?.series ?? []
    expect(
      perfExec.status === 200 &&
        perfExec.body.run?.perf?.linkedScenarioId === 'SCN-001' &&
        (perfExec.body.run?.perf?.monitorSnapshot?.source === 'host' || perfExec.body.run?.perf?.monitorSnapshot?.source === 'hybrid') &&
        typeof perfExec.body.run?.perf?.monitorSnapshot?.capturedAt === 'string' &&
        typeof perfExec.body.run?.perf?.monitorSnapshot?.rssMb === 'number' &&
        perfSeries.length > 0 &&
        perfSeries.every(
          (pt) =>
            typeof pt.p50Ms === 'number' &&
            typeof pt.p90Ms === 'number' &&
            typeof pt.p95Ms === 'number' &&
            typeof pt.p99Ms === 'number' &&
            pt.p50Ms <= pt.p90Ms &&
            pt.p90Ms <= pt.p95Ms &&
            pt.p95Ms <= pt.p99Ms,
        ),
      `P1-5 压测运行未固化监控快照、链路标识或逐秒分位序列：${JSON.stringify(perfExec.body.run?.perf)}`,
    )

    // 2b. 有限步接口链路真实多步执行（step1 提取 token -> step2 携带校验）+ Mock Prometheus hybrid 快照
    let chainStep2Hits = 0
    let promQueries = 0
    const chainPromServer = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (u.pathname === '/chain/login') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ token: 'chain-tok-99' }))
        return
      }
      if (u.pathname === '/chain/profile') {
        if (req.headers['x-chain-token'] === 'chain-tok-99') {
          chainStep2Hits += 1
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: true }))
        } else {
          res.writeHead(401, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false }))
        }
        return
      }
      if (u.pathname === '/api/v1/query_range') {
        promQueries += 1
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          status: 'success',
          data: {
            resultType: 'matrix',
            result: [{ metric: { job: 'demo' }, values: [[1700000000, '42.5'], [1700000015, '55.0']] }],
          },
        }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise((resolve) => chainPromServer.listen(0, '127.0.0.1', resolve))
    const cpPort = chainPromServer.address().port
    try {
      const cpEnv = await api('/tp/api/environments', {
        method: 'POST',
        body: JSON.stringify({ name: '链路压测环境', baseUrl: `http://127.0.0.1:${cpPort}`, scope: 'api' }),
      })
      const apiStep1 = await api('/tp/api/interfaces', {
        method: 'POST',
        body: JSON.stringify({ name: '链路登录', method: 'GET', path: '/chain/login' }),
      })
      const apiStep2 = await api('/tp/api/interfaces', {
        method: 'POST',
        body: JSON.stringify({ name: '链路详情', method: 'GET', path: '/chain/profile' }),
      })
      const chainScn = await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: '两步链路压测场景',
          steps: [
            { kind: 'request', interfaceId: apiStep1.body.item.id, name: '取令牌', extracts: [{ name: 'tk', from: 'jsonpath', expr: '$.token' }] },
            { kind: 'request', interfaceId: apiStep2.body.item.id, name: '查详情', headers: { 'x-chain-token': '{{tk}}' } },
          ],
        }),
      })
      await api(`/tp/api/scenarios/${chainScn.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
      const promColl = await api('/tp/api/perf/collectors', {
        method: 'POST',
        body: JSON.stringify({ name: 'MockProm', baseUrl: `http://127.0.0.1:${cpPort}` }),
      })
      const chainPerf = await api('/tp/api/perf/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: '真实两步链路压测',
          method: 'GET',
          url: `http://127.0.0.1:${cpPort}/chain/login`,
          environmentId: cpEnv.body.item.id,
          scenarioId: chainScn.body.item.id,
          vus: 2,
          durationSec: 1,
        }),
      })
      const chainPerfRun = await api(`/tp/api/perf/scenarios/${chainPerf.body.item.id}/run`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      expect(
        chainPerfRun.status === 200 &&
          chainStep2Hits > 0 &&
          chainPerfRun.body.run?.perf?.success > 0 &&
          chainPerfRun.body.run?.perf?.failed === 0 &&
          promQueries > 0 &&
          chainPerfRun.body.run?.perf?.monitorSnapshot?.source === 'hybrid' &&
          (chainPerfRun.body.run?.perf?.monitorSnapshot?.panels ?? []).length > 0,
        `有限步链路压测或 Prometheus hybrid 快照验证失败：hits=${chainStep2Hits} prom=${promQueries} perf=${JSON.stringify(chainPerfRun.body.run?.perf)}`,
      )
      await api(`/tp/api/perf/collectors/${promColl.body.item.id}`, { method: 'DELETE' })
    } finally {
      await new Promise((resolve) => chainPromServer.close(resolve))
    }

    // 3. Android 控件树真实 XML 解析 + /ui-tree 路由回退
    const { parseAndroidUiHierarchyXml } = await import('../dist/host/index.js')
    const sampleXml = `UI hierchary dumped to: /data/local/tmp/tp_window_dump.xml
<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="android:id/content" class="android.widget.FrameLayout" package="com.demo.app" content-desc="" clickable="false" enabled="true" scrollable="false" bounds="[0,0][1080,2400]">
    <node index="0" text="登录 &amp; 注册" resource-id="com.demo.app:id/btn_login" class="android.widget.Button" package="com.demo.app" content-desc="login_button" clickable="true" enabled="true" scrollable="false" bounds="[120,800][960,940]" />
  </node>
</hierarchy>`
    const parsedNodes = parseAndroidUiHierarchyXml(sampleXml)
    expect(
      parsedNodes.length === 2 &&
        parsedNodes[0].depth === 0 &&
        parsedNodes[0].resourceId === 'android:id/content' &&
        parsedNodes[1].depth === 1 &&
        parsedNodes[1].resourceId === 'com.demo.app:id/btn_login' &&
        parsedNodes[1].contentDesc === 'login_button' &&
        parsedNodes[1].text === '登录 & 注册' &&
        parsedNodes[1].clickable === true &&
        parsedNodes[1].bounds === '[120,800][960,940]',
      `Android UI 树 XML 解析结果不符合预期：${JSON.stringify(parsedNodes)}`,
    )
    const devCreate = await api('/tp/api/devices', {
      method: 'POST',
      body: JSON.stringify({ name: 'UI树测试设备', platform: 'android', serial: '' }),
    })
    expect(devCreate.status === 201 && devCreate.body.item?.id, `创建测试设备失败：${JSON.stringify(devCreate.body)}`)
    const uiTreeRes = await api(`/tp/api/app/devices/${devCreate.body.item.id}/ui-tree`)
    expect(
      uiTreeRes.status === 200 &&
        uiTreeRes.body.source === 'fallback' &&
        typeof uiTreeRes.body.warning === 'string' &&
        Array.isArray(uiTreeRes.body.nodes) &&
        uiTreeRes.body.nodes.length >= 1,
      `Android /ui-tree 回退响应异常：${JSON.stringify(uiTreeRes.body)}`,
    )

    // 4. Zod v4 全局中文校验文案回归（缺参/枚举不匹配不得裸露英文 Invalid ...）
    const zodZhBadProj = await api('/tp/api/projects', { method: 'POST', body: JSON.stringify({ name: '缺key项目' }) })
    expect(
      zodZhBadProj.status === 422 &&
        typeof zodZhBadProj.body.error === 'string' &&
        !/^Invalid /i.test(zodZhBadProj.body.error) &&
        /无效|期望/.test(zodZhBadProj.body.error),
      `Zod 缺参校验应返回中文文案：${JSON.stringify(zodZhBadProj.body)}`,
    )
    const zodZhBadDef = await api('/tp/api/defects', { method: 'POST', body: JSON.stringify({ title: 'bad', severity: 'major' }) })
    expect(
      zodZhBadDef.status === 422 &&
        typeof zodZhBadDef.body.error === 'string' &&
        !/^Invalid /i.test(zodZhBadDef.body.error) &&
        /无效|期望/.test(zodZhBadDef.body.error),
      `Zod 枚举校验应返回中文文案：${JSON.stringify(zodZhBadDef.body)}`,
    )

    console.log('- P1-4/P1-5/Android UI-Tree: defect dedup/retest, regression L2 batch, perf rampUp/scenario/monitorSnapshot & adb XML parser ok')
  }
}

/* ===== 隐藏模块后台计划提醒回归：overview.hiddenPlanAlerts / 自动暂停 / 恢复 / 清理 ===== */
{
  console.log('- hidden-plans: start')
  const isoAgo = (ms) => new Date(Date.now() - ms).toISOString()
  const mkSuiteKind = async (name, kind) => {
    const created = await api('/tp/api/suites', { method: 'POST', body: JSON.stringify({ name, kind, description: 'hidden-plan-alert regression' }) })
    expect(created.status === 201, `[hidden-alerts] 创建 ${kind} 套件失败：${JSON.stringify(created.body)}`)
    return created.body.item
  }
  const mkStoredPlan = async (name, suiteId, patch = {}) => {
    const created = await api('/tp/api/plans', { method: 'POST', body: JSON.stringify({ name, suiteId, cron: '0 9 * * 1-5', enabled: false }) })
    expect(created.status === 201, `[hidden-alerts] 创建计划失败：${JSON.stringify(created.body)}`)
    const id = created.body.item.id
    tables.get('plans').set(id, { ...tables.get('plans').get(id), environmentId: 'ENV-001', ...patch })
    return id
  }
  const suiteApi = await mkSuiteKind('隐藏提醒API套件', 'scenario')
  const suiteWeb = await mkSuiteKind('隐藏提醒Web套件', 'web')
  const suiteApp = await mkSuiteKind('隐藏提醒APP套件', 'app')
  const planWebRun = await mkStoredPlan('隐藏后仍在跑的Web计划', suiteWeb.id, { enabled: true, paused: false, cron: '* * * * *', lastRunAt: isoAgo(3 * 60_000), createdAt: isoAgo(10 * 60_000), updatedAt: isoAgo(3 * 60_000) })
  const planApiOdd = await mkStoredPlan('异常状态API计划', suiteApi.id, { enabled: true, paused: true, cron: '0 9 * * 1-5' })
  const planAppAutoPaused = await mkStoredPlan('校验失败自动暂停APP计划', suiteApp.id, { enabled: false, paused: true, lastError: 'L2 授权凭证已失效，请重新签发', lastRunAt: isoAgo(60_000) })
  const planWebManualPaused = await mkStoredPlan('已手动暂停的Web计划', suiteWeb.id, { enabled: false, paused: true, lastError: null })
  const planWebOff = await mkStoredPlan('已关闭的Web计划', suiteWeb.id, { enabled: false, paused: false })

  // 1) 仅隐藏 web：只提醒 web 模块的启用计划；api/app 虽启用但模块可见 → 不出现
  const hideWeb = await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { web: false } }) })
  expect(hideWeb.status === 200, `[hidden-alerts] 隐藏 web 失败：${JSON.stringify(hideWeb.body)}`)
  const ovWeb = await api('/tp/api/overview')
  expect(ovWeb.status === 200 && ovWeb.body.hiddenPlanAlerts, `[hidden-alerts] overview 缺少 hiddenPlanAlerts：${JSON.stringify(ovWeb.body).slice(0, 300)}`)
  let alerts = ovWeb.body.hiddenPlanAlerts
  expect(JSON.stringify(alerts.hiddenModules) === JSON.stringify(['web']), `[hidden-alerts] 仅隐藏 web 时 hiddenModules 应为 ['web']，实际 ${JSON.stringify(alerts.hiddenModules)}`)
  expect(alerts.items.every((item) => item.moduleId === 'web'), `[hidden-alerts] 可见模块/api/app 计划不应出现：${JSON.stringify(alerts.items.map((i) => i.moduleId + ':' + i.planId))}`)
  const webItem = alerts.items.find((item) => item.planId === planWebRun)
  expect(webItem && webItem.planType === 'plan' && webItem.moduleId === 'web' && webItem.running === true, `[hidden-alerts] web 启用计划应标记 running：${JSON.stringify(webItem)}`)
  expect(webItem.failed === false && webItem.missed === true && webItem.missedCount >= 2 && webItem.missedCount <= 5 && typeof webItem.missedSince === 'string', `[hidden-alerts] 已错过推算异常：${JSON.stringify({ missed: webItem.missed, count: webItem.missedCount, since: webItem.missedSince })}`)
  expect(webItem.cron === '* * * * *' && typeof webItem.nextRunAt === 'string' && webItem.suiteId === suiteWeb.id && webItem.suiteName === suiteWeb.name, `[hidden-alerts] cron/nextRunAt/suite 映射异常：${JSON.stringify(webItem)}`)
  expect(!alerts.items.some((item) => [planApiOdd, planAppAutoPaused, planWebManualPaused, planWebOff].includes(item.planId)), '[hidden-alerts] 可见模块计划、已手动暂停或已关闭计划不应出现')
  expect(alerts.modules.length === 1 && alerts.modules[0].moduleId === 'web' && alerts.modules[0].runningCount >= 1 && alerts.modules[0].missedPlanCount >= 1, `[hidden-alerts] web 模块汇总异常：${JSON.stringify(alerts.modules)}`)
  expect(alerts.totals.running >= 1 && alerts.totals.missedRuns >= 2, `[hidden-alerts] totals 异常：${JSON.stringify(alerts.totals)}`)

  // 2) 全部隐藏 + 压测计划：校验 perf 映射、自动暂停失败提醒、enabled+paused 不一致
  const perfScenario = await api('/tp/api/perf/scenarios', { method: 'POST', body: JSON.stringify({ name: '隐藏提醒压测场景', url: 'http://127.0.0.1:1/hidden-alert', vus: 1, durationSec: 1 }) })
  expect(perfScenario.status === 201, `[hidden-alerts] 创建压测场景失败：${JSON.stringify(perfScenario.body)}`)
  const perfPlan = await api('/tp/api/perf/plans', { method: 'POST', body: JSON.stringify({ name: '隐藏模块压测计划', scenarioId: perfScenario.body.item.id, cron: '0 9 * * 1-5', enabled: false }) })
  expect(perfPlan.status === 201, `[hidden-alerts] 创建压测计划失败：${JSON.stringify(perfPlan.body)}`)
  const perfPlanId = perfPlan.body.item.id
  tables.get('perfplans').set(perfPlanId, { ...tables.get('perfplans').get(perfPlanId), enabled: true, paused: false, lastError: '上次压测运行失败：HTTP 500', lastRunAt: isoAgo(2 * 60_000), updatedAt: isoAgo(2 * 60_000) })
  const hideAll = await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { api: false, web: false, app: false, perf: false } }) })
  expect(hideAll.status === 200, `[hidden-alerts] 隐藏全部模块失败：${JSON.stringify(hideAll.body)}`)
  const ovAll = await api('/tp/api/overview')
  alerts = ovAll.body.hiddenPlanAlerts
  expect(JSON.stringify(alerts.hiddenModules) === JSON.stringify(['api', 'web', 'app', 'perf']), `[hidden-alerts] 全部隐藏时 hiddenModules 异常：${JSON.stringify(alerts.hiddenModules)}`)
  const apiItem = alerts.items.find((item) => item.planId === planApiOdd)
  expect(apiItem && apiItem.moduleId === 'api' && apiItem.running === true && apiItem.inconsistent === true && apiItem.failed === false, `[hidden-alerts] enabled+paused 歧义计划应按 running+inconsistent 处理：${JSON.stringify(apiItem)}`)
  const appItem = alerts.items.find((item) => item.planId === planAppAutoPaused)
  expect(appItem && appItem.moduleId === 'app' && appItem.running === false && appItem.autoPaused === true && appItem.failed === true && appItem.lastError === 'L2 授权凭证已失效，请重新签发', `[hidden-alerts] 自动暂停计划应 autoPaused+failed 且不算 running：${JSON.stringify(appItem)}`)
  expect(!alerts.items.some((item) => [planWebManualPaused, planWebOff].includes(item.planId)), '[hidden-alerts] 已手动暂停/已关闭计划不应出现')
  const perfItem = alerts.items.find((item) => item.planId === perfPlanId)
  expect(perfItem && perfItem.moduleId === 'perf' && perfItem.planType === 'perfplan' && perfItem.running === true && perfItem.failed === true && perfItem.missed === false && perfItem.lastError === '上次压测运行失败：HTTP 500' && perfItem.scenarioId === perfScenario.body.item.id && perfItem.scenarioName === '隐藏提醒压测场景' && perfItem.suiteId === null, `[hidden-alerts] perf 计划映射/失败提醒异常：${JSON.stringify(perfItem)}`)
  expect(alerts.totals.failed >= 2 && alerts.totals.autoPaused >= 1 && alerts.totals.running >= 3, `[hidden-alerts] 全部隐藏 totals 异常：${JSON.stringify(alerts.totals)}`)
  expect(alerts.modules.map((m) => m.moduleId).join(',') === 'api,web,app,perf', `[hidden-alerts] 模块汇总顺序异常：${JSON.stringify(alerts.modules.map((m) => m.moduleId))}`)

  // 3) PATCH 暂停真实生效：普通 plan / perfplan（保留 lastError 并标记 paused）
  const pausePlan = await api(`/tp/api/plans/${planWebRun}`, { method: 'PATCH', body: JSON.stringify({ enabled: false, paused: true }) })
  expect(pausePlan.status === 200 && pausePlan.body.item.enabled === false && pausePlan.body.item.paused === true, `[hidden-alerts] PATCH plan 暂停 ${planWebRun} 失败：${JSON.stringify(pausePlan.body).slice(0, 300)}`)
  const pausePerf = await api(`/tp/api/perf/plans/${perfPlanId}`, { method: 'PATCH', body: JSON.stringify({ enabled: false, paused: true }) })
  expect(pausePerf.status === 200 && pausePerf.body.item.enabled === false && pausePerf.body.item.paused === true && pausePerf.body.item.lastError === '上次压测运行失败：HTTP 500', `[hidden-alerts] PATCH perfplan 暂停失败或 lastError 丢失：${JSON.stringify(pausePerf.body).slice(0, 300)}`)
  const ovPaused = await api('/tp/api/overview')
  alerts = ovPaused.body.hiddenPlanAlerts
  const pausedPerfItem = alerts.items.find((item) => item.planId === perfPlanId)
  expect(pausedPerfItem && pausedPerfItem.running === false && pausedPerfItem.autoPaused === true && pausedPerfItem.failed === true, `[hidden-alerts] perf 暂停后应移出后台运行但保留失败提醒：${JSON.stringify(pausedPerfItem)}`)
  expect(!alerts.items.some((item) => item.planId === planWebRun), '[hidden-alerts] 无 lastError 的普通计划暂停成功后应移出提醒')
  expect(alerts.totals.running >= 2, `[hidden-alerts] 暂停后 running 计数应下降：${JSON.stringify(alerts.totals)}`)
  console.log('- hidden-plans: overview.hiddenPlanAlerts / pause regression ok')

  // 4) 恢复设置与清理
  const restore = await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { api: null, web: null, app: null, perf: null } }) })
  expect(restore.status === 200, `[hidden-alerts] 恢复模块显示失败：${JSON.stringify(restore.body)}`)
  const ovRestored = await api('/tp/api/overview')
  expect(JSON.stringify(ovRestored.body.hiddenPlanAlerts.hiddenModules) === '[]', `[hidden-alerts] 恢复后 hiddenModules 应为空：${JSON.stringify(ovRestored.body.hiddenPlanAlerts.hiddenModules)}`)
  for (const [tableName, id] of [['plans', planWebRun], ['plans', planApiOdd], ['plans', planAppAutoPaused], ['plans', planWebManualPaused], ['plans', planWebOff], ['perfplans', perfPlanId], ['suites', suiteApi.id], ['suites', suiteWeb.id], ['suites', suiteApp.id], ['perfscenarios', perfScenario.body.item.id]]) {
    try { tables.get(tableName)?.delete(id) } catch { /* ignore */ }
  }
  console.log('- hidden-plans: restore & cleanup ok')
}

// #301 & #302: 功能测试模块 D1-D8 专项回归（文档导入上限、乐观锁、废弃联动、覆盖审计、强引用保护与基线校验）
{
  const wsHeaders = { 'x-tp-workspace': 'WS-FUNC-301' }
  const wsApi = (p, init = {}) =>
    api(p, { ...init, headers: { ...wsHeaders, ...(init.headers ?? {}) } })

  // D1: docs/import 允许 >1000KB JSON 请求体（上限约 6 MB / 8MB base64）
  const d1Mid = await wsApi('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({ fileName: 'mid.txt', base64: Buffer.from('X'.repeat(1_200_000)).toString('base64') }),
  })
  expect(d1Mid.status === 422 && /过长/.test(String(d1Mid.body?.error)), `[#301 D1] 1.2MB 不应被 1000KB 上限误杀：${d1Mid.status} ${JSON.stringify(d1Mid.body)}`)
  const d1Over = await wsApi('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({ fileName: 'over.txt', base64: 'A'.repeat(8 * 1024 * 1024 + 100) }),
  })
  expect(d1Over.status === 413 && /6 MB/.test(String(d1Over.body?.error)), `[#301 D1] 超 6MB 应返回 413：${d1Over.status} ${JSON.stringify(d1Over.body)}`)

  // D2: 新建文档 version:0 兼容 assertVersionMatch 且 expectedUpdatedAt 拦截并发覆盖
  const d2Doc = await wsApi('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: 'D2 文档', content: '初始正文' }) })
  expect(d2Doc.status === 201 && d2Doc.body.item.version === 0, `[#301 D2] 新建文档失败：${JSON.stringify(d2Doc.body)}`)
  const d2T0 = d2Doc.body.item.updatedAt
  await new Promise((r) => setTimeout(r, 15))
  const d2Edit1 = await wsApi(`/tp/api/docs/${d2Doc.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: 'D2 修订1', expectedVersion: 0, expectedUpdatedAt: d2T0 }),
  })
  const d2Stale = await wsApi(`/tp/api/docs/${d2Doc.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: 'D2 并发覆盖', expectedVersion: 0, expectedUpdatedAt: d2T0 }),
  })
  expect(d2Edit1.status === 200 && d2Stale.status === 409, `[#301 D2] 文档乐观锁异常：edit1=${d2Edit1.status} stale=${d2Stale.status}`)

  // D3: 用例规范 PATCH 支持 expectedUpdatedAt 乐观锁
  const d3Spec = await wsApi('/tp/api/case-specs', { method: 'POST', body: JSON.stringify({ title: 'D3 规范' }) })
  const d3T0 = d3Spec.body.item.updatedAt
  await new Promise((r) => setTimeout(r, 15))
  const d3Edit1 = await wsApi(`/tp/api/case-specs/${d3Spec.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: 'D3 修订1', expectedUpdatedAt: d3T0 }),
  })
  const d3Stale = await wsApi(`/tp/api/case-specs/${d3Spec.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: 'D3 并发覆盖', expectedUpdatedAt: d3T0 }),
  })
  expect(d3Edit1.status === 200 && d3Stale.status === 409, `[#301 D3] 用例规范乐观锁异常：edit1=${d3Edit1.status} stale=${d3Stale.status}`)

  // D4 / D5 / D6 / D7: 用例 expectedVersion、status:'deprecated' 联动、覆盖审计剔除、linkedScenarios 撤销强引用保护
  const dMod = await wsApi('/tp/api/function-modules', { method: 'POST', body: JSON.stringify({ name: 'D4-7 回归模块' }) })
  const dTp = await wsApi('/tp/api/testpoints', { method: 'POST', body: JSON.stringify({ title: 'D6 测试点', moduleId: dMod.body.item.id, docId: d2Doc.body.item.id }) })
  const dCase = await wsApi('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: 'D4-7 用例', moduleId: dMod.body.item.id, testPointId: dTp.body.item.id, steps: ['步骤1'] }) })
  const dCaseId = dCase.body.item.id
  const dCaseV0 = dCase.body.item.version ?? 1
  const d4Edit1 = await wsApi(`/tp/api/cases/${dCaseId}`, { method: 'PATCH', body: JSON.stringify({ title: 'D4 修订1', expectedVersion: dCaseV0 }) })
  const d4Stale = await wsApi(`/tp/api/cases/${dCaseId}`, { method: 'PATCH', body: JSON.stringify({ title: 'D4 覆盖', expectedVersion: dCaseV0 }) })
  expect(d4Edit1.status === 200 && d4Stale.status === 409, `[#301 D4] 用例 expectedVersion 乐观锁异常：edit1=${d4Edit1.status} stale=${d4Stale.status}`)

  const dIface = await wsApi('/tp/api/interfaces', { method: 'POST', body: JSON.stringify({ name: 'D5 接口', method: 'GET', path: '/health' }) })
  const dScn = await wsApi('/tp/api/scenarios', { method: 'POST', body: JSON.stringify({ name: 'D5 场景', steps: [{ kind: 'request', interfaceId: dIface.body.item.id, name: 's1' }] }) })
  const dScnId = dScn.body.item.id
  await wsApi(`/tp/api/scenarios/${dScnId}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
  await wsApi(`/tp/api/cases/${dCaseId}/link-scripts`, { method: 'POST', body: JSON.stringify({ scenarioIds: [dScnId] }) })

  const d5Dep = await wsApi(`/tp/api/cases/${dCaseId}`, { method: 'PATCH', body: JSON.stringify({ status: 'deprecated' }) })
  const d5ScnDep = (await wsApi('/tp/api/scenarios')).body.items.find((s) => s.id === dScnId)
  expect(d5Dep.body.item.reviewStage === 'deprecated' && d5ScnDep?.syncStatus === 'upstream_deprecated', `[#301 D5] 废弃联动异常：stage=${d5Dep.body.item.reviewStage} sync=${d5ScnDep?.syncStatus}`)

  const d6Cov = await wsApi('/tp/api/coverage/requirements')
  expect(d6Cov.body.summary.cases === 0 && d6Cov.body.summary.coveredTestPoints === 0, `[#301 D6] 覆盖审计未剔除废弃用例：${JSON.stringify(d6Cov.body.summary)}`)

  const d5Rest = await wsApi(`/tp/api/cases/${dCaseId}`, { method: 'PATCH', body: JSON.stringify({ status: 'draft' }) })
  const d5ScnRest = (await wsApi('/tp/api/scenarios')).body.items.find((s) => s.id === dScnId)
  expect(d5Rest.body.item.reviewStage === 'draft' && d5ScnRest?.syncStatus === 'upstream_warning', `[#301 D5] 恢复联动异常：stage=${d5Rest.body.item.reviewStage} sync=${d5ScnRest?.syncStatus}`)

  const d7Linked = await wsApi('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: 'D7 关联未编辑草稿', moduleId: dMod.body.item.id, steps: ['s'] }) })
  await wsApi(`/tp/api/cases/${d7Linked.body.item.id}/link-scripts`, { method: 'POST', body: JSON.stringify({ scenarioIds: [dScnId] }) })
  const d7Free = await wsApi('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: 'D7 无引用草稿', moduleId: dMod.body.item.id, steps: ['s'] }) })
  const d7Batch = await wsApi('/tp/api/ai-batches', {
    method: 'POST',
    body: JSON.stringify({ skill: 'functional-cases', objectType: 'case', targetIds: [d7Linked.body.item.id, d7Free.body.item.id] }),
  })
  const d7Cred = await wsApi('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l2_onetime', action: 'ai_batch_revert', targetId: d7Batch.body.batch.id }),
  })
  const d7Rev = await wsApi(`/tp/api/ai-batches/${d7Batch.body.batch.id}/revert`, {
    method: 'POST',
    body: JSON.stringify({ credentialId: d7Cred.body.credential.id }),
  })
  const d7Skip = (d7Rev.body.skippedItems ?? []).find((s) => s.id === d7Linked.body.item.id)
  expect(d7Rev.status === 200 && d7Rev.body.revertedCount === 1 && Boolean(d7Skip && /接口场景/.test(d7Skip.reason)), `[#301 D7] AI 批次撤销强引用保护异常：${JSON.stringify(d7Rev.body)}`)

  // D8: source/baseline 支持可选 commit/ref 校验与参数注入防护（兼容 CI 浅克隆 fetch-depth=1）
  await wsApi('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: process.cwd() }) })
  const d8Head = await wsApi('/tp/api/source/baseline', { method: 'POST', body: '{}' })
  const d8Short = await wsApi('/tp/api/source/baseline', { method: 'POST', body: JSON.stringify({ commit: String(d8Head.body.baseline).slice(0, 7) }) })
  const d8Bad = await wsApi('/tp/api/source/baseline', { method: 'POST', body: JSON.stringify({ commit: 'deadbeef00000000000000000000000000000000' }) })
  const d8Flag = await wsApi('/tp/api/source/baseline', { method: 'POST', body: JSON.stringify({ commit: '--help' }) })
  expect(d8Head.status === 200 && d8Short.status === 200 && d8Short.body.baseline === d8Head.body.baseline && d8Bad.status === 422 && d8Bad.body.code === 'INVALID_COMMIT' && d8Flag.status === 422 && d8Flag.body.code === 'INVALID_COMMIT', `[#301 D8] 基线提交校验异常：head=${d8Head.status} short=${d8Short.status} bad=${d8Bad.status}/${d8Bad.body?.code} flag=${d8Flag.status}/${d8Flag.body?.code}`)

  // #304: 测试套件与压测场景 PATCH expectedVersion 乐观锁不被 Zod 剥离
  const s304 = await wsApi('/tp/api/suites', { method: 'POST', body: JSON.stringify({ name: '套件乐观锁回归', scenarioIds: [dScnId] }) })
  const s304V0 = s304.body.item.version ?? 1
  const s304Edit1 = await wsApi(`/tp/api/suites/${s304.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: '套件乐观锁v1', expectedVersion: s304V0 }) })
  const s304Stale = await wsApi(`/tp/api/suites/${s304.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: '套件并发覆盖', expectedVersion: s304V0 }) })
  expect(s304Edit1.status === 200 && s304Stale.status === 409, `[#304] 套件乐观锁异常：edit1=${s304Edit1.status} stale=${s304Stale.status}`)

  const p304 = await wsApi('/tp/api/perf/scenarios', { method: 'POST', body: JSON.stringify({ name: '压测乐观锁回归', method: 'GET', url: 'http://127.0.0.1:4173/health', vus: 2, durationSec: 5 }) })
  const p304V0 = p304.body.item.meta?.version ?? 1
  const p304Edit1 = await wsApi(`/tp/api/perf/scenarios/${p304.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ description: '修订1', expectedVersion: p304V0 }) })
  const p304Stale = await wsApi(`/tp/api/perf/scenarios/${p304.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ description: '并发覆盖', expectedVersion: p304V0 }) })
  expect(p304Edit1.status === 200 && p304Stale.status === 409, `[#304] 压测场景乐观锁异常：edit1=${p304Edit1.status} stale=${p304Stale.status}`)

  // #305: Web 公共流程 PATCH 乐观锁（expectedVersion & expectedUpdatedAt）
  const wf305 = await wsApi('/tp/api/weflows', { method: 'POST', body: JSON.stringify({ name: 'Web公共流程乐观锁', description: 'desc', content: 'step 1' }) })
  const wf305T0 = wf305.body.item.meta?.updatedAt
  await new Promise((r) => setTimeout(r, 15))
  const wf305Edit1 = await wsApi(`/tp/api/weflows/${wf305.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'Web公共流程v1', expectedVersion: 1, expectedUpdatedAt: wf305T0 }) })
  const wf305Stale = await wsApi(`/tp/api/weflows/${wf305.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'Web公共流程覆盖', expectedVersion: 1, expectedUpdatedAt: wf305T0 }) })
  expect(wf305Edit1.status === 200 && wf305Stale.status === 409, `[#305] Web公共流程乐观锁异常：edit1=${wf305Edit1.status} stale=${wf305Stale.status}`)

  // #306: 压测数据集、压测计划与采集器 PATCH 乐观锁
  const ds306 = await wsApi('/tp/api/perf/datasets', { method: 'POST', body: JSON.stringify({ name: '压测数据集锁', rows: [{ k: '1' }] }) })
  const ds306Edit1 = await wsApi(`/tp/api/perf/datasets/${ds306.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: '压测数据集v1', expectedVersion: 1 }) })
  const ds306Stale = await wsApi(`/tp/api/perf/datasets/${ds306.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: '压测数据集覆盖', expectedVersion: 1 }) })
  expect(ds306Edit1.status === 200 && ds306Stale.status === 409, `[#306] 压测数据集乐观锁异常：edit1=${ds306Edit1.status} stale=${ds306Stale.status}`)

  const pp306 = await wsApi('/tp/api/perf/plans', { method: 'POST', body: JSON.stringify({ name: '压测计划锁', scenarioId: p304.body.item.id, cron: '0 */6 * * *', enabled: false }) })
  const pp306Edit1 = await wsApi(`/tp/api/perf/plans/${pp306.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: '压测计划v1', expectedVersion: 1 }) })
  const pp306Stale = await wsApi(`/tp/api/perf/plans/${pp306.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: '压测计划覆盖', expectedVersion: 1 }) })
  expect(pp306Edit1.status === 200 && pp306Stale.status === 409, `[#306] 压测计划乐观锁异常：edit1=${pp306Edit1.status} stale=${pp306Stale.status}`)

  const pc306 = await wsApi('/tp/api/perf/collectors', { method: 'POST', body: JSON.stringify({ name: '采集器锁', baseUrl: 'http://127.0.0.1:9090' }) })
  const pc306Edit1 = await wsApi(`/tp/api/perf/collectors/${pc306.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: '采集器v1', expectedVersion: 1 }) })
  const pc306Stale = await wsApi(`/tp/api/perf/collectors/${pc306.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: '采集器覆盖', expectedVersion: 1 }) })
  expect(pc306Edit1.status === 200 && pc306Stale.status === 409, `[#306] 采集器乐观锁异常：edit1=${pc306Edit1.status} stale=${pc306Stale.status}`)

  // #307: 数据库连接与公共 SQL 片段 PATCH 乐观锁
  const db307 = await wsApi('/tp/api/db/connections', { method: 'POST', body: JSON.stringify({ name: 'PG锁测试', kind: 'postgresql', host: '127.0.0.1', port: 5432, database: 'pagila', username: 'postgres' }) })
  const db307Edit1 = await wsApi(`/tp/api/db/connections/${db307.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'PG锁v1', expectedVersion: 1 }) })
  const db307Stale = await wsApi(`/tp/api/db/connections/${db307.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'PG锁覆盖', expectedVersion: 1 }) })
  expect(db307Edit1.status === 200 && db307Stale.status === 409, `[#307] 数据库连接乐观锁异常：edit1=${db307Edit1.status} stale=${db307Stale.status}`)

  const sn307 = await wsApi('/tp/api/sqlsnippets', { method: 'POST', body: JSON.stringify({ name: 'SQL锁测试', sql: 'SELECT 1', connectionId: db307.body.item.id }) })
  const sn307Edit1 = await wsApi(`/tp/api/sqlsnippets/${sn307.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'SQL锁v1', expectedVersion: 1 }) })
  const sn307Stale = await wsApi(`/tp/api/sqlsnippets/${sn307.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'SQL锁覆盖', expectedVersion: 1 }) })
  expect(sn307Edit1.status === 200 && sn307Stale.status === 409, `[#307] SQL片段乐观锁异常：edit1=${sn307Edit1.status} stale=${sn307Stale.status}`)

  console.log('- #301/#304/#305/#306/#307: full cross-module functional/api/web/perf/db optimistic lock & D1-D8 regression ok')
}

// #211: OpenAPI 3 servers 的路径前缀必须并入导入接口路径（operation/path/root 三级覆盖）。
{
  const prefixedOpenapi = JSON.stringify({
    openapi: '3.0.3',
    info: { title: 'server prefix smoke', version: '1.0' },
    servers: [{ url: 'https://petstore3.swagger.io/api/v3/' }],
    paths: {
      '/pet': { get: { summary: 'root server' } },
      '/override': {
        servers: [{ url: '/path-base' }],
        get: { servers: [{ url: '/v2' }], summary: 'operation server' },
        post: { summary: 'path server' },
      },
    },
  })
  const serverImport = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: prefixedOpenapi }),
  })
  const serverPaths = (serverImport.body.items || []).map((item) => `${item.method} ${item.path}`).sort()
  expect(
    serverImport.status === 200 &&
      serverImport.body.imported === 3 &&
      JSON.stringify(serverPaths) === JSON.stringify(['GET /api/v3/pet', 'GET /v2/override', 'POST /path-base/override']),
    `[#211] OpenAPI servers 前缀未并入导入路径：${JSON.stringify({ status: serverImport.status, paths: serverPaths })}`,
  )
}

// #151：出站 allowlist 必须透传到接口直跑、节点流、性能压测与远程数据库四条路径。
{
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((item) => item && item.family === 'IPv4' && !item.internal)?.address
  expect(Boolean(lan), '#151 自动回归需要本机非回环 IPv4 地址')
  const lanCidr = `${lan.split('.').slice(0, 3).join('.')}.0/24`
  let okHits = 0
  let redirectHits = 0
  const allowTargetServer = createServer((req, res) => {
    if (req.url === '/redirect') {
      redirectHits += 1
      res.writeHead(302, { location: `http://${lan}:${allowTargetServer.address().port}/ok` })
      res.end()
      return
    }
    if (req.url?.includes('/api/v1/query_range')) {
      redirectHits += 1
      res.writeHead(302, { location: `http://${lan}:${allowTargetServer.address().port}/ok` })
      res.end()
      return
    }
    if (req.url === '/ok') okHits += 1
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
  })
  await new Promise((resolve) => allowTargetServer.listen(0, '0.0.0.0', resolve))
  const allowTargetPort = allowTargetServer.address().port
  const lanUrl = `http://${lan}:${allowTargetPort}/ok`
  const created = { perf: [], db: [], scenarios: [], interfaces: [], environments: [], allowlist: [], collectors: [] }
  try {
    const allowEnv = await api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ scope: 'api', name: '#151回环入口', baseUrl: `http://127.0.0.1:${allowTargetPort}` }),
    })
    expect(allowEnv.status === 201, `[#151] 回环测试环境创建失败：${JSON.stringify(allowEnv.body)}`)
    created.environments.push(allowEnv.body.item.id)
    const allowIface = await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({ name: '#151跳转接口', method: 'GET', path: '/redirect' }),
    })
    expect(allowIface.status === 201, `[#151] 跳转测试接口创建失败：${JSON.stringify(allowIface.body)}`)
    created.interfaces.push(allowIface.body.item.id)
    const allowScenario = await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '#151白名单透传回归',
        steps: [{ kind: 'request', interfaceId: allowIface.body.item.id, name: '跳转白名单验证' }],
      }),
    })
    const allowScenarioId = allowScenario.body.item.id
    created.scenarios.push(allowScenarioId)
    const allowConfirm = await api(`/tp/api/scenarios/${allowScenarioId}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
    expect(allowConfirm.status === 200 && allowConfirm.body.item?.status === 'confirmed', `[#151] 节点流确认失败：${JSON.stringify(allowConfirm.body)}`)

    const blockedScenario = await api(`/tp/api/scenarios/${allowScenarioId}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: allowEnv.body.item.id }),
    })
    expect(
      blockedScenario.status === 200 && blockedScenario.body.run?.status !== 'passed' && /白名单/.test(JSON.stringify(blockedScenario.body)),
      `[#151] 未放行时节点流 302 应被拦截：${JSON.stringify(blockedScenario.body)}`,
    )
    const blockedDirect = await api('/tp/api/execute', {
      method: 'POST',
      body: JSON.stringify({ method: 'GET', url: lanUrl, timeoutMs: 1000 }),
    })
    expect(
      blockedDirect.status === 200 && blockedDirect.body.result?.ok === false && /白名单/.test(String(blockedDirect.body.result?.error)),
      `[#151] 未放行时接口直跑应被拦截：${JSON.stringify(blockedDirect.body)}`,
    )
    const blockedPerf = await api('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({ name: '#151未放行性能场景', url: lanUrl, vus: 1, durationSec: 1 }),
    })
    expect(blockedPerf.status === 422 && blockedPerf.body.code === 'ALLOWLIST_BLOCKED', `[#151] 未放行时性能场景应被拦截：${JSON.stringify(blockedPerf.body)}`)
    const dbPayload = { name: '#151未放行数据库', kind: 'mysql', host: lan, port: 3306, database: 'audit151', username: 'audit', password: 'audit-not-secret' }
    const blockedDb = await api('/tp/api/db/connections', { method: 'POST', body: JSON.stringify(dbPayload) })
    expect(blockedDb.status === 422 && blockedDb.body.code === 'ALLOWLIST_BLOCKED', `[#151] 未放行时数据库连接应被拦截：${JSON.stringify(blockedDb.body)}`)
    const blockedCollector = await api('/tp/api/perf/collectors', {
      method: 'POST',
      body: JSON.stringify({ name: '#151未放行采集器', baseUrl: lanUrl }),
    })
    expect(blockedCollector.status === 422 && blockedCollector.body.code === 'ALLOWLIST_BLOCKED', `[#151] 未放行时性能采集器应被拦截：${JSON.stringify(blockedCollector.body)}`)

    const added = await api('/tp/api/security/allowlist', {
      method: 'POST',
      body: JSON.stringify({ kind: 'cidr', pattern: lanCidr, note: '#151 smoke regression' }),
    })
    expect(added.status === 201 && added.body.entry?.pattern === lanCidr, `[#151] 测试 allowlist 创建失败：${JSON.stringify(added.body)}`)
    created.allowlist.push(added.body.entry.id)

    const passedDirect = await api('/tp/api/execute', {
      method: 'POST',
      body: JSON.stringify({ method: 'GET', url: lanUrl, timeoutMs: 3000 }),
    })
    expect(passedDirect.status === 200 && passedDirect.body.result?.ok === true && passedDirect.body.run?.status === 'passed', `[#151] 放行后接口直跑应命中：${JSON.stringify(passedDirect.body)}`)
    const passedScenario = await api(`/tp/api/scenarios/${allowScenarioId}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: allowEnv.body.item.id }),
    })
    expect(passedScenario.status === 200 && passedScenario.body.run?.status === 'passed', `[#151] 放行后节点流 302 应命中：${JSON.stringify(passedScenario.body)}`)
    const allowedPerf = await api('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({ name: '#151放行性能场景', url: lanUrl, vus: 1, durationSec: 1 }),
    })
    expect(allowedPerf.status === 201, `[#151] 放行后性能场景应可创建：${JSON.stringify(allowedPerf.body)}`)
    created.perf.push(allowedPerf.body.item.id)
    const perfRan = await api(`/tp/api/perf/scenarios/${allowedPerf.body.item.id}/run`, { method: 'POST', body: JSON.stringify({}) })
    expect(perfRan.status === 200 && perfRan.body.run?.status === 'passed' && okHits > 0, `[#151] 放行后性能请求应命中：${JSON.stringify({ status: perfRan.status, run: perfRan.body.run?.status, hits: okHits })}`)
    const allowedDb = await api('/tp/api/db/connections', { method: 'POST', body: JSON.stringify(dbPayload) })
    expect(allowedDb.status === 201, `[#151] 放行后数据库连接应可保存：${JSON.stringify(allowedDb.body)}`)
    created.db.push(allowedDb.body.item.id)
    const allowedCollector = await api('/tp/api/perf/collectors', {
      method: 'POST',
      body: JSON.stringify({ name: '#151放行采集器', baseUrl: lanUrl }),
    })
    expect(allowedCollector.status === 201, `[#151] 放行后性能采集器应可创建：${JSON.stringify(allowedCollector.body)}`)
    created.collectors.push(allowedCollector.body.item.id)
    const redirectingCollector = await api(`/tp/api/perf/collectors/${allowedCollector.body.item.id}/test`, { method: 'POST' })
    expect(redirectingCollector.status === 424 && /重定向/.test(String(redirectingCollector.body.error)), `[#151] 放行后采集器也不得自动跟随 302：${JSON.stringify(redirectingCollector.body)}`)

    const removed = await api(`/tp/api/security/allowlist/${added.body.entry.id}`, { method: 'DELETE' })
    expect(removed.status === 200, `[#151] 临时 allowlist 清理失败：${JSON.stringify(removed.body)}`)
    created.allowlist = []
    const blockedAgain = await api('/tp/api/execute', {
      method: 'POST',
      body: JSON.stringify({ method: 'GET', url: lanUrl, timeoutMs: 1000 }),
    })
    expect(blockedAgain.status === 200 && blockedAgain.body.result?.ok === false && /白名单/.test(String(blockedAgain.body.result?.error)), `[#151] 移除 allowlist 后应再次拦截：${JSON.stringify(blockedAgain.body)}`)
    const blockedCollectorAgain = await api(`/tp/api/perf/collectors/${allowedCollector.body.item.id}/test`, { method: 'POST' })
    expect(blockedCollectorAgain.status === 422 && blockedCollectorAgain.body.code === 'ALLOWLIST_BLOCKED', `[#151] 移除 allowlist 后采集器应再次被拦截：${JSON.stringify(blockedCollectorAgain.body)}`)
    expect(redirectHits > 0 && okHits > 0, `[#151] 白名单回归服务未观测到请求：redirect=${redirectHits} ok=${okHits}`)
  } finally {
    for (const id of created.collectors) await api(`/tp/api/perf/collectors/${id}`, { method: 'DELETE' })
    for (const id of created.perf) await api(`/tp/api/perf/scenarios/${id}`, { method: 'DELETE' })
    for (const id of created.db) await api(`/tp/api/db/connections/${id}`, { method: 'DELETE' })
    for (const id of created.scenarios) await api(`/tp/api/scenarios/${id}`, { method: 'DELETE' })
    for (const id of created.interfaces) await api(`/tp/api/interfaces/${id}`, { method: 'DELETE' })
    for (const id of created.environments) await api(`/tp/api/environments/${id}`, { method: 'DELETE' })
    for (const id of created.allowlist) await api(`/tp/api/security/allowlist/${id}`, { method: 'DELETE' })
    await new Promise((resolve) => allowTargetServer.close(resolve))
  }
  console.log(`- #151: allowlist 在接口/节点流/性能/数据库四条路径均命中，未放行与移除后拒绝 ok (hits=${okHits})`)
}

// #361 cURL 多条导入与敏感头脱敏验证
{
  const curlPayload = [
    "curl 'https://api.example.com/v1/orders?page=1' -H 'Authorization: Bearer secret-tok' -b 'sid=abc' -d '{\"sku\":\"A1\"}'",
    "curl -X GET 'https://api.example.com/v1/health'",
  ].join('\n')
  const curlImported = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: curlPayload, mode: 'apply' }),
  })
  expect(curlImported.status === 200 && curlImported.body.imported === 2, `cURL 导入失败：${JSON.stringify(curlImported.body)}`)
  const createdCurlApis = curlImported.body.items ?? []
  const orderApi = createdCurlApis.find((a) => a.path === '/v1/orders')
  expect(
    Boolean(orderApi) &&
      orderApi.method === 'POST' &&
      orderApi.headers?.Authorization === 'Bearer {{TP_TOKEN}}' &&
      orderApi.headers?.Cookie === '{{TP_COOKIE}}',
    `cURL 导入结果或脱敏不符合预期：${JSON.stringify(orderApi)}`,
  )
  for (const a of createdCurlApis) {
    await api(`/tp/api/interfaces/${a.id}`, { method: 'DELETE' })
  }
  console.log('- #361: cURL 批量导入、方法推断与敏感请求头脱敏占位符 ok')
}

// #386 四域隔离过滤契约（environments?scope / suites?kind 多值 / runs?kind & excludeKind）
{
  const eApi = await api('/tp/api/environments', { method: 'POST', body: JSON.stringify({ scope: 'api', name: 'ISO_API_386', baseUrl: 'http://127.0.0.1:18081' }) })
  const eWeb = await api('/tp/api/environments', { method: 'POST', body: JSON.stringify({ scope: 'web', name: 'ISO_WEB_386', baseUrl: 'http://127.0.0.1:18082' }) })
  const ePerf = await api('/tp/api/environments', { method: 'POST', body: JSON.stringify({ scope: 'perf', name: 'ISO_PERF_386', baseUrl: 'http://127.0.0.1:18083' }) })
  expect(eApi.status === 201 && eWeb.status === 201 && ePerf.status === 201, '#386 创建三域环境应返回 201')
  try {
    const apiEnvs = await api('/tp/api/environments?scope=api')
    const webEnvs = await api('/tp/api/environments?scope=web')
    const perfEnvs = await api('/tp/api/environments?scope=perf')
    expect((apiEnvs.body.items ?? []).some((e) => e.id === eApi.body.item.id) && !(apiEnvs.body.items ?? []).some((e) => e.id === eWeb.body.item.id || e.id === ePerf.body.item.id), '#386 scope=api 环境隔离失败')
    expect((webEnvs.body.items ?? []).some((e) => e.id === eWeb.body.item.id) && !(webEnvs.body.items ?? []).some((e) => e.id === eApi.body.item.id), '#386 scope=web 环境隔离失败')
    expect((perfEnvs.body.items ?? []).some((e) => e.id === ePerf.body.item.id) && !(perfEnvs.body.items ?? []).some((e) => e.id === eApi.body.item.id), '#386 scope=perf 环境隔离失败')

    const sScn = await api('/tp/api/suites?kind=scenario')
    const sWeb = await api('/tp/api/suites?kind=web')
    const sMulti = await api('/tp/api/suites?kind=scenario,web')
    expect((sScn.body.items ?? []).every((s) => s.kind === 'scenario'), '#386 suites?kind=scenario 不应混入非节点流套件')
    expect((sWeb.body.items ?? []).every((s) => s.kind === 'web'), '#386 suites?kind=web 不应混入非 Web 套件')
    expect((sMulti.body.items ?? []).every((s) => s.kind === 'scenario' || s.kind === 'web'), '#386 suites?kind=scenario,web 过滤异常')

    const rNoOther = await api('/tp/api/runs?limit=200&excludeKind=web,app,perf')
    const rPerf = await api('/tp/api/runs?limit=200&kind=perf')
    const rMulti = await api('/tp/api/runs?limit=200&kind=debug,scenario')
    expect((rNoOther.body.items ?? []).every((r) => !['web', 'app', 'perf'].includes(r.kind)), '#386 excludeKind=web,app,perf 过滤失败')
    expect((rPerf.body.items ?? []).every((r) => r.kind === 'perf'), '#386 kind=perf 过滤失败')
    expect((rMulti.body.items ?? []).every((r) => r.kind === 'debug' || r.kind === 'scenario'), '#386 多值 kind 过滤失败')
  } finally {
    await api(`/tp/api/environments/${eApi.body.item.id}`, { method: 'DELETE' })
    await api(`/tp/api/environments/${eWeb.body.item.id}`, { method: 'DELETE' })
    await api(`/tp/api/environments/${ePerf.body.item.id}`, { method: 'DELETE' })
  }
  console.log('- #386: environments?scope / suites?kind 多值 / runs?kind & excludeKind 四域隔离 ok')
}

// #391 DELETE /tp/api/scenarios/:id 补齐与 404 校验
{
  const tmpIf = await api('/tp/api/interfaces', { method: 'POST', body: JSON.stringify({ name: 'TMP_IF_391', method: 'GET', path: '/tmp-391' }) })
  expect(tmpIf.status === 201 && Boolean(tmpIf.body.item?.id), '#391 创建临时接口应返回 201')
  const tmpScn = await api('/tp/api/scenarios', { method: 'POST', body: JSON.stringify({ name: 'TMP_DELETE_SCN_391', steps: [{ nodeId: 'N1', name: 's1', kind: 'request', interfaceId: tmpIf.body.item.id }] }) })
  expect((tmpScn.status === 200 || tmpScn.status === 201) && Boolean(tmpScn.body.item?.id), `#391 创建临时节点流应成功：${JSON.stringify(tmpScn.body)}`)
  const delIfBlocked = await api(`/tp/api/interfaces/${tmpIf.body.item.id}`, { method: 'DELETE' })
  expect(delIfBlocked.status === 409, `#391 被节点流引用的接口删除应返回 409：${delIfBlocked.status}`)
  const delOk = await api(`/tp/api/scenarios/${tmpScn.body.item.id}`, { method: 'DELETE' })
  expect(delOk.status === 200 && delOk.body.ok === true, `#391 删除节点流应返回 200：${JSON.stringify(delOk.body)}`)
  const delMissing = await api(`/tp/api/scenarios/${tmpScn.body.item.id}`, { method: 'DELETE' })
  expect(delMissing.status === 404, `#391 重复删除不存在节点流应返回 404：${delMissing.status}`)
  const delIfOk = await api(`/tp/api/interfaces/${tmpIf.body.item.id}`, { method: 'DELETE' })
  expect(delIfOk.status === 200, `#391 节点流删除后解绑接口应可删除：${delIfOk.status}`)
  console.log('- #391: DELETE /tp/api/scenarios/:id 删除、解绑接口与 404 校验 ok')
}

// #409: 回归 #397/#400/#401/#403/#404/#405（formatZodIssue、DEV-* 设备解析、按需分页/q、audit-logs 分页、batch-runs DELETE）
{
  const badCase = await api('/tp/api/cases', { method: 'POST', body: JSON.stringify({}) })
  expect(badCase.status === 422 && String(badCase.body.error ?? '').startsWith('title:'), `#405 cases 422 应带字段路径：${JSON.stringify(badCase.body)}`)
  const badWeb = await api('/tp/api/webscripts', { method: 'POST', body: JSON.stringify({ name: 'TMP_BAD_WEB' }) })
  expect(badWeb.status === 422 && String(badWeb.body.error ?? '').startsWith('source:'), `#404 webscripts 422 应带字段路径：${JSON.stringify(badWeb.body)}`)

  const audPaged = await api('/tp/api/audit-logs?limit=2&offset=0')
  expect(
    audPaged.status === 200 &&
      Array.isArray(audPaged.body.items) &&
      audPaged.body.items.length <= 2 &&
      audPaged.body.limit === 2 &&
      typeof audPaged.body.total === 'number',
    `#397 audit-logs 分页契约异常：${JSON.stringify(audPaged.body)}`,
  )

  const modPaged = await api('/tp/api/function-modules?limit=1')
  expect(modPaged.status === 200 && modPaged.body.items.length <= 1 && modPaged.body.limit === 1 && typeof modPaged.body.total === 'number', '#401 function-modules 按需分页失败')
  const rulePaged = await api('/tp/api/business-rules?limit=1')
  expect(rulePaged.status === 200 && rulePaged.body.items.length <= 1 && rulePaged.body.limit === 1, '#401 business-rules 按需分页失败')
  const envSearch = await api('/tp/api/environments?q=__nonexistent_env_409__')
  expect(envSearch.status === 200 && envSearch.body.items.length === 0, '#401 environments q 过滤失败')

  const tmpBatch = await api('/tp/api/batch-runs', { method: 'POST', body: JSON.stringify({ kind: 'suite', scope: 'app' }) })
  expect(tmpBatch.status === 201 && Boolean(tmpBatch.body.item?.id), '#400 创建临时批次失败')
  const delBatch = await api(`/tp/api/batch-runs/${tmpBatch.body.item.id}`, { method: 'DELETE' })
  expect(delBatch.status === 200 && delBatch.body.ok === true, '#400 DELETE batch-runs 失败')
  const delBatch404 = await api(`/tp/api/batch-runs/${tmpBatch.body.item.id}`, { method: 'DELETE' })
  expect(delBatch404.status === 404, '#400 重复删除 batch-runs 应返回 404')

  const tmpProf = await api('/tp/api/app/profiles', {
    method: 'POST',
    body: JSON.stringify({ name: 'TMP_PROF_409', envTag: 'test', packageName: 'com.tmp.test409' }),
  })
  expect(tmpProf.status === 201 && Boolean(tmpProf.body.item?.id), '#403 创建临时应用档案失败')
  const tmpApp = await api('/tp/api/appscripts', {
    method: 'POST',
    body: JSON.stringify({ name: 'TMP_APP_409', platform: 'android', source: 'export default async function () {}', status: 'confirmed' }),
  })
  expect(tmpApp.status === 201 && Boolean(tmpApp.body.item?.id), '#403 创建临时 APP 脚本失败')
  const noSerialDev = await api('/tp/api/devices', { method: 'POST', body: JSON.stringify({ name: 'TMP_DEV_NOSERIAL_409', platform: 'android', serial: '' }) })
  expect(noSerialDev.status === 201 && Boolean(noSerialDev.body.item?.id), '#403 创建无 serial 设备失败')
  try {
    const devMissing = await api(`/tp/api/appscripts/${tmpApp.body.item.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ appProfileId: tmpProf.body.item.id, deviceId: 'DEV-99999', appiumUrl: 'http://127.0.0.1:4723' }),
    })
    // 若当前环境未启动 Appium 会先报 422 不可达；在线时必报 404 设备不存在
    expect(devMissing.status === 404 || (devMissing.status === 422 && String(devMissing.body.error ?? '').includes('Appium')), `#403 DEV-99999 错误异常：${JSON.stringify(devMissing.body)}`)
    const devNoSerial = await api(`/tp/api/appscripts/${tmpApp.body.item.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ appProfileId: tmpProf.body.item.id, deviceId: noSerialDev.body.item.id, appiumUrl: 'http://127.0.0.1:4723' }),
    })
    expect(devNoSerial.status === 422, `#403 无 serial 设备应返回 422：${JSON.stringify(devNoSerial.body)}`)
  } finally {
    await api(`/tp/api/devices/${noSerialDev.body.item.id}`, { method: 'DELETE' })
    await api(`/tp/api/appscripts/${tmpApp.body.item.id}`, { method: 'DELETE' })
    await api(`/tp/api/app/profiles/${tmpProf.body.item.id}`, { method: 'DELETE' })
  }
  console.log('- #409: formatZodIssue / audit-logs 分页 / optionalPaginateItems / batch-runs DELETE / DEV-* 校验回归 ok')
}

// #432：内置动态变量（{{$uuid}} / {{$timestamp}} / {{$randomEmail}} / 用户显式覆盖 / 未知 $ 变量返回 422）
const dynExec = await api('/tp/api/execute', {
  method: 'POST',
  body: JSON.stringify({
    interfaceId: 'API-001',
    environmentId: 'ENV-001',
    headers: {
      'x-trace-id': '{{$uuid}}',
      'x-ts': '{{$timestamp}}',
      'x-ts-ms': '{{$timestampMs}}',
      'x-iso': '{{$isoTimestamp}}',
      'x-rand-int': '{{$randomInt}}',
      'x-rand-str': '{{$randomString}}',
      'x-email': '{{$randomEmail}}',
      'x-phone': '{{$randomPhone}}',
    },
    variables: { $timestamp: '1700000000' },
  }),
})
expect(dynExec.status === 200 && dynExec.body.run.status === 'passed', '#432 动态变量执行应通过')
const dynHeaders = dynExec.body.run.request.headers
expect(/^[0-9a-f-]{36}$/i.test(dynHeaders['x-trace-id']), '#432 $uuid 应替换为 UUID v4')
expect(dynHeaders['x-ts'] === '1700000000', '#432 用户显式变量应覆盖同名内置动态变量')
expect(/^\d{13,}$/.test(dynHeaders['x-ts-ms']), '#432 $timestampMs 应替换为毫秒时间戳')
expect(/^\d{4}-\d{2}-\d{2}T/.test(dynHeaders['x-iso']), '#432 $isoTimestamp 应替换为 ISO 时间')
expect(/^\d+$/.test(dynHeaders['x-rand-int']), '#432 $randomInt 应替换为数字')
expect(/^[a-z0-9]{8}$/.test(dynHeaders['x-rand-str']), '#432 $randomString 应替换为 8 位字母数字')
expect(/^tp_[a-z0-9]{8}@example\.com$/.test(dynHeaders['x-email']), '#432 $randomEmail 应替换为测试邮箱')
expect(/^138\d{8}$/.test(dynHeaders['x-phone']), '#432 $randomPhone 应替换为 11 位测试手机号')

const dynUnknown = await api('/tp/api/execute', {
  method: 'POST',
  body: JSON.stringify({
    interfaceId: 'API-001',
    environmentId: 'ENV-001',
    headers: { 'x-bad': '{{$not_a_builtin}}' },
  }),
})
expect(dynUnknown.status === 422 && /\$not_a_builtin/.test(dynUnknown.body.error ?? ''), '#432 未知 $ 变量应返回 422 缺变量错误')

// #433：tp CLI CI 友好度（tp run suite + --fail-on-error 退出码 + --junit XML 报告）
const suiteJunitPath = join(artifactsDir, 'junit', 'suite.xml')
const cliSuiteRes = await cliRun(['run', 'suite', suite.body.item.id, '--env', env.body.item.id, '--fail-on-error', '--junit', suiteJunitPath])
expect(cliSuiteRes.code === 0, `#433 tp run suite 通过时退出码应为 0，实际 ${cliSuiteRes.code} stderr=${cliSuiteRes.stderr}`)
const cliSuiteJson = JSON.parse(cliSuiteRes.stdout)
expect(cliSuiteJson.batchRun?.status === 'passed' && Array.isArray(cliSuiteJson.results) && cliSuiteJson.results.length >= 1, '#433 tp run suite 返回批次结构异常')
expect(existsSync(suiteJunitPath), '#433 --junit 应写出套件 XML 报告')
const suiteJunitXml = readFileSync(suiteJunitPath, 'utf8')
expect(suiteJunitXml.includes('<testsuites') && suiteJunitXml.includes('failures="0"') && suiteJunitXml.includes('<testcase'), '#433 套件 JUnit XML 格式不完整')

const failWebScript = await api('/tp/api/webscripts', {
  method: 'POST',
  body: JSON.stringify({
    name: 'CLI 失败退出码验证脚本',
    description: '用于验证 --fail-on-error 退出码与 JUnit 失败报告',
    source: '// FAIL_STEP\nexport default async function ({ page, baseUrl }) { await page.goto(baseUrl) }\n',
  }),
})
expect(failWebScript.status === 201, `#433 创建失败 Web 脚本失败: status=${failWebScript.status} body=${JSON.stringify(failWebScript.body)}`)
await api(`/tp/api/webscripts/${encodeURIComponent(failWebScript.body.item.id)}/status`, {
  method: 'POST',
  body: JSON.stringify({ status: 'confirmed' }),
})
const failJunitPath = join(artifactsDir, 'junit', 'fail-web.xml')
const cliFailRes = await cliRun(['run', 'web', failWebScript.body.item.id, '--env', env.body.item.id, '--fail-on-error', '--junit', failJunitPath])
expect(cliFailRes.code === 2, `#433 --fail-on-error 失败时退出码应为 2，实际 ${cliFailRes.code}`)
const cliFailJson = JSON.parse(cliFailRes.stdout)
expect(cliFailJson.run?.status === 'failed', '#433 失败运行 JSON 状态应为 failed')
expect(existsSync(failJunitPath), '#433 失败运行仍应写出 --junit XML 报告')
const failJunitXml = readFileSync(failJunitPath, 'utf8')
expect(failJunitXml.includes('failures="1"') && failJunitXml.includes('<failure'), '#433 失败 JUnit XML 应包含 failure 节点')

// #434：OpenAPI 重新导入删除接口时，affectedCases / affectedScenarios 应纳入已移除接口
const oaV1 = JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'DiffImpactSpec', version: '1.0.0' },
  paths: {
    '/v1/keep': { get: { summary: '保留接口', responses: { '200': { description: 'ok' } } } },
    '/v1/drop': { get: { summary: '待移除接口', responses: { '200': { description: 'ok' } } } },
  },
})
const oaApply1 = await api('/tp/api/interfaces/import', {
  method: 'POST',
  body: JSON.stringify({ content: oaV1, fileName: 'diff-impact.json', mode: 'apply' }),
})
expect(oaApply1.status === 200 && oaApply1.body.imported === 2, '#434 初次导入 DiffImpactSpec 应新增 2 个接口')
const dropApi = oaApply1.body.items.find((x) => x.path === '/v1/drop')
expect(Boolean(dropApi), '#434 应找到 /v1/drop 接口')
const dropScenario = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '引用待移除接口的节点流',
    steps: [{ kind: 'request', name: '调用待移除接口', interfaceId: dropApi.id }],
  }),
})
expect(dropScenario.status === 200 && dropScenario.body.item?.id, `#434 创建引用节点流失败: status=${dropScenario.status} body=${JSON.stringify(dropScenario.body)}`)
const oaV2 = JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'DiffImpactSpec', version: '2.0.0' },
  paths: {
    '/v1/keep': { get: { summary: '保留接口', responses: { '200': { description: 'ok' } } } },
  },
})
const oaPreview2 = await api('/tp/api/interfaces/import', {
  method: 'POST',
  body: JSON.stringify({ content: oaV2, fileName: 'diff-impact.json', mode: 'preview' }),
})
expect(
  oaPreview2.status === 200 &&
    oaPreview2.body.unchanged === false &&
    Array.isArray(oaPreview2.body.removed) &&
    oaPreview2.body.removed.some((r) => r.interfaceId === dropApi.id) &&
    Array.isArray(oaPreview2.body.affectedScenarios) &&
    oaPreview2.body.affectedScenarios.some((s) => s.id === dropScenario.body.item.id),
  `#434 OpenAPI 移除接口时预览应识别 removed 与 affectedScenarios：${JSON.stringify(oaPreview2.body)}`,
)

// #435：Web Playwright codegen 录制器路由校验（非法地址/非回环拒绝 + 录制脚本转换回填）
const codegenBadUrl = await api('/tp/api/webscripts/codegen', {
  method: 'POST',
  body: JSON.stringify({ url: 'not-a-url' }),
})
expect(codegenBadUrl.status === 422, `#435 非法录制地址应返回 422，实际 ${codegenBadUrl.status}`)
const codegenNonLoopback = await api('/tp/api/webscripts/codegen', {
  method: 'POST',
  body: JSON.stringify({ url: 'http://example.com/login' }),
})
expect(codegenNonLoopback.status === 422, `#435 非回环未放行录制地址应返回 422，实际 ${codegenNonLoopback.status}`)
const codegenOk = await api('/tp/api/webscripts/codegen', {
  method: 'POST',
  body: JSON.stringify({ url: `${env.body.item.baseUrl}/login`, environmentId: env.body.item.id }),
})
expect(
  codegenOk.status === 200 &&
    codegenOk.body.ok === true &&
    codegenOk.body.empty === false &&
    typeof codegenOk.body.source === 'string' &&
    codegenOk.body.source.includes('export default async function ({ page, baseUrl, step, assert })') &&
    codegenOk.body.source.includes('page.goto(baseUrl + "/login")') &&
    codegenOk.body.source.includes("page.getByRole('button', { name: '登录' }).click()") &&
    !codegenOk.body.source.includes('chromium.launch'),
  `#435 codegen 录制脚本转换异常：${JSON.stringify(codegenOk.body)}`,
)

// #437：回归清单与批次「版本 / 里程碑」标记、过滤与聚合放行汇总
const msConfirm = await api('/tp/api/source/regression-confirm', {
  method: 'POST',
  body: JSON.stringify({ scriptIds: [ws.body.item.id], milestone: 'v1.18.0' }),
})
expect(
  msConfirm.status === 201 && msConfirm.body.batch?.milestone === 'v1.18.0',
  `#437 带里程碑回归确认失败：${JSON.stringify(msConfirm.body)}`,
)
const msAllBatches = await api('/tp/api/batch-runs')
expect(
  msAllBatches.status === 200 &&
    Array.isArray(msAllBatches.body.milestones) &&
    msAllBatches.body.milestones.some(
      (m) => m.milestone === 'v1.18.0' && m.batchCount >= 1 && m.passed >= 1 && m.readiness === 'ready',
    ),
  `#437 GET /tp/api/batch-runs 应返回 milestones 聚合汇总：${JSON.stringify(msAllBatches.body.milestones)}`,
)
const msFiltered = await api('/tp/api/batch-runs?milestone=v1.18.0')
expect(
  msFiltered.status === 200 &&
    msFiltered.body.items.length >= 1 &&
    msFiltered.body.items.every((b) => b.milestone === 'v1.18.0'),
  '#437 GET /tp/api/batch-runs?milestone=v1.18.0 过滤结果异常',
)

// #438：基于接口契约的本地轻量 Mock 服务（/tp/api/mock-preview 与 /tp/api/mock/*）
const mockApiCreated = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({
    name: 'Mock 订单详情',
    method: 'GET',
    path: '/mock-orders/{orderId}',
    responseFields: ['code', 'data.orderId', 'data.email', 'data.amount'],
  }),
})
expect(mockApiCreated.status === 200 || mockApiCreated.status === 201, `#438 创建 Mock 接口失败：${JSON.stringify(mockApiCreated.body)}`)
const mockApiId = mockApiCreated.body.item.id
const mockPreview = await api(`/tp/api/mock-preview?interfaceId=${encodeURIComponent(mockApiId)}`)
expect(
  mockPreview.status === 200 &&
    mockPreview.body.mockPath === '/tp/api/mock/mock-orders/{orderId}' &&
    mockPreview.body.payload?.code === 0 &&
    mockPreview.body.payload?.data?.amount === 99.5,
  `#438 /tp/api/mock-preview 返回异常：${JSON.stringify(mockPreview.body)}`,
)
const mockLiveRes = await fetch(`${base}/tp/api/mock/mock-orders/ORD-9527`)
const mockLiveBody = await mockLiveRes.json()
expect(
  mockLiveRes.status === 200 &&
    mockLiveRes.headers.get('x-tp-mock') === 'true' &&
    mockLiveRes.headers.get('x-tp-mock-interface') === mockApiId &&
    mockLiveBody.code === 0 &&
    mockLiveBody.data?.orderId === 'ORD-9527' &&
    /^tp_[a-z0-9]{8}@example\.com$/.test(mockLiveBody.data?.email ?? '') &&
    mockLiveBody.data?.amount === 99.5,
  `#438 实时 Mock 请求返回异常：status=${mockLiveRes.status} body=${JSON.stringify(mockLiveBody)}`,
)
const mockMissRes = await fetch(`${base}/tp/api/mock/not-exist-route`)
expect(mockMissRes.status === 404, `#438 未匹配 Mock 路径应返回 404，实际 ${mockMissRes.status}`)

// #439：本机轻量 Mock 自定义状态码与固定响应体覆写 + 清空恢复自动生成
const mockRulePatch = await api(`/tp/api/interfaces/${encodeURIComponent(mockApiId)}`, {
  method: 'PATCH',
  body: JSON.stringify({ mockStatus: 400, mockBody: JSON.stringify({ code: 40001, message: '订单号无效' }) }),
})
expect(mockRulePatch.status === 200 && mockRulePatch.body.item.mockStatus === 400, '#439 保存 Mock 自定义规则失败')
const mockCustomRes = await fetch(`${base}/tp/api/mock/mock-orders/ORD-BAD`)
const mockCustomBody = await mockCustomRes.json()
expect(
  mockCustomRes.status === 400 &&
    mockCustomRes.headers.get('x-tp-mock-custom') === 'true' &&
    mockCustomBody.code === 40001 &&
    mockCustomBody.message === '订单号无效',
  `#439 自定义 Mock 规则未生效：status=${mockCustomRes.status} body=${JSON.stringify(mockCustomBody)}`,
)
const mockRuleClear = await api(`/tp/api/interfaces/${encodeURIComponent(mockApiId)}`, {
  method: 'PATCH',
  body: JSON.stringify({ mockStatus: null, mockBody: null }),
})
expect(mockRuleClear.status === 200, '#439 清空 Mock 自定义规则失败')
const mockResetRes = await fetch(`${base}/tp/api/mock/mock-orders/ORD-9527`)
expect(
  mockResetRes.status === 200 && mockResetRes.headers.get('x-tp-mock-custom') === 'false',
  `#439 清空规则后应恢复自动生成 200：status=${mockResetRes.status}`,
)

// #442：Web 视觉回归基线设置与零依赖 PNG 像素级 Diff 对比
const setBaseRes = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/baseline`, {
  method: 'POST',
  body: JSON.stringify({ runId: webRunId, artifactPath: 'screenshots/final.png' }),
})
expect(setBaseRes.status === 200 && setBaseRes.body.name === 'final.png', `#442 设置视觉基线失败：${JSON.stringify(setBaseRes.body)}`)
const listBaseRes = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/baseline`)
expect(listBaseRes.status === 200 && listBaseRes.body.items.includes('final.png'), '#442 查询视觉基线列表失败')
const diffSameRes = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/visual-diff`, {
  method: 'POST',
  body: JSON.stringify({ runId: webRunId, artifactPath: 'screenshots/final.png' }),
})
expect(
  diffSameRes.status === 200 &&
    diffSameRes.body.matched === true &&
    diffSameRes.body.diffPercent === 0 &&
    diffSameRes.body.diffPixels === 0 &&
    existsSync(join(artifactsDir, 'runs', webRunId, diffSameRes.body.diffArtifactPath)),
  `#442 同图视觉对比应匹配且生成 diff PNG：${JSON.stringify(diffSameRes.body)}`,
)
// 写入一张不同颜色的 1x1 PNG 触发视觉差异检出
const redPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64',
)
writeFileSync(join(artifactsDir, 'runs', webRunId, 'screenshots', 'final.png'), redPng)
const diffChangedRes = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/visual-diff`, {
  method: 'POST',
  body: JSON.stringify({ runId: webRunId, artifactPath: 'screenshots/final.png' }),
})
expect(
  diffChangedRes.status === 200 &&
    diffChangedRes.body.matched === false &&
    diffChangedRes.body.diffPixels > 0 &&
    diffChangedRes.body.diffPercent > 0,
  `#442 异图视觉对比应检出差异：${JSON.stringify(diffChangedRes.body)}`,
)

// #444：Web 受控版智能探索巡检（安全拦截 422 + 合法回环执行落盘 Run）
const exploreBad = await api('/tp/api/webscripts/explore', {
  method: 'POST',
  body: JSON.stringify({ url: 'http://example.com/' }),
})
expect(exploreBad.status === 422, `#444 非回环巡检地址应被 422 拦截，实际 ${exploreBad.status}`)
const exploreOk = await api('/tp/api/webscripts/explore', {
  method: 'POST',
  body: JSON.stringify({ url: env.body.item.baseUrl, maxSteps: 5 }),
})
expect(
  exploreOk.status === 200 &&
    exploreOk.body.ok === true &&
    exploreOk.body.maxSteps === 5 &&
    exploreOk.body.run?.id?.startsWith('RUN-'),
  `#444 受控巡检执行失败：${JSON.stringify(exploreOk.body)}`,
)

// #445：功能用例级共享步骤库 CRUD、用例引用与被引用删除 409 防护
const ssCreated = await api('/tp/api/shared-steps', {
  method: 'POST',
  body: JSON.stringify({
    name: '管理员登录前置',
    description: '复用后台登录步骤',
    steps: ['打开登录页', '输入管理员凭据并提交'],
  }),
})
expect(ssCreated.status === 201 && ssCreated.body.item?.id === 'SSTEP-001', `#445 创建共享步骤失败：${JSON.stringify(ssCreated.body)}`)
const ssCase = await api('/tp/api/cases', {
  method: 'POST',
  body: JSON.stringify({
    title: '引用共享步骤的订单查询用例',
    sharedStepIds: ['SSTEP-001'],
    steps: ['进入订单列表校验数据'],
  }),
})
expect(
  (ssCase.status === 200 || ssCase.status === 201) &&
    Array.isArray(ssCase.body.item?.sharedStepIds) &&
    ssCase.body.item.sharedStepIds.includes('SSTEP-001'),
  `#445 创建引用共享步骤用例失败：${JSON.stringify(ssCase.body)}`,
)
const ssDelBlocked = await api('/tp/api/shared-steps/SSTEP-001', { method: 'DELETE' })
expect(ssDelBlocked.status === 409, `#445 被引用共享步骤删除应返回 409，实际 ${ssDelBlocked.status}`)
const ssUpdated = await api('/tp/api/shared-steps/SSTEP-001', {
  method: 'PATCH',
  body: JSON.stringify({ steps: ['打开登录页', '输入管理员凭据并提交', '验证进入控制台'] }),
})
expect(ssUpdated.status === 200 && ssUpdated.body.item?.steps?.length === 3, '#445 更新共享步骤失败')

// #446：本机轻量 Mock 弱网延迟模拟（mockDelayMs）
const mockDelayPatch = await api(`/tp/api/interfaces/${encodeURIComponent(mockApiId)}`, {
  method: 'PATCH',
  body: JSON.stringify({ mockDelayMs: 120 }),
})
expect(mockDelayPatch.status === 200 && mockDelayPatch.body.item.mockDelayMs === 120, '#446 设置 mockDelayMs 失败')
const tDelayStart = Date.now()
const mockDelayedRes = await fetch(`${base}/tp/api/mock/mock-orders/ORD-SLOW`)
const delayElapsed = Date.now() - tDelayStart
expect(
  mockDelayedRes.status === 200 &&
    mockDelayedRes.headers.get('x-tp-mock-delay-ms') === '120' &&
    delayElapsed >= 100,
  `#446 Mock 弱网延迟未生效：status=${mockDelayedRes.status} delayHeader=${mockDelayedRes.headers.get('x-tp-mock-delay-ms')} elapsed=${delayElapsed}ms`,
)
await api(`/tp/api/interfaces/${encodeURIComponent(mockApiId)}`, {
  method: 'PATCH',
  body: JSON.stringify({ mockDelayMs: null }),
})

// #447：Android adb 端口转发参数安全校验（非法端口与非法 serial 返回 422）
const portBadSerial = await api('/tp/api/android/ports', {
  method: 'POST',
  body: JSON.stringify({ serial: 'bad;rm -rf /', direction: 'reverse', localPort: 7801, remotePort: 7801 }),
})
expect(portBadSerial.status === 422, `#447 非法 serial 应返回 422，实际 ${portBadSerial.status}`)
const portBadNum = await api('/tp/api/android/ports', {
  method: 'POST',
  body: JSON.stringify({ serial: 'emulator-5554', direction: 'reverse', localPort: 70000, remotePort: 7801 }),
})
expect(portBadNum.status === 422, `#447 越界端口应返回 422，实际 ${portBadNum.status}`)
const portListRes = await api('/tp/api/android/ports')
expect(portListRes.status === 200 && Array.isArray(portListRes.body.reverse) && Array.isArray(portListRes.body.forward), '#447 GET /tp/api/android/ports 返回结构异常')

// #448：Web 按需录制与保留 Trace（on-failure 通过剔除、失败保留；on-first-retry 首次不留、重试保留）
const tracePassDrop = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: env.body.item.id, traceMode: 'on-failure' }),
})
expect(
  tracePassDrop.status === 200 &&
    tracePassDrop.body.run?.status === 'passed' &&
    !(tracePassDrop.body.run?.artifacts ?? []).includes('trace.zip'),
  `#448 on-failure 通过运行不应保留 trace.zip：${JSON.stringify(tracePassDrop.body.run?.artifacts)}`,
)
const traceFailKeep = await api(`/tp/api/webscripts/${encodeURIComponent(failWebScript.body.item.id)}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: env.body.item.id, traceMode: 'on-failure' }),
})
expect(
  traceFailKeep.status === 200 &&
    traceFailKeep.body.run?.status === 'failed' &&
    (traceFailKeep.body.run?.artifacts ?? []).includes('trace.zip'),
  `#448 on-failure 失败运行应保留 trace.zip：${JSON.stringify(traceFailKeep.body.run?.artifacts)}`,
)
const traceRetryFirst = await api(`/tp/api/webscripts/${encodeURIComponent(failWebScript.body.item.id)}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: env.body.item.id, traceMode: 'on-first-retry', attempt: 0 }),
})
expect(
  traceRetryFirst.status === 200 && !(traceRetryFirst.body.run?.artifacts ?? []).includes('trace.zip'),
  '#448 on-first-retry attempt=0 不应保留 trace.zip',
)
const traceRetrySecond = await api(`/tp/api/webscripts/${encodeURIComponent(failWebScript.body.item.id)}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: env.body.item.id, traceMode: 'on-first-retry', attempt: 1 }),
})
expect(
  traceRetrySecond.status === 200 && (traceRetrySecond.body.run?.artifacts ?? []).includes('trace.zip'),
  '#448 on-first-retry attempt=1 应保留 trace.zip',
)

// #449 JSON Schema 自动推断 + 子路径 schema 断言 + 字符串 schema 兜底
const { inferJsonSchema } = await import('../dist/shared/json-schema.js').catch(() => import('../src/shared/json-schema.ts').catch(() => ({ inferJsonSchema: null })))
const schemaMod = inferJsonSchema
  ? { inferJsonSchema }
  : await (async () => {
      const esbuild = await import('esbuild')
      const out = await esbuild.build({
        entryPoints: ['src/shared/json-schema.ts'],
        bundle: true,
        format: 'esm',
        write: false,
      })
      return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)
    })()
const inferred = schemaMod.inferJsonSchema({
  code: 0,
  data: { id: 101, name: 'alice', tags: ['qa', 'dev'] },
  items: [{ id: 1, title: 'a' }, { id: 2, title: 'b', extra: true }],
})
expect(inferred.type === 'object' && Array.isArray(inferred.required) && inferred.required.includes('data'), '#449 inferJsonSchema 应推断顶层对象必填键')
expect(
  inferred.properties?.items?.type === 'array' &&
    inferred.properties.items.items?.required?.includes('id') &&
    !inferred.properties.items.items?.required?.includes('extra'),
  '#449 inferJsonSchema 应对数组对象元素求交集必填字段',
)
// 复用本地目标服务发起带子路径 $.data 的 schema 断言（通过 & 失败）
const schemaApi = await api('/tp/api/interfaces', {
  method: 'POST',
  body: JSON.stringify({
    name: 'Schema Subpath Check',
    method: 'GET',
    path: '/tp/api/health',
    assertions: [
      { type: 'schema', expected: JSON.stringify({ type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } }) },
      { type: 'schema', path: '$.ok', expected: { type: 'boolean' } },
    ],
  }),
})
expect(schemaApi.status === 201, `#449 创建带 schema 断言接口应成功，实际 ${schemaApi.status}`)
const schemaPassRun = await api('/tp/api/execute', {
  method: 'POST',
  body: JSON.stringify({ interfaceId: schemaApi.body.item.id, environmentId: 'ENV-001' }),
})
expect(
  schemaPassRun.status === 200 &&
    schemaPassRun.body.run.status === 'passed' &&
    schemaPassRun.body.result.assertions.length === 2 &&
    schemaPassRun.body.result.assertions.every((a) => a.ok),
  `#449 schema 字符串与子路径断言应全部通过，实际: ${JSON.stringify(schemaPassRun.body.result?.assertions)}`,
)
const schemaFailPatch = await api(`/tp/api/interfaces/${schemaApi.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ assertions: [{ type: 'schema', path: '$.ok', expected: { type: 'number' } }] }),
})
expect(schemaFailPatch.status === 200, '#449 更新 schema 断言应成功')
const schemaFailRun = await api('/tp/api/execute', {
  method: 'POST',
  body: JSON.stringify({ interfaceId: schemaApi.body.item.id, environmentId: 'ENV-001' }),
})
expect(
  schemaFailRun.status === 200 &&
    schemaFailRun.body.run.status === 'failed' &&
    String(schemaFailRun.body.result.assertions[0]?.message ?? '').includes('$.ok'),
  `#449 schema 子路径断言失败应包含路径提示，实际: ${JSON.stringify(schemaFailRun.body.result?.assertions)}`,
)

// #450 功能用例 CSV / Markdown 表格批量导入（dryRun 预览 + 重名跳过 + 真实落库）
const csvSample = [
  '标题,优先级,前置条件,步骤,预期结果,标签',
  '表格导入登录校验,P1,已有测试账号,"1.输入账号密码;2.点击登录","1.校验通过;2.进入工作台",冒烟/鉴权',
  '表格导入密码错误,P2,已有测试账号,"1.输入错误密码","提示密码错误",异常',
].join('\n')
const csvPreview = await api('/tp/api/cases/import-table', {
  method: 'POST',
  body: JSON.stringify({ text: csvSample, dryRun: true }),
})
expect(
  csvPreview.status === 200 && csvPreview.body.format === 'csv' && csvPreview.body.importableCount === 2,
  `#450 CSV dryRun 预览应解析 2 条，实际 ${JSON.stringify(csvPreview.body)}`,
)
const csvCommit = await api('/tp/api/cases/import-table', {
  method: 'POST',
  body: JSON.stringify({ text: csvSample, dryRun: false }),
})
expect(
  csvCommit.status === 201 && csvCommit.body.importedCount === 2 && csvCommit.body.items[0].structuredSteps?.length === 2,
  `#450 CSV 真实导入应落库 2 条并带结构化步骤，实际 ${JSON.stringify(csvCommit.body)}`,
)
const mdSample = [
  '| 标题 | 优先级 | 步骤 | 预期结果 |',
  '| --- | --- | --- | --- |',
  '| 表格导入登录校验 | P1 | 重复项测试 | 应跳过 |',
  '| Markdown新增用例 | P0 | 打开设置页 | 展示配置项 |',
].join('\n')
const mdCommit = await api('/tp/api/cases/import-table', {
  method: 'POST',
  body: JSON.stringify({ text: mdSample, format: 'auto', skipDuplicateTitle: true }),
})
expect(
  mdCommit.status === 201 && mdCommit.body.format === 'markdown' && mdCommit.body.importedCount === 1 && mdCommit.body.duplicateCount === 1,
  `#450 Markdown 导入应跳过 1 条重名并新增 1 条，实际 ${JSON.stringify(mdCommit.body)}`,
)

// #451 跨模块发版质量评估报告（JSON / Markdown / HTML）
const readinessJson = await api('/tp/api/release-readiness')
expect(
  readinessJson.status === 200 &&
    ['READY', 'CONDITIONAL', 'BLOCKED'].includes(readinessJson.body.report?.decision) &&
    Array.isArray(readinessJson.body.report?.reasons),
  `#451 release-readiness JSON 应返回放行结论与依据，实际 ${JSON.stringify(readinessJson.body)}`,
)
const readinessMdRes = await fetch(`${base}/tp/api/release-readiness?format=markdown`, { headers: { 'x-tp-token': token } })
const readinessMdText = await readinessMdRes.text()
expect(
  readinessMdRes.status === 200 && readinessMdText.includes('# 发版质量评估报告') && readinessMdText.includes('质量维度汇总'),
  `#451 release-readiness Markdown 导出应包含标题与质量维度汇总，实际 status=${readinessMdRes.status}`,
)
const readinessHtmlRes = await fetch(`${base}/tp/api/release-readiness?format=html`, { headers: { 'x-tp-token': token } })
const readinessHtmlText = await readinessHtmlRes.text()
expect(
  readinessHtmlRes.status === 200 && readinessHtmlText.includes('<!doctype html>') && readinessHtmlText.includes('发版质量评估报告'),
  `#451 release-readiness HTML 导出应包含完整 HTML 文档，实际 status=${readinessHtmlRes.status}`,
)

// #452 接口编排器步骤分组与单步禁用（跳过执行）
const groupedScn = await api('/tp/api/scenarios', {
  method: 'POST',
  body: JSON.stringify({
    name: '分组与禁用回归场景',
    steps: [
      { kind: 'wait', name: '被禁用长等待', waitMs: 5000, group: '准备阶段', disabled: true },
      { kind: 'wait', name: '有效短等待', waitMs: 10, group: '主流程', disabled: false },
    ],
  }),
})
expect(
  groupedScn.status === 200 &&
    groupedScn.body.item.steps[0].group === '准备阶段' &&
    groupedScn.body.item.steps[0].disabled === true,
  `#452 创建带分组与禁用步骤的场景应成功，实际 ${JSON.stringify(groupedScn.body)}`,
)
await api(`/tp/api/scenarios/${groupedScn.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ status: 'confirmed' }),
})
const groupedRun = await api(`/tp/api/scenarios/${groupedScn.body.item.id}/execute`, {
  method: 'POST',
  body: JSON.stringify({ environmentId: 'ENV-001' }),
})
expect(
  groupedRun.status === 200 &&
    groupedRun.body.run.status === 'passed' &&
    groupedRun.body.run.steps[0]?.skipped === true &&
    groupedRun.body.run.steps[0]?.ms === 0 &&
    groupedRun.body.run.steps[1]?.skipped !== true,
  `#452 禁用步骤应跳过且耗时 0ms，实际 ${JSON.stringify(groupedRun.body)}`,
)

// #453 tp CLI milestone status 与 defect list --open 实测（异步执行，避免阻塞同进程 HTTP server）
const { promisify: promisify453 } = await import('node:util')
const execFileAsync453 = promisify453(execFile)
const cliMilestoneOut = await execFileAsync453(
  process.execPath,
  [join(process.cwd(), 'dist/cli/tp.cjs'), 'milestone', 'status', '--base-url', base, '--token', token],
  { encoding: 'utf8' },
)
const cliMilestoneJson = JSON.parse(cliMilestoneOut.stdout)
expect(
  cliMilestoneJson.ok === true && ['READY', 'CONDITIONAL', 'BLOCKED'].includes(cliMilestoneJson.report?.decision),
  `#453 tp milestone status 应输出发版评估结论，实际 ${cliMilestoneOut.stdout}`,
)
const cliDefectOut = await execFileAsync453(
  process.execPath,
  [join(process.cwd(), 'dist/cli/tp.cjs'), 'defect', 'list', '--open', '--base-url', base, '--token', token],
  { encoding: 'utf8' },
)
const cliDefectJson = JSON.parse(cliDefectOut.stdout)
expect(
  cliDefectJson.ok === true && Array.isArray(cliDefectJson.items) && typeof cliDefectJson.total === 'number',
  `#453 tp defect list --open 应返回未关闭缺陷列表，实际 ${cliDefectOut.stdout}`,
)

// #454 缺陷里程碑关联、重开计数递增与发版门禁联动
const msDefect = await api('/tp/api/defects', {
  method: 'POST',
  body: JSON.stringify({
    title: '发版阻断支付超时',
    severity: 'critical',
    milestone: 'v1.20.0-rc1',
  }),
})
expect(
  msDefect.status === 201 && msDefect.body.item.milestone === 'v1.20.0-rc1',
  `#454 创建带 milestone 缺陷应成功，实际 ${JSON.stringify(msDefect.body)}`,
)
const msReadinessBlocked = await api('/tp/api/release-readiness?milestone=v1.20.0-rc1')
expect(
  msReadinessBlocked.status === 200 &&
    msReadinessBlocked.body.report.decision === 'BLOCKED' &&
    msReadinessBlocked.body.report.defects.blockingCount >= 1,
  `#454 存在未关闭 critical 缺陷时该里程碑应判 BLOCKED，实际 ${JSON.stringify(msReadinessBlocked.body)}`,
)
await api(`/tp/api/defects/${msDefect.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ status: 'in_progress' }),
})
await api(`/tp/api/defects/${msDefect.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ status: 'resolved' }),
})
const reopenedDefect = await api(`/tp/api/defects/${msDefect.body.item.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ status: 'open' }),
})
expect(
  reopenedDefect.status === 200 && reopenedDefect.body.item.reopenCount === 1,
  `#454 resolved → open 应自动递增 reopenCount=1，实际 ${JSON.stringify(reopenedDefect.body)}`,
)

// #459 缺陷管理 GitHub Issues 轻量双向同步（离线 mock 模式：push 建单 → pull closed → pull reopen）
const prevGhMock = process.env.TP_GH_SYNC_MOCK
const prevGhState = process.env.TP_GH_SYNC_MOCK_STATE
process.env.TP_GH_SYNC_MOCK = '1'
process.env.TP_GH_SYNC_MOCK_REPO = 'demo-org/demo-repo'
process.env.TP_GH_SYNC_MOCK_ISSUE = '777'
try {
  const ghStatusRes = await api('/tp/api/defects/github/status')
  expect(
    ghStatusRes.status === 200 &&
      ghStatusRes.body.available === true &&
      ghStatusRes.body.authenticated === true &&
      ghStatusRes.body.defaultRepo === 'demo-org/demo-repo',
    `#459 gh status 探测异常：${JSON.stringify(ghStatusRes.body)}`,
  )
  const pushGhRes = await api(`/tp/api/defects/${msDefect.body.item.id}/sync-github`, {
    method: 'POST',
    body: JSON.stringify({ mode: 'push' }),
  })
  expect(
    pushGhRes.status === 200 &&
      pushGhRes.body.action === 'pushed' &&
      pushGhRes.body.item.externalSource === 'github' &&
      pushGhRes.body.item.externalRepo === 'demo-org/demo-repo' &&
      pushGhRes.body.item.externalId === '#777' &&
      pushGhRes.body.item.externalState === 'open' &&
      Boolean(pushGhRes.body.item.lastSyncedAt),
    `#459 推送 GitHub Issue 失败：${JSON.stringify(pushGhRes.body)}`,
  )
  process.env.TP_GH_SYNC_MOCK_STATE = 'closed'
  const pullClosedRes = await api(`/tp/api/defects/${msDefect.body.item.id}/sync-github`, {
    method: 'POST',
    body: JSON.stringify({ mode: 'pull' }),
  })
  expect(
    pullClosedRes.status === 200 &&
      pullClosedRes.body.action === 'pulled' &&
      pullClosedRes.body.item.externalState === 'closed' &&
      pullClosedRes.body.item.status === 'closed',
    `#459 拉取远端 closed 状态应同步关闭本地缺陷：${JSON.stringify(pullClosedRes.body)}`,
  )
  process.env.TP_GH_SYNC_MOCK_STATE = 'open'
  const pullReopenRes = await api(`/tp/api/defects/${msDefect.body.item.id}/sync-github`, {
    method: 'POST',
    body: JSON.stringify({ mode: 'pull' }),
  })
  expect(
    pullReopenRes.status === 200 &&
      pullReopenRes.body.item.externalState === 'open' &&
      pullReopenRes.body.item.status === 'open' &&
      pullReopenRes.body.item.reopenCount === 2,
    `#459 拉取远端重新打开应自动重开本地缺陷并递增 reopenCount=2：${JSON.stringify(pullReopenRes.body)}`,
  )
} finally {
  if (prevGhMock === undefined) delete process.env.TP_GH_SYNC_MOCK
  else process.env.TP_GH_SYNC_MOCK = prevGhMock
  if (prevGhState === undefined) delete process.env.TP_GH_SYNC_MOCK_STATE
  else process.env.TP_GH_SYNC_MOCK_STATE = prevGhState
  delete process.env.TP_GH_SYNC_MOCK_REPO
  delete process.env.TP_GH_SYNC_MOCK_ISSUE
}

// #460 Web 多浏览器兼容性矩阵：脚本默认浏览器 + 套件多浏览器矩阵持久化校验
const matrixScript = await api('/tp/api/webscripts', {
  method: 'POST',
  body: JSON.stringify({
    name: '多浏览器矩阵测试脚本',
    source: 'export default async function ({ page, baseUrl }) { await page.goto(baseUrl) }',
    status: 'confirmed',
    browser: 'firefox',
  }),
})
expect(
  matrixScript.status === 201 && matrixScript.body.item.browser === 'firefox',
  `#460 创建指定 browser=firefox 的 Web 脚本失败：${JSON.stringify(matrixScript.body)}`,
)
const matrixSuite = await api('/tp/api/suites', {
  method: 'POST',
  body: JSON.stringify({
    name: '多浏览器矩阵套件',
    kind: 'web',
    webScriptIds: [matrixScript.body.item.id],
    browsers: ['chromium', 'firefox', 'webkit'],
  }),
})
expect(
  matrixSuite.status === 201 &&
    Array.isArray(matrixSuite.body.item.browsers) &&
    matrixSuite.body.item.browsers.join(',') === 'chromium,firefox,webkit',
  `#460 创建多浏览器 Web 套件失败：${JSON.stringify(matrixSuite.body)}`,
)
const badBrowserSuite = await api('/tp/api/suites', {
  method: 'POST',
  body: JSON.stringify({
    name: '非法浏览器套件',
    kind: 'web',
    webScriptIds: [matrixScript.body.item.id],
    browsers: ['ie6'],
  }),
})
expect(badBrowserSuite.status === 422, `#460 非法浏览器枚举应返回 422，实际 ${badBrowserSuite.status}`)

// #500：storageDomain 写前 Zod Schema 校验护栏回归
{
  const backing = new Map()
  const validated = wrapValidatedDomain({
    table() {
      return {
        get size() { return backing.size },
        async get(k) { return backing.get(k) },
        async put(k, v) { backing.set(k, v) },
        async delete(k) { backing.delete(k) },
        async *entries() { for (const entry of backing.entries()) yield entry },
      }
    },
  })
  let blockedCode = ''
  try {
    await validated.table('runs').put('RUN-9999', {
      id: 'RUN-9999',
      kind: 'web',
      request: { method: 'EXPLORE', url: 'http://127.0.0.1:18082' },
      steps: [{ name: 'bad-step', status: 'passed', ms: 10, error: null }],
    })
  } catch (err) {
    blockedCode = err?.code || ''
  }
  expect(blockedCode === 'STORAGE_SCHEMA_VIOLATION', `#500 畸形 Run 写入应抛出 STORAGE_SCHEMA_VIOLATION，实际 ${blockedCode}`)
  expect(backing.size === 0, '#500 校验失败的记录不得写入底层存储')
}

// P0-2 (#507)：标题为 dsh-testpilot 的新工作区不得再落到默认工作区 PROJ-001，必须严格隔离。
{
  const sameTitleHeaders = {
    'x-tp-workspace': 'ws-same-title-isolated',
    'x-tp-workspace-name': encodeURIComponent('dsh-testpilot'),
  }
  const whoamiSameTitle = await api('/tp/api/whoami', { headers: sameTitleHeaders })
  expect(
    whoamiSameTitle.status === 200 && whoamiSameTitle.body.projectId === 'ws-same-title-isolated',
    `标题为 dsh-testpilot 的新工作区不应映射到 PROJ-001，实际：${JSON.stringify(whoamiSameTitle.body)}`,
  )
  const defaultDocs = await api('/tp/api/docs')
  expect(defaultDocs.status === 200 && (defaultDocs.body.items?.length ?? 0) > 0, '默认工作区 PROJ-001 应存在历史文档用于隔离对照')
  const sameTitleDocs = await api('/tp/api/docs', { headers: sameTitleHeaders })
  expect(
    sameTitleDocs.status === 200 && (sameTitleDocs.body.items?.length ?? 0) === 0,
    `新建同名工作区不应看到 PROJ-001 文档，实际看到 ${sameTitleDocs.body.items?.length ?? -1} 条`,
  )
  const createdIsolated = await api('/tp/api/docs', {
    method: 'POST',
    headers: sameTitleHeaders,
    body: JSON.stringify({ title: 'P0-2 同名工作区隔离文档', format: 'md', content: 'isolated' }),
  })
  expect(
    createdIsolated.status === 201 && createdIsolated.body.item?.projectId === 'ws-same-title-isolated',
    `同名工作区写入文档的 projectId 应为 ws-same-title-isolated，实际：${JSON.stringify(createdIsolated.body.item)}`,
  )
  // 一次性迁移函数单测：旧用户有 registered-workspaces 时锁定原 ID；全新安装固化 null。
  const makeMiniDomain = (initSettings = {}) => {
    const map = new Map(Object.entries(initSettings))
    return {
      map,
      table() {
        return {
          get size() { return map.size },
          async get(k) { return map.get(k) },
          async put(k, v) { map.set(k, v) },
          async delete(k) { map.delete(k) },
          async *entries() { for (const e of map.entries()) yield e },
        }
      },
    }
  }
  const fresh = makeMiniDomain()
  const freshMapped = await migrateLegacyDefaultWorkspaceMap(fresh)
  expect(freshMapped === null && fresh.map.get('legacy-default-workspace-map')?.value?.workspaceId === null, '全新安装应固化 null 映射')
  const upgraded = makeMiniDomain({
    'registered-workspaces': { key: 'registered-workspaces', value: { workspaceIds: ['ws-other', 'ws-old-main'] } },
  })
  const upgradedMapped = await migrateLegacyDefaultWorkspaceMap(upgraded, {
    async get(id) { return id === 'ws-old-main' ? { id, title: 'dsh-testpilot' } : { id, title: 'other' } },
  })
  expect(upgradedMapped === 'ws-old-main', `升级迁移应锁定原工作区 ID，实际 ${upgradedMapped}`)
  const secondRun = await migrateLegacyDefaultWorkspaceMap(upgraded, {
    async get(id) { return { id, title: 'renamed' } },
  })
  expect(secondRun === 'ws-old-main', '重复启动迁移应保持幂等')
  console.log('- P0-2 (#507): 同名 dsh-testpilot 工作区隔离与一次性迁移映射验证 ok')
}

server.close()

if (ownedTargetProc) {
  try {
    ownedTargetProc.kill()
  } catch {
    /* ignore */
  }
}
rmSync(artifactsDir, { recursive: true, force: true })
expect(disposed === false, 'effect 未执行不应触发 dispose')



console.log('host smoke ok')
console.log(`- routes: ${['bootstrap', 'health', 'overview', 'docs', 'testpoints', 'cases', 'smoke', 'dependencies'].length} 组 API 通过`)
console.log(`- ids: ${doc.body.item.id}, ${tp.body.item.id}, ${cs.body.item.id}`)
console.log(`- overview: docs=${overview.body.counts.docs} tp=${overview.body.counts.testpoints} cases=${overview.body.counts.cases}`)
console.log(`- tools: ${registeredTools.size} 个内置工具（CLI-first 模式）；preset test-mode ${preset ? 'ok' : 'missing'}`)
console.log(`- v1.1: 生成用例=${generatedIds.join(',')} 场景生成=${scenarioGenerate.body.created.map((item) => item.id).join(',')} 生成并运行=${interfaceRun.body.run.id}/${scenarioGenerateRun.body.run.id} 工具生成=${toolGenerate.created[0].id}`)
console.log(`- m4: 功能模块=${fm.body.item.id} 规则=${br.body.item.id} 用例=${funcCase.body.item.id} settings.web=${settingsPatch.body.settings.modules.web}`)
console.log(`- deps: 接口=${dep.stats.registeredInterfaces} 关联=${dep.stats.linkedInterfaces} 映射=${dep.stats.mappingCount} 待验证=${dep.stats.pendingCount}`)
console.log(`- m3: scenario=${scenario.body.item.id} steps=${scenarioRun.body.run.steps.length} status=${scenarioRun.body.run.status} 变量=${scenarioRun.body.run.extracted.domain}`)
console.log(`- m4b: 归因=${analysis.body.analysis.rootCause.slice(0, 12)}… 缺陷=${defect.body.item.id}→${defectClosed.body.item.status} 工具建缺陷=${toolDefect.item.id}`)
console.log(`- m3b: webscript=${ws.body.item.id} run=${webRunId} status=${webRun.body.run.status} artifacts=${webRun.body.run.artifacts.join(',')}`)
console.log(`- m3c: 异步节点流=${asyncScenarioDone.id} 取消=${canceled.body.item.id} 异步Web=${webAsyncDone.id}`)
console.log(`- f10: 密钥环境=${secretEnv.body.item.id} 掩码=${maskedVar.masked} 并发上限=${congestionRuns[3].body.error?.slice(0, 8)}… 脱敏=${secretRun.body.run.request.headers.token}`)
console.log(`- v1.2: 夹具=${fixture.body.item.id} 待澄清=${clarification.body.item.id} 套件=${suite.body.item.id} 套件运行=${suiteRun.body.results[0].runId} 计划=${plan.body.item.id} 计划运行=${planRun.body.results[0].runId}`)
console.log(`- v1.18: multipart=${uploadRun.body.run.status} 二进制产物=${binaryRun.body.run.artifacts.join(',')} 表单导入=${formApi.id}`)
console.log(`- v1.19: 导入记录=${importHistory.body.items.length} 最新=${importHistory.body.items[0].id}/${importHistory.body.items[0].imported}新增`)
console.log(`- m2: import=${imported.body.imported} 环境=${env.body.item.id} runs=${runsList.body.items.length} 非回环被拒=${blocked.body.result.error ? 'yes' : 'no'} 5断言=${jp.body.result.assertions.length}/提取=${Object.keys(jp.body.run.extracted).join(',')}`)
