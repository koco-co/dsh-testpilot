/** smoke-host 公共测试宿主与靶场初始化（从 scripts/smoke-host.mjs 拆分）。 */
import { apply, name } from '../../dist/host/index.js'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function createSmokeHarness() {
  /** 版本号唯一来源：package.json；host health 与测试断言都从这里取值。 */
  const packageVersion = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version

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
        if (
          staleCounterOnce &&
          name === 'projects' &&
          typeof key === 'string' &&
          key.startsWith('PROJ-') &&
          map.get(key)
        ) {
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
        if (path === '/tmp/tp-smoke-ws-a' || path === '/private/tmp/tp-smoke-ws-a')
          return { id: 'ws-a', title: '冒烟工作区 A' }
        return undefined
      },
      async create(path, title) {
        const workspace = {
          id: `ws-import-${createdWorkspaces.length + 1}`,
          title: title || `导入工作区 ${createdWorkspaces.length + 1}`,
          path,
        }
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
    ownedTargetProc = spawn(process.execPath, [new URL('../../examples/target/server.mjs', import.meta.url).pathname], {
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
      res.end(
        JSON.stringify({
          contentType: String(req.headers['content-type'] ?? ''),
          length: raw.length,
          hasFilename: raw.includes('filename="'),
          note: note ? note[1] : '',
        }),
      )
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
      let payload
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

  const smokeCtx = {
    PNG_BYTES,
    api,
    artifactsDir,
    authBase,
    get authHits() {
      return authHits
    },
    get authLastBody() {
      return authLastBody
    },
    authServer,
    base,
    get capturedDomainTables() {
      return capturedDomainTables
    },
    cliCacheDir,
    crashedWebJobDir,
    createdWorkspaces,
    credentials,
    currentBundlePath,
    get disposed() {
      return disposed
    },
    domain,
    expect,
    health,
    llmCalls,
    mediaBase,
    mediaServer,
    get ownedTargetProc() {
      return ownedTargetProc
    },
    packageVersion,
    port,
    presetRoster,
    registeredTools,
    get route() {
      return route
    },
    server,
    tables,
    token,
    webSpawns,
    getProjectWriteDelayMs: () => projectWriteDelayMs,
    setProjectWriteDelayMs: (val) => {
      projectWriteDelayMs = val
    },
    getStaleCounterOnce: () => staleCounterOnce,
    setStaleCounterOnce: (val) => {
      staleCounterOnce = val
    },
  }
  return smokeCtx
}
