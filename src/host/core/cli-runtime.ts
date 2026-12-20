/**
 * CLI 运行时发现文件、宿主进程 PATH 注入与用户级全局命令注册（tp / testpilot）。
 *
 * - runtime.json（0o600）：记录当前宿主的 baseUrl、token、pid、cliPath 与版本；
 *   绝不写入 uiNonce，保持 L3 界面安全红线完整。
 * - ~/.cache/dsh-testpilot/bin/{tp,testpilot,tp.cjs}（Windows 附 .cmd）：
 *   启动时自动注入宿主 process.env.PATH，确保 DSH 内所有 Agent 会话可直接执行 `tp`。
 * - ~/.local/bin/{tp,testpilot}：安全软链（仅在目标不存在或已由本插件创建时写入，
 *   绝不覆盖其他程序的同名命令），方便用户在外部终端直接调用。
 */

import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

export interface CliRuntimeInfo {
  version: string
  baseUrl: string
  token: string
  cliPath: string
  pid: number
  startedAt: string
}

export interface CliLinkStatus {
  name: string
  target: string
  status: 'linked' | 'updated' | 'unchanged' | 'skipped_conflict' | 'skipped_error'
}

export interface CliRegistrationResult {
  binDir: string
  pathInjected: boolean
  userLinks: CliLinkStatus[]
}

export function resolveCliCacheDir(): string {
  const override = String(process.env.TESTPILOT_CACHE_DIR ?? '').trim()
  return override || join(homedir(), '.cache', 'dsh-testpilot')
}

export function cliRuntimePath(): string {
  return join(resolveCliCacheDir(), 'runtime.json')
}

export function cliBinDir(): string {
  return join(resolveCliCacheDir(), 'bin')
}

export function cliShimPath(): string {
  return join(cliBinDir(), 'tp')
}

export function cliAliasShimPath(): string {
  return join(cliBinDir(), 'testpilot')
}

export function cliCjsShimPath(): string {
  return join(cliBinDir(), 'tp.cjs')
}

/** 解析用户级全局 bin 目录；当测试仅覆写了 TESTPILOT_CACHE_DIR 时默认跳过，避免污染本机 ~/.local/bin。 */
function resolveUserBinDir(explicitDir?: string): string | null {
  if (explicitDir !== undefined) {
    const trimmed = explicitDir.trim()
    return trimmed || null
  }
  if (process.env.TESTPILOT_SKIP_USER_BIN === '1') return null
  const envDir = String(process.env.TESTPILOT_USER_BIN_DIR ?? '').trim()
  if (envDir) return envDir
  if (String(process.env.TESTPILOT_CACHE_DIR ?? '').trim()) return null
  if (process.platform === 'win32') return null
  return join(homedir(), '.local', 'bin')
}

/** 将 ~/.cache/dsh-testpilot/bin 幂等注入当前宿主进程 PATH，使 DSH 子 shell 直接识别 `tp` / `testpilot`。 */
export function injectCliBinToPath(dir = cliBinDir()): boolean {
  const normalized = resolve(dir)
  const current = process.env.PATH ?? ''
  const parts = current ? current.split(delimiter) : []
  const alreadyPresent = parts.some((entry) => {
    if (!entry) return false
    try {
      return resolve(entry) === normalized
    } catch {
      return entry === normalized
    }
  })
  if (alreadyPresent) return false
  process.env.PATH = current ? `${normalized}${delimiter}${current}` : normalized
  return true
}

/** 安全软链单个命令到用户级 bin 目录：绝不覆盖非本插件拥有的同名文件或符号链接。 */
function safeLinkCommand(source: string, target: string, name: string): CliLinkStatus {
  const expectedSource = resolve(source)
  const isOwnedByTestPilot = (linkTarget: string): boolean => {
    const resolved = resolve(join(target, '..'), linkTarget)
    return (
      resolved === expectedSource ||
      resolved.includes(`${join('.cache', 'dsh-testpilot', 'bin')}`) ||
      resolved.endsWith(join('dsh-testpilot', 'dist', 'cli', 'tp.cjs')) ||
      resolved.includes(resolve(cliBinDir()))
    )
  }

  try {
    let stat: ReturnType<typeof lstatSync> | null = null
    try {
      stat = lstatSync(target)
    } catch {
      stat = null
    }
    if (!stat) {
      symlinkSync(expectedSource, target)
      return { name, target, status: 'linked' }
    }
    if (!stat.isSymbolicLink()) {
      return { name, target, status: 'skipped_conflict' }
    }
    const existingTarget = readlinkSync(target)
    const resolvedExisting = resolve(join(target, '..'), existingTarget)
    if (resolvedExisting === expectedSource) {
      return { name, target, status: 'unchanged' }
    }
    if (!isOwnedByTestPilot(existingTarget)) {
      return { name, target, status: 'skipped_conflict' }
    }
    unlinkSync(target)
    symlinkSync(expectedSource, target)
    return { name, target, status: 'updated' }
  } catch {
    return { name, target, status: 'skipped_error' }
  }
}

/** 写入跨平台 shim 入口（tp / testpilot / tp.cjs），注入宿主 PATH，并安全软链到 ~/.local/bin。 */
export function ensureCliShims(cliPath: string, options?: { userBinDir?: string }): CliRegistrationResult {
  const dir = cliBinDir()
  mkdirSync(dir, { recursive: true })
  const nodeBody = `#!/usr/bin/env node\n'use strict'\nrequire(${JSON.stringify(cliPath)})\n`
  for (const target of [cliShimPath(), cliAliasShimPath(), cliCjsShimPath()]) {
    try {
      const existing = existsSync(target) ? readFileSync(target, 'utf8') : ''
      if (existing !== nodeBody) {
        writeFileSync(target, nodeBody, { encoding: 'utf8', mode: 0o755 })
      }
      chmodSync(target, 0o755)
    } catch {
      /* 忽略权限受限环境下的 shim 写入异常，避免阻断宿主启动 */
    }
  }
  if (process.platform === 'win32') {
    const cmdBody = `@echo off\r\nnode "${cliPath}" %*\r\n`
    for (const cmdName of ['tp.cmd', 'testpilot.cmd']) {
      try {
        const target = join(dir, cmdName)
        const existing = existsSync(target) ? readFileSync(target, 'utf8') : ''
        if (existing !== cmdBody) writeFileSync(target, cmdBody, 'utf8')
      } catch {
        /* 忽略 Windows shim 写入异常 */
      }
    }
  }

  const pathInjected = injectCliBinToPath(dir)
  const userLinks: CliLinkStatus[] = []
  const userDir = resolveUserBinDir(options?.userBinDir)
  if (userDir) {
    try {
      mkdirSync(userDir, { recursive: true })
      userLinks.push(
        safeLinkCommand(cliShimPath(), join(userDir, 'tp'), 'tp'),
        safeLinkCommand(cliAliasShimPath(), join(userDir, 'testpilot'), 'testpilot'),
      )
    } catch {
      /* 用户目录不可写时不阻塞宿主启动 */
    }
  }
  return { binDir: dir, pathInjected, userLinks }
}

/** 发布当前宿主运行态发现文件（0o600，绝不包含 uiNonce）。 */
export function publishCliRuntime(input: {
  version: string
  baseUrl: string
  token: string
  cliPath: string
}): CliRuntimeInfo {
  const cacheDir = resolveCliCacheDir()
  mkdirSync(cacheDir, { recursive: true })
  ensureCliShims(input.cliPath)
  const payload: CliRuntimeInfo = {
    version: input.version,
    baseUrl: input.baseUrl.replace(/\/+$/, ''),
    token: input.token,
    cliPath: input.cliPath,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  }
  const file = cliRuntimePath()
  writeFileSync(file, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(file, 0o600)
  } catch {
    /* Windows 无 POSIX chmod */
  }
  return payload
}

/** 宿主退出时清理自身 pid 对应的发现文件，不误删其他活跃实例。 */
export function cleanupCliRuntime(): void {
  const file = cliRuntimePath()
  try {
    if (!existsSync(file)) return
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<CliRuntimeInfo>
    if (parsed.pid === process.pid) {
      unlinkSync(file)
    }
  } catch {
    /* 忽略清理异常 */
  }
}
