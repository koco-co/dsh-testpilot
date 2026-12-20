/**
 * CLI 运行时发现文件与跨工作区入口（~/.cache/dsh-testpilot）。
 *
 * - runtime.json（0o600）：记录当前宿主的 baseUrl、token、pid、cliPath 与版本；
 *   绝不写入 uiNonce，保持 L3 界面安全红线完整。
 * - bin/tp & bin/tp.cjs（0o755）：跨工作区固定调用入口，指向当前已安装插件的 dist/cli/tp.cjs。
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface CliRuntimeInfo {
  version: string
  baseUrl: string
  token: string
  cliPath: string
  pid: number
  startedAt: string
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

export function cliCjsShimPath(): string {
  return join(cliBinDir(), 'tp.cjs')
}

/** 写入跨平台 shim 入口（POSIX 可直接执行 tp，Windows / 全平台可执行 node tp.cjs）。 */
export function ensureCliShims(cliPath: string): void {
  const dir = cliBinDir()
  mkdirSync(dir, { recursive: true })
  const body = `#!/usr/bin/env node\n'use strict'\nrequire(${JSON.stringify(cliPath)})\n`
  for (const target of [cliShimPath(), cliCjsShimPath()]) {
    try {
      const existing = existsSync(target) ? readFileSync(target, 'utf8') : ''
      if (existing !== body) {
        writeFileSync(target, body, { encoding: 'utf8', mode: 0o755 })
      }
      chmodSync(target, 0o755)
    } catch {
      /* 忽略权限受限环境下的 shim 写入异常，避免阻断宿主启动 */
    }
  }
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
