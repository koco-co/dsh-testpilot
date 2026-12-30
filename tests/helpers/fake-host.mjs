/**
 * 公共测试宿主工具（tests/helpers/fake-host.mjs）。
 * - 隔离 HOME / ANDROID_* / TESTPILOT_* / TP_* 环境变量，不读写开发机真实环境；
 * - 按需自动启停 examples/target/server.mjs（127.0.0.1:4173）；
 * - 模拟 DSH storageDomain / credentials / workspaceRegistry 与 HTTP 服务。
 */

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../../dist/host/index.js'

const TARGET_SCRIPT = fileURLToPath(new URL('../../examples/target/server.mjs', import.meta.url))

export function createIsolatedEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'tp-test-env-'))
  const keys = [
    'HOME',
    'ANDROID_HOME',
    'ANDROID_SDK_ROOT',
    'ANDROID_AVD_HOME',
    'QA_ANDROID_SDK_ROOT',
    'TP_ANDROID_SDK_ROOT',
    'TESTPILOT_ANDROID_SDK_ROOT',
    'TESTPILOT_CACHE_DIR',
    'TP_HOST_LOCK_PATH',
    'TP_ARTIFACTS_DIR',
    'TP_COUNTER_FILE',
  ]
  const backup = {}
  for (const k of keys) backup[k] = process.env[k]

  process.env.HOME = dir
  process.env.ANDROID_HOME = join(dir, 'no-android-sdk')
  process.env.ANDROID_SDK_ROOT = join(dir, 'no-android-sdk')
  process.env.ANDROID_AVD_HOME = join(dir, 'avd')
  process.env.QA_ANDROID_SDK_ROOT = join(dir, 'no-android-sdk')
  process.env.TP_ANDROID_SDK_ROOT = join(dir, 'no-android-sdk')
  process.env.TESTPILOT_ANDROID_SDK_ROOT = join(dir, 'no-android-sdk')
  process.env.TESTPILOT_CACHE_DIR = join(dir, 'cache')
  process.env.TP_HOST_LOCK_PATH = join(dir, 'host.lock.json')
  process.env.TP_ARTIFACTS_DIR = join(dir, 'artifacts')
  process.env.TP_COUNTER_FILE = join(dir, 'counters.json')

  return {
    dir,
    restore() {
      for (const k of keys) {
        if (backup[k] === undefined) delete process.env[k]
        else process.env[k] = backup[k]
      }
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export async function ensureDemoTarget() {
  const isReady = async () => {
    try {
      const r = await fetch('http://127.0.0.1:4173/health')
      return r.ok
    } catch {
      return false
    }
  }
  if (await isReady()) return { owned: false, async stop() {} }
  const proc = spawn(process.execPath, [TARGET_SCRIPT], { stdio: 'ignore' })
  let ready = false
  for (let i = 0; i < 40; i += 1) {
    if (await isReady()) {
      ready = true
      break
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  if (!ready) {
    proc.kill()
    throw new Error('自动拉起演示靶场 examples/target/server.mjs (127.0.0.1:4173) 失败')
  }
  return {
    owned: true,
    async stop() {
      try {
        proc.kill()
      } catch {
        /* ignore */
      }
    },
  }
}

export async function startFakeHost(options = {}) {
  const env = createIsolatedEnv()
  const tables = new Map()
  const credentials = new Map()
  const workspaces = options.workspaces ?? new Map()
  const disposers = []

  const getTable = (name) => {
    if (!tables.has(name)) tables.set(name, new Map())
    const map = tables.get(name)
    return {
      get size() {
        return map.size
      },
      get(k) {
        return map.get(k)
      },
      entries() {
        return map.entries()
      },
      async put(k, v) {
        map.set(k, v)
      },
      async delete(k) {
        map.delete(k)
      },
    }
  }

  const domain = { table: (name) => getTable(name), async close() {} }
  let route = null
  let originRef = ''

  const ctx = {
    webServer: {
      getOrigin: () => originRef,
      register(r) {
        route = r
        return () => {}
      },
    },
    storageDomain: {
      async open() {
        return domain
      },
    },
    credentials: {
      async resolve(ref) {
        return credentials.has(ref) ? { value: credentials.get(ref) } : undefined
      },
      async describe(ref) {
        return { configured: credentials.has(ref), masked: credentials.has(ref) ? '***' : null }
      },
      async set(ref, value) {
        credentials.set(ref, value)
      },
      async unset(ref) {
        credentials.delete(ref)
      },
    },
    workspaceRegistry: {
      async list() {
        return [...workspaces.values()]
      },
      async get(id) {
        return workspaces.get(id)
      },
      async resolveByPath(p) {
        for (const ws of workspaces.values()) {
          if (ws.path === p) return ws
        }
        return undefined
      },
    },
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
    },
  }

  apply(ctx)
  const server = createServer((req, res) => {
    Promise.resolve(route.handler(req, res)).catch((err) => {
      res.writeHead(500)
      res.end(String(err))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  originRef = base

  const boot = await fetch(`${base}/tp/api/bootstrap`, {
    headers: {
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'cors',
      origin: base,
      referer: `${base}/`,
    },
  }).then((r) => r.json())
  const token = boot.token
  const uiNonce = boot.uiNonce

  const request = async (path, init = {}, withUiNonce = true) => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        'x-tp-token': token,
        ...(withUiNonce && uiNonce ? { 'x-tp-ui-nonce': uiNonce } : {}),
        ...(init.headers ?? {}),
      },
    })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  }

  return {
    base,
    token,
    uiNonce,
    route,
    env,
    tables,
    api: (p, init) => request(p, init, true),
    tokenOnly: (p, init) => request(p, init, false),
    async close() {
      server.close()
      for (const d of disposers) {
        try {
          d()
        } catch {
          /* ignore */
        }
      }
      env.restore()
    },
  }
}
