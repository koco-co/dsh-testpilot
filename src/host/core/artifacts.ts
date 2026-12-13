/** 运行产物根目录解析、工作区内路径校验、运行产物定位与系统文件管理器打开（#122）。 */

import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { realpath, stat } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { runsConfig } from "../../shared/entities.js"
import { toErrorMessage } from "../../shared/utils.js"
import { legacyArtifactsRoot, probeWritableDir } from "../web.js"
import { DEFAULT_PROJECT_ID, HttpError, repoDir } from "./http.js"
import { RUNS_CONFIG_KEY, type Domain, type SettingsRow } from "./storage.js"

export interface ArtifactServiceDeps {
  getDomain: () => Domain | null
  workspaceRegistry?: {
    get?(id: string): { id: string; title: string; path: string } | undefined | Promise<{ id: string; title: string; path: string } | undefined>
    resolveByPath?(path: string): Promise<{ id: string; title: string } | undefined>
  }
}

export function createArtifactService(deps: ArtifactServiceDeps) {
  const ctx = deps

  /**
   * 产物根目录解析优先级：
   * 1. `TP_ARTIFACTS_DIR` 环境变量（运维级覆盖，最高优先）；
   * 2. 系统设置里的「运行产物根目录」；
   * 3. 当前测试工作区根目录下的 `artifacts/`；
   * 4. 无工作区路径时回退旧全局缓存目录，保证功能不中断。
   */
  const workspaceRootOf = async (workspaceId: string): Promise<string | null> => {
    const readPath = (value: object | null | undefined): string | null => {
      const path = (value as { path?: unknown } | null | undefined)?.path
      return typeof path === 'string' && path.trim().length > 0 ? resolve(path) : null
    }
    try {
      if (ctx.workspaceRegistry?.get) {
        const direct = readPath(await ctx.workspaceRegistry.get(workspaceId))
        if (direct) return direct
      }
      // 默认工作区（本插件仓库）在 DSH 注册表里可能没有直接别名，按插件仓库路径反查一次。
      if (workspaceId === DEFAULT_PROJECT_ID && ctx.workspaceRegistry?.resolveByPath) {
        const byPath = readPath(await ctx.workspaceRegistry.resolveByPath(repoDir()))
        if (byPath) return byPath
      }
      return null
    } catch {
      return null
    }
  }

  const readRunsConfig = async (): Promise<{ artifactsDir: string }> => {
    const domain = deps.getDomain()
    if (!domain) return { artifactsDir: '' }
    const row = await domain.table<SettingsRow>('settings').get(RUNS_CONFIG_KEY)
    const parsed = runsConfig.safeParse(row?.value ?? {})
    return parsed.success ? parsed.data : { artifactsDir: '' }
  }

  const saveRunsConfig = async (next: { artifactsDir: string }): Promise<{ artifactsDir: string }> => {
    const domain = deps.getDomain()
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    await domain.table<SettingsRow>('settings').put(RUNS_CONFIG_KEY, { key: RUNS_CONFIG_KEY, value: next })
    return next
  }

  const resolveArtifactPaths = async (
    workspaceId: string,
  ): Promise<{
    root: string
    source: 'env' | 'setting' | 'workspace' | 'legacy'
    legacyRoot: string
    workspaceRoot: string | null
  }> => {
    const legacyRoot = legacyArtifactsRoot()
    const workspaceRoot = await workspaceRootOf(workspaceId)
    const envDir = process.env.TP_ARTIFACTS_DIR?.trim()
    if (envDir) return { root: resolve(envDir), source: 'env', legacyRoot, workspaceRoot }
    const config = await readRunsConfig()
    if (config.artifactsDir) {
      // 设置项存的是相对工作区根的路径（历史数据可能是绝对路径），两种都兼容（#122 返修）。
      const base = workspaceRoot ?? repoDir()
      const root = isAbsolute(config.artifactsDir) ? resolve(config.artifactsDir) : resolve(base, config.artifactsDir)
      return { root, source: 'setting', legacyRoot, workspaceRoot }
    }
    if (workspaceRoot) return { root: join(workspaceRoot, 'artifacts'), source: 'workspace', legacyRoot, workspaceRoot }
    return { root: legacyRoot, source: 'legacy', legacyRoot, workspaceRoot }
  }

  /** 找到最深的已存在祖先目录，用于在创建前做 realpath 比对。 */
  const nearestExistingAncestor = (target: string): string => {
    let probe = resolve(target)
    while (!existsSync(probe)) {
      const parent = dirname(probe)
      if (parent === probe) return probe
      probe = parent
    }
    return probe
  }

  const insideWorkspace = (target: string, realBase: string): boolean =>
    target === realBase || target.startsWith(realBase + sep)

  /**
   * 设置项校验（#122 返修）：产物根目录只允许落在当前测试工作区内。
   * - 相对路径按工作区根解析，绝对路径必须仍在工作区根之内；
   * - 创建前用已存在祖先的 realpath 比对，创建后再比对一次，挡住符号链接逃逸；
   * - 保存前做一次 mkdir + 写入探针，不可写直接拒绝（/etc 这类当场拦下）。
   * 成功时返回归一化的「工作区相对路径」，便于切换工作区后继续跟随。
   */
  const normalizeArtifactsDir = async (
    raw: string,
    workspaceId: string,
  ): Promise<{ ok: true; value: string } | { ok: false; error: string }> => {
    const value = raw.trim()
    if (!value) return { ok: true, value: '' }
    const base = (await workspaceRootOf(workspaceId)) ?? repoDir()
    const realBase = await realpath(base).catch(() => base)
    const target = isAbsolute(value) ? resolve(value) : resolve(base, value)
    const outsideHint = `产物目录必须位于当前工作区内（${base}）；要放到工作区外请用 TP_ARTIFACTS_DIR 环境变量`
    const ancestor = nearestExistingAncestor(target)
    const realAncestor = await realpath(ancestor).catch(() => ancestor)
    if (!insideWorkspace(target, base) || !insideWorkspace(realAncestor, realBase)) {
      return { ok: false, error: outsideHint }
    }
    if (existsSync(target)) {
      const info = await stat(target).catch(() => null)
      if (!info || !info.isDirectory()) return { ok: false, error: '该路径已存在但不是目录，请换一个目录' }
    }
    let probeDir: string
    try {
      probeDir = await probeWritableDir(target)
    } catch (error) {
      const message = toErrorMessage(error)
      if (message.includes('不可写')) {
        return { ok: false, error: `${message}；请换一个可写目录，或留空使用工作区的 artifacts/` }
      }
      return { ok: false, error: message }
    }
    const realTarget = await realpath(probeDir).catch(() => probeDir)
    if (!insideWorkspace(realTarget, realBase)) return { ok: false, error: outsideHint }
    const rel = relative(realBase, realTarget)
    return { ok: true, value: rel === '' ? '.' : rel }
  }

  /**
   * 一次运行的产物目录信息：优先使用记录里固化的根目录（#122 返修），
   * 其次当前根目录，最后回退旧缓存目录（只读兼容）。
   */
  const describeRunArtifacts = async (
    workspaceId: string,
    runId: string,
    recordDir?: string | null,
  ): Promise<{ dir: string; exists: boolean; legacy: boolean; root: string; pinned: boolean }> => {
    if (recordDir && recordDir.trim()) {
      const pinnedRoot = resolve(recordDir.trim())
      const dir = join(pinnedRoot, 'runs', runId)
      return { dir, exists: existsSync(dir), legacy: false, root: pinnedRoot, pinned: true }
    }
    const paths = await resolveArtifactPaths(workspaceId)
    const current = join(paths.root, 'runs', runId)
    if (existsSync(current)) return { dir: current, exists: true, legacy: false, root: paths.root, pinned: false }
    const former = join(paths.legacyRoot, 'runs', runId)
    if (existsSync(former)) return { dir: former, exists: true, legacy: true, root: paths.legacyRoot, pinned: false }
    return { dir: current, exists: false, legacy: false, root: paths.root, pinned: false }
  }

  /** 在系统文件管理器里打开目录；失败给明确提示。 */
  const revealInFileManager = async (dir: string): Promise<void> => {
    const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(command, [dir], { stdio: 'ignore', detached: false })
      child.once('error', (error) => rejectPromise(new HttpError(422, `无法打开目录：${error.message}`)))
      child.once('exit', (code) => {
        if (code === 0) resolvePromise()
        else rejectPromise(new HttpError(422, `打开目录失败（${command} 退出码 ${String(code)}）`))
      })
    })
  }

  return {
    workspaceRootOf,
    readRunsConfig,
    saveRunsConfig,
    resolveArtifactPaths,
    normalizeArtifactsDir,
    describeRunArtifacts,
    revealInFileManager,
  }
}
