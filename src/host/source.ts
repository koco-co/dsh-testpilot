/**
 * 源码与版本（v1.8 Wave3）：只读 Git 信息与变更摘要。
 *
 * 读取当前工作区或用户登记的源码目录；所有命令只读，超时 5s。
 */

import { execFileSync } from 'node:child_process'

export interface GitCommit {
  hash: string
  date: string
  author: string
  subject: string
}

export interface GitOverview {
  repo: string
  branch: string
  status: string[]
  commits: GitCommit[]
}

const GIT_TIMEOUT_MS = 5000

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** 读取仓库分支、工作区状态与最近提交；不是 Git 仓库时抛错。 */
export function readGitOverview(cwd: string): GitOverview {
  try {
    const inside = git(cwd, ['rev-parse', '--is-inside-work-tree']).trim()
    if (inside !== 'true') throw new Error('not a git repo')
  } catch {
    throw new Error('当前工作区不是 Git 仓库或未登记源码目录')
  }
  const branch = git(cwd, ['branch', '--show-current']).trim() || '(detached)'
  const status = git(cwd, ['status', '--porcelain'])
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(0, 50)
  const log = git(cwd, ['log', '-15', '--pretty=format:%h%x09%ad%x09%an%x09%s', '--date=short']).trim()
  const commits: GitCommit[] = log
    ? log.split('\n').map((line) => {
        const [hash, date, author, ...rest] = line.split('\t')
        return { hash: hash ?? '', date: date ?? '', author: author ?? '', subject: rest.join('\t') }
      })
    : []
  return { repo: cwd, branch, status, commits }
}

/** 当前 HEAD 的完整提交号；用于「保存当前版本」建立分析基线。 */
export function readHeadRef(cwd: string): string {
  return git(cwd, ['rev-parse', 'HEAD']).trim()
}

/** 校验并解析指定的 Git 提交/引用，不存在或格式非法时抛错。 */
export function resolveCommitRef(cwd: string, ref: string): string {
  const clean = ref.trim()
  if (!clean || clean.startsWith('-') || !/^[A-Za-z0-9._/^~@{}-]+$/.test(clean)) {
    throw new Error('提交哈希或引用格式不合法')
  }
  return git(cwd, ['rev-parse', '--verify', `${clean}^{commit}`]).trim()
}

/**
 * 变更摘要（stat + 有大小上限的 diff）。
 * 传入 from 时读取 from..HEAD 的区间差异，否则读取最近一次提交；供 AI 分析影响面。
 */
export function readGitDiff(
  cwd: string,
  maxChars = 60_000,
  from?: string,
): { stat: string; diff: string; range: string } {
  const base = from?.trim()
  const range = base ? `${base}..HEAD` : 'HEAD'
  const stat = base
    ? git(cwd, ['diff', '--stat', '--oneline', range])
    : git(cwd, ['show', '--stat', '--oneline', 'HEAD'])
  let diff: string
  try {
    diff = base ? git(cwd, ['diff', '--unified=2', range]) : git(cwd, ['show', '--format=', '--unified=2', 'HEAD'])
  } catch {
    diff = ''
  }
  if (diff.length > maxChars) diff = `${diff.slice(0, maxChars)}\n…（diff 已截断）`
  return { stat, diff, range }
}

/** 读取指定提交相对其父提交的差异；根提交没有父提交，因此统一用 git show 呈现该提交的完整变更。 */
export function readGitCommitDiff(
  cwd: string,
  commit: string,
  maxChars = 60_000,
): { stat: string; diff: string; range: string } {
  const range = `commit ${commit.slice(0, 8)}`
  const stat = git(cwd, ['show', '--stat', '--oneline', commit])
  let diff: string
  try {
    diff = git(cwd, ['show', '--format=', '--unified=2', commit])
  } catch {
    diff = ''
  }
  if (diff.length > maxChars) diff = `${diff.slice(0, maxChars)}\n…（diff 已截断）`
  return { stat, diff, range }
}
