/**
 * GitHub Issues 轻量双向同步（#459）：
 * - 基于本机已认证的 `gh` CLI，零新增第三方原生依赖；
 * - 全部子进程调用均采用 `execFile` 参数数组（禁用 shell），严防命令注入；
 * - 支持在测试环境通过 `TP_GH_SYNC_MOCK` 或自定义执行器完成无外网闭环验证。
 */
import { execFile as execFileCb } from 'node:child_process'
import { promisify } from 'node:util'
import type { Defect } from '../shared/entities.js'
import { toErrorMessage } from '../shared/utils.js'

const execFileAsync = promisify(execFileCb)

const REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
const ISSUE_NUM_PATTERN = /^#?(\d+)$/

export interface GitHubSyncStatus {
  available: boolean
  authenticated: boolean
  defaultRepo: string | null
  error?: string
}

export interface GitHubIssueRef {
  repo: string
  number: string
  url: string
  state: 'open' | 'closed'
  title?: string
}

export function isValidGitHubRepo(repo: string): boolean {
  return REPO_PATTERN.test(repo.trim())
}

export function normalizeIssueNumber(raw: string): string | null {
  const m = ISSUE_NUM_PATTERN.exec(raw.trim())
  return m ? m[1] : null
}

async function runGh(args: string[], cwd?: string): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync('gh', args, {
    cwd: cwd || process.cwd(),
    timeout: 15_000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
  })
  return { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }
}

/** 探测本机 gh CLI 可用性、登录态及当前工作区默认 GitHub 仓库。 */
export async function probeGitHubStatus(cwd?: string): Promise<GitHubSyncStatus> {
  if (process.env.TP_GH_SYNC_MOCK === '1') {
    return {
      available: true,
      authenticated: true,
      defaultRepo: process.env.TP_GH_SYNC_MOCK_REPO || 'mock-owner/mock-repo',
    }
  }
  try {
    await runGh(['--version'], cwd)
  } catch {
    return {
      available: false,
      authenticated: false,
      defaultRepo: null,
      error: '未检测到 GitHub CLI（gh），请先安装 gh 并执行 gh auth login。',
    }
  }
  try {
    await runGh(['auth', 'status'], cwd)
  } catch {
    return {
      available: true,
      authenticated: false,
      defaultRepo: null,
      error: 'GitHub CLI（gh）尚未登录，请在终端执行 gh auth login 完成认证。',
    }
  }
  let defaultRepo: string | null = null
  try {
    const res = await runGh(['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner'], cwd)
    const candidate = res.stdout.trim()
    if (isValidGitHubRepo(candidate)) defaultRepo = candidate
  } catch {
    defaultRepo = null
  }
  return { available: true, authenticated: true, defaultRepo }
}

/** 根据缺陷记录构造规范的 GitHub Issue 正文。 */
export function buildGitHubIssueBody(d: Defect): string {
  const lines = [
    `> 来源：TestPilot 缺陷 \`${d.id}\``,
    '',
    `- **严重级**：\`${d.severity}\``,
    `- **本地状态**：\`${d.status}\``,
    ...(d.milestone ? [`- **里程碑**：${d.milestone}`] : []),
    ...(d.runId ? [`- **关联运行**：\`${d.runId}\``] : []),
    '',
    '## 问题描述',
    d.description?.trim() || '—',
    '',
    '## 预期结果',
    d.expected?.trim() || '—',
    '',
    '## 实际结果',
    d.actual?.trim() || '—',
    '',
    '## 复现步骤',
    ...(d.steps.length > 0 ? d.steps.map((s, i) => `${i + 1}. ${s}`) : ['—']),
  ]
  return lines.join('\n')
}

/** 将缺陷推送为新的 GitHub Issue。 */
export async function createGitHubIssue(repo: string, defect: Defect, cwd?: string): Promise<GitHubIssueRef> {
  const cleanRepo = repo.trim()
  if (!isValidGitHubRepo(cleanRepo)) {
    throw new Error(`无效的 GitHub 仓库格式（应为 owner/repo）：${repo}`)
  }
  if (process.env.TP_GH_SYNC_MOCK === '1') {
    const num = process.env.TP_GH_SYNC_MOCK_ISSUE || '901'
    return {
      repo: cleanRepo,
      number: num,
      url: `https://github.com/${cleanRepo}/issues/${num}`,
      state: 'open',
      title: `[${defect.id}] ${defect.title}`,
    }
  }
  const title = `[${defect.id}] ${defect.title}`.slice(0, 240)
  const body = buildGitHubIssueBody(defect)
  const { stdout } = await runGh(['issue', 'create', '--repo', cleanRepo, '--title', title, '--body', body], cwd)
  const urlMatch = /https:\/\/[^\s]+\/issues\/(\d+)/.exec(stdout)
  if (!urlMatch) {
    throw new Error(`创建 GitHub Issue 后未解析到返回链接：${stdout.trim().slice(0, 200)}`)
  }
  return {
    repo: cleanRepo,
    number: urlMatch[1],
    url: urlMatch[0],
    state: 'open',
    title,
  }
}

/** 拉取已绑定 GitHub Issue 的最新状态。 */
export async function fetchGitHubIssueState(repo: string, issueNumber: string, cwd?: string): Promise<GitHubIssueRef> {
  const cleanRepo = repo.trim()
  if (!isValidGitHubRepo(cleanRepo)) {
    throw new Error(`无效的 GitHub 仓库格式（应为 owner/repo）：${repo}`)
  }
  const num = normalizeIssueNumber(issueNumber)
  if (!num) {
    throw new Error(`无效的 GitHub Issue 编号：${issueNumber}`)
  }
  if (process.env.TP_GH_SYNC_MOCK === '1') {
    const mockState = process.env.TP_GH_SYNC_MOCK_STATE === 'closed' ? 'closed' : 'open'
    return {
      repo: cleanRepo,
      number: num,
      url: `https://github.com/${cleanRepo}/issues/${num}`,
      state: mockState,
    }
  }
  const { stdout } = await runGh(
    ['issue', 'view', num, '--repo', cleanRepo, '--json', 'number,state,url,title'],
    cwd,
  )
  let parsed: { number?: number; state?: string; url?: string; title?: string }
  try {
    parsed = JSON.parse(stdout) as { number?: number; state?: string; url?: string; title?: string }
  } catch (err) {
    throw new Error(`解析 gh issue view 输出失败：${toErrorMessage(err)}`, { cause: err })
  }
  const state = String(parsed.state ?? '').toUpperCase() === 'CLOSED' ? 'closed' : 'open'
  return {
    repo: cleanRepo,
    number: String(parsed.number ?? num),
    url: parsed.url || `https://github.com/${cleanRepo}/issues/${num}`,
    state,
    title: parsed.title,
  }
}
