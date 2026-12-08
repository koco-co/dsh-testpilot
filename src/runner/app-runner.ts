/**
 * APP 自动化执行器（独立子进程，#165）。
 *
 * 由 host 通过 ctx.subprocess.spawn 拉起：`node dist/runner/app.cjs <job.json>`。
 * 纯 JS W3C WebDriver / Appium HTTP 客户端（零原生编译依赖），连接 Appium 服务创建会话，
 * 在受限 VM 沙箱中执行脚本并收集步骤、截图证据，结果写 `<outDir>/result.json`。
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { transformSync } from 'esbuild'
import { ensureDir, toMessage } from './shared.js'

export interface AppRunnerJob {
  script: string
  appiumUrl: string
  capabilities: Record<string, unknown>
  deviceId: string
  timeoutMs: number
  outDir: string
  variables?: Record<string, string>
}

export interface AppStepResult {
  name: string
  status: 'passed' | 'failed' | 'error'
  ms: number
  error: string | null
}

export interface AppAssertionResult {
  type: string
  expected?: unknown
  actual?: unknown
  passed: boolean
  message: string
}

export interface AppRunnerResult {
  status: 'passed' | 'failed' | 'error'
  steps: AppStepResult[]
  assertions: AppAssertionResult[]
  error: string | null
  artifacts: string[]
  durationMs: number
  sessionId: string | null
}

const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf'

function normalizeUrl(base: string): string {
  return base.replace(/\/+$/, '')
}

async function wdFetch<T = unknown>(
  baseUrl: string,
  method: string,
  path: string,
  body?: unknown,
  timeoutMs = 30_000,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${normalizeUrl(baseUrl)}${path}`, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
    const payload = (await res.json().catch(() => ({}))) as { value?: unknown; message?: string; error?: string }
    if (!res.ok) {
      const val = payload?.value as { message?: string; error?: string } | undefined
      const msg = val?.message ?? val?.error ?? payload?.message ?? payload?.error ?? `HTTP ${res.status}`
      throw new Error(`WebDriver 错误（${method} ${path}）：${msg}`)
    }
    return (payload?.value ?? payload) as T
  } finally {
    clearTimeout(timer)
  }
}

function parseSelector(selector: string): { using: string; value: string } {
  const trimmed = selector.trim()
  if (trimmed.startsWith('~')) {
    return { using: 'accessibility id', value: trimmed.slice(1) }
  }
  if (trimmed.startsWith('//') || trimmed.startsWith('(//')) {
    return { using: 'xpath', value: trimmed }
  }
  if (trimmed.startsWith('id=')) {
    return { using: 'id', value: trimmed.slice(3) }
  }
  if (trimmed.startsWith('xpath=')) {
    return { using: 'xpath', value: trimmed.slice(6) }
  }
  if (trimmed.startsWith('android=')) {
    return { using: '-android uiautomator', value: trimmed.slice(8) }
  }
  if (trimmed.startsWith('ios=')) {
    return { using: '-ios predicate string', value: trimmed.slice(4) }
  }
  if (/^[a-zA-Z0-9_.]+:id\/[a-zA-Z0-9_]+$/.test(trimmed)) {
    return { using: 'id', value: trimmed }
  }
  if (trimmed.startsWith('new UiSelector')) {
    return { using: '-android uiautomator', value: trimmed }
  }
  return { using: 'xpath', value: `//*[@text="${trimmed.replace(/"/g, '\\"')}" or @content-desc="${trimmed.replace(/"/g, '\\"')}"]` }
}

function extractElementId(raw: unknown): string {
  if (!raw || typeof raw !== 'object') throw new Error('未找到目标控件')
  const obj = raw as Record<string, unknown>
  const id = obj[ELEMENT_KEY] ?? obj.ELEMENT
  if (typeof id !== 'string' || !id) throw new Error('WebDriver 未返回有效的控件句柄')
  return id
}

function createDriver(appiumUrl: string, sessionId: string, timeoutMs: number) {
  const find = async (selector: string): Promise<string> => {
    const locator = parseSelector(selector)
    const raw = await wdFetch<unknown>(appiumUrl, 'POST', `/session/${sessionId}/element`, locator, timeoutMs)
    return extractElementId(raw)
  }

  const wrapElement = (selector: string) => ({
    async click(): Promise<void> {
      const id = await find(selector)
      await wdFetch(appiumUrl, 'POST', `/session/${sessionId}/element/${id}/click`, {}, timeoutMs)
    },
    async setValue(text: string): Promise<void> {
      const id = await find(selector)
      await wdFetch(appiumUrl, 'POST', `/session/${sessionId}/element/${id}/clear`, {}, timeoutMs).catch(() => undefined)
      await wdFetch(appiumUrl, 'POST', `/session/${sessionId}/element/${id}/value`, { text: String(text) }, timeoutMs)
    },
    async getText(): Promise<string> {
      const id = await find(selector)
      return await wdFetch<string>(appiumUrl, 'GET', `/session/${sessionId}/element/${id}/text`, undefined, timeoutMs)
    },
    async isDisplayed(): Promise<boolean> {
      try {
        const id = await find(selector)
        return await wdFetch<boolean>(appiumUrl, 'GET', `/session/${sessionId}/element/${id}/displayed`, undefined, timeoutMs)
      } catch {
        return false
      }
    },
    async waitForDisplayed(opts?: { timeout?: number }): Promise<void> {
      const deadline = Date.now() + (opts?.timeout ?? 10_000)
      while (Date.now() < deadline) {
        if (await this.isDisplayed()) return
        await new Promise((r) => setTimeout(r, 300))
      }
      throw new Error(`等待控件显示超时：${selector}`)
    },
  })

  return {
    sessionId,
    $(selector: string) {
      return wrapElement(selector)
    },
    async $$(selector: string) {
      const locator = parseSelector(selector)
      const list = await wdFetch<unknown[]>(appiumUrl, 'POST', `/session/${sessionId}/elements`, locator, timeoutMs)
      return Array.isArray(list) ? list : []
    },
    async click(selector: string): Promise<void> {
      await wrapElement(selector).click()
    },
    async setValue(selector: string, text: string): Promise<void> {
      await wrapElement(selector).setValue(text)
    },
    async getText(selector: string): Promise<string> {
      return await wrapElement(selector).getText()
    },
    async pause(ms: number): Promise<void> {
      await new Promise((r) => setTimeout(r, Math.max(0, Math.min(ms, 30_000))))
    },
    async back(): Promise<void> {
      await wdFetch(appiumUrl, 'POST', `/session/${sessionId}/back`, {}, timeoutMs)
    },
    async getPageSource(): Promise<string> {
      return await wdFetch<string>(appiumUrl, 'GET', `/session/${sessionId}/source`, undefined, timeoutMs)
    },
    async takeScreenshot(): Promise<string> {
      return await wdFetch<string>(appiumUrl, 'GET', `/session/${sessionId}/screenshot`, undefined, timeoutMs)
    },
    async execute(script: string, args: unknown[] = []): Promise<unknown> {
      return await wdFetch(appiumUrl, 'POST', `/session/${sessionId}/execute/sync`, { script, args }, timeoutMs)
    },
    async activateApp(appId: string): Promise<void> {
      await wdFetch(appiumUrl, 'POST', `/session/${sessionId}/appium/device/activate_app`, { appId }, timeoutMs)
    },
    async terminateApp(appId: string): Promise<void> {
      await wdFetch(appiumUrl, 'POST', `/session/${sessionId}/appium/device/terminate_app`, { appId }, timeoutMs)
    },
  }
}

export function loadSandboxedAppScript(source: string): (api: unknown) => Promise<void> {
  const compiled = transformSync(source, { loader: 'ts', format: 'cjs', target: 'node20' })
  const mod: { exports: Record<string, unknown> } = { exports: {} }
  const blockedRequire = (id: string): never => {
    throw new Error(`沙箱权限拒绝：禁止加载受限模块 "${id}"（仅允许使用 driver/deviceId/variables/step/assert）`)
  }
  const safeProcess = Object.freeze({
    env: Object.freeze({}),
    version: process.version,
    platform: process.platform,
    arch: process.arch,
  })
  const sandbox: Record<string, unknown> = {
    module: mod,
    exports: mod.exports,
    require: blockedRequire,
    process: safeProcess,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    Buffer,
    TextEncoder,
    TextDecoder,
  }
  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
  const script = new vm.Script(compiled.code, { filename: 'app-script.cjs' })
  script.runInContext(context, { timeout: 5000 })
  const entry = (mod.exports as { default?: unknown }).default ?? mod.exports
  if (typeof entry !== 'function') {
    throw new Error('APP 脚本必须通过 export default async function ({ driver, step, assert }) { ... } 导出执行函数')
  }
  return entry as (api: unknown) => Promise<void>
}

async function runJob(job: AppRunnerJob): Promise<AppRunnerResult> {
  const startedAt = Date.now()
  const steps: AppStepResult[] = []
  const assertions: AppAssertionResult[] = []
  const artifacts: string[] = []
  const secretValues = Object.values(job.variables ?? {}).filter((v) => typeof v === 'string' && v.length > 0)
  ensureDir(job.outDir)

  let sessionId: string | null = null
  let status: AppRunnerResult['status'] = 'passed'
  let topError: string | null = null

  try {
    const fn = loadSandboxedAppScript(job.script)
    const sessionResp = await wdFetch<{ sessionId?: string; capabilities?: Record<string, unknown> }>(
      job.appiumUrl,
      'POST',
      '/session',
      {
        capabilities: {
          alwaysMatch: {
            platformName: 'Android',
            'appium:automationName': 'UiAutomator2',
            ...(job.deviceId ? { 'appium:udid': job.deviceId, 'appium:deviceName': job.deviceId } : {}),
            ...job.capabilities,
          },
        },
      },
      Math.min(job.timeoutMs, 60_000),
    )
    sessionId = sessionResp?.sessionId ?? null
    if (!sessionId) throw new Error('Appium 未返回 sessionId')

    const driver = createDriver(job.appiumUrl, sessionId, Math.min(job.timeoutMs, 30_000))
    const step = async <T>(name: string, action: () => Promise<T> | T): Promise<T> => {
      const sStart = Date.now()
      try {
        const res = await action()
        steps.push({ name, status: 'passed', ms: Date.now() - sStart, error: null })
        return res
      } catch (err) {
        const msg = toMessage(err, secretValues)
        steps.push({ name, status: 'failed', ms: Date.now() - sStart, error: msg })
        throw err
      }
    }
    const assert = Object.assign((cond: unknown, msg = '断言失败'): void => {
      const passed = Boolean(cond)
      assertions.push({ type: 'ok', expected: true, actual: passed, passed, message: msg })
      if (!passed) throw new Error(msg)
    }, {
      ok: (cond: unknown, msg = '断言失败'): void => {
        const passed = Boolean(cond)
        assertions.push({ type: 'ok', expected: true, actual: passed, passed, message: msg })
        if (!passed) throw new Error(msg)
      },
      equal: (actual: unknown, expected: unknown, msg = '断言失败'): void => {
        const passed = actual === expected
        assertions.push({ type: 'equal', expected, actual, passed, message: msg })
        if (!passed) throw new Error(`${msg}：期望 ${String(expected)}，实际 ${String(actual)}`)
      },
    })

    await Promise.race([
      fn({
        driver,
        deviceId: job.deviceId,
        appiumUrl: job.appiumUrl,
        variables: job.variables ?? {},
        step,
        assert,
        log: (...args: unknown[]) => console.log('[app-runner]', ...args),
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`APP 脚本执行超时（>${job.timeoutMs}ms）`)), job.timeoutMs),
      ),
    ])

    try {
      const b64 = await driver.takeScreenshot()
      if (typeof b64 === 'string' && b64.length > 0) {
        writeFileSync(join(job.outDir, 'final.png'), Buffer.from(b64, 'base64'))
        artifacts.push('final.png')
      }
    } catch {
      // screenshot optional
    }
  } catch (err) {
    status = steps.some((s) => s.status === 'failed') ? 'failed' : 'error'
    topError = toMessage(err, secretValues)
    if (sessionId) {
      try {
        const b64 = await wdFetch<string>(job.appiumUrl, 'GET', `/session/${sessionId}/screenshot`, undefined, 8000)
        if (typeof b64 === 'string' && b64.length > 0) {
          writeFileSync(join(job.outDir, 'failure.png'), Buffer.from(b64, 'base64'))
          artifacts.push('failure.png')
        }
      } catch {
        // ignore screenshot errors on failure
      }
    }
  } finally {
    if (sessionId) {
      await wdFetch(job.appiumUrl, 'DELETE', `/session/${sessionId}`, undefined, 5000).catch(() => undefined)
    }
  }

  return {
    status,
    steps,
    assertions,
    error: topError,
    artifacts,
    durationMs: Date.now() - startedAt,
    sessionId,
  }
}

async function main(): Promise<void> {
  const jobPath = process.argv[2]
  if (!jobPath) {
    console.error('Usage: app-runner <job.json>')
    process.exit(2)
  }
  const job = JSON.parse(readFileSync(jobPath, 'utf8')) as AppRunnerJob
  const result = await runJob(job)
  writeFileSync(join(job.outDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
