import { mkdirSync } from 'node:fs'
import { redactText } from '../shared/redact.js'
import { toErrorMessage } from '../shared/utils.js'

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true })
}

export function toMessage(error: unknown, secrets: string[] = []): string {
  const raw = toErrorMessage(error).slice(0, 4000)
  return redactText(raw, secrets) ?? raw
}

/** 构造受限 VM 沙箱基础环境：拦截 require，隐藏 process.env，仅暴露安全内建对象。 */
export function createSandboxBase(
  allowedApiHint: string,
  extraGlobals: Record<string, unknown> = {},
): {
  mod: { exports: Record<string, unknown> }
  blockedRequire: (id: string) => never
  sandbox: Record<string, unknown>
} {
  const mod: { exports: Record<string, unknown> } = { exports: {} }
  const blockedRequire = (id: string): never => {
    throw new Error(`沙箱权限拒绝：禁止加载受限模块 "${id}"（仅允许使用 ${allowedApiHint}）`)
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
    TextEncoder,
    TextDecoder,
    ...extraGlobals,
  }
  return { mod, blockedRequire, sandbox }
}
