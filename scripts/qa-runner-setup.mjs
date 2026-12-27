#!/usr/bin/env node
/**
 * dsh-qa self-hosted runner 环境预检与视觉回归门禁渐进启用引导（#477）。
 *
 * 用法：
 *   pnpm qa:runner:check
 *   node scripts/qa-runner-setup.mjs [--repo owner/repo] [--print-plan] [--json]
 */

import { execFileSync } from 'node:child_process'

function runCmd(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    return { ok: true, out }
  } catch (err) {
    return { ok: false, out: String(err.stderr || err.stdout || err.message || '').trim() }
  }
}

function parseArgs(argv) {
  const opts = { repo: 'koco-co/dsh-testpilot', printPlan: false, json: false }
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i]
    if (k === '--repo') opts.repo = argv[++i] || opts.repo
    else if (k === '--print-plan') opts.printPlan = true
    else if (k === '--json') opts.json = true
  }
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))

  const tools = {
    node: { ok: true, version: process.version },
    pnpm: (() => {
      const r = runCmd('pnpm', ['--version'])
      return { ok: r.ok, version: r.ok ? r.out : null }
    })(),
    dsh: (() => {
      const r = runCmd('which', ['dsh'])
      return { ok: r.ok, path: r.ok ? r.out : null }
    })(),
    gh: (() => {
      const r = runCmd('gh', ['--version'])
      return { ok: r.ok, version: r.ok ? r.out.split('\n')[0] : null }
    })(),
  }

  let runners = []
  let dshQaRunners = []
  let runnerQueryError = null
  const variables = {}

  if (tools.gh.ok) {
    const rList = runCmd('gh', ['api', `repos/${opts.repo}/actions/runners`])
    if (rList.ok) {
      try {
        const parsed = JSON.parse(rList.out)
        runners = Array.isArray(parsed.runners) ? parsed.runners : []
        dshQaRunners = runners.filter(
          (r) => Array.isArray(r.labels) && r.labels.some((l) => l && l.name === 'dsh-qa'),
        )
      } catch (err) {
        runnerQueryError = err instanceof Error ? err.message : String(err)
      }
    } else {
      runnerQueryError = rList.out
    }

    const vList = runCmd('gh', ['variable', 'list', '--repo', opts.repo, '--json', 'name,value'])
    if (vList.ok) {
      try {
        for (const item of JSON.parse(vList.out)) {
          if (item && item.name) variables[item.name] = item.value
        }
      } catch {
        // ignore
      }
    }
  }

  const onlineQaRunners = dshQaRunners.filter((r) => r.status === 'online')
  const readyForAudit = tools.dsh.ok && onlineQaRunners.length > 0
  const narrowAuditEnabled = variables.QA_NARROW_AUDIT === 'true'
  const visualEnforceEnabled = variables.QA_VISUAL_BASELINE_ENFORCE === 'true'
  const baselineDir = variables.QA_VISUAL_BASELINE_DIR || '/tmp/tp-audit/narrow/baseline'

  let recommendedPhase = 'register_runner'
  if (onlineQaRunners.length > 0 && !narrowAuditEnabled) recommendedPhase = 'init_baseline_and_observe'
  else if (onlineQaRunners.length > 0 && narrowAuditEnabled && !visualEnforceEnabled) recommendedPhase = 'promote_to_enforce'
  else if (onlineQaRunners.length > 0 && narrowAuditEnabled && visualEnforceEnabled) recommendedPhase = 'active_enforced'

  const summary = {
    repo: opts.repo,
    tools,
    runners: {
      total: runners.length,
      dshQaTotal: dshQaRunners.length,
      dshQaOnline: onlineQaRunners.length,
      queryError: runnerQueryError,
    },
    variables: {
      QA_NARROW_AUDIT: variables.QA_NARROW_AUDIT ?? null,
      QA_VISUAL_BASELINE_DIR: variables.QA_VISUAL_BASELINE_DIR ?? null,
      QA_VISUAL_BASELINE_ENFORCE: variables.QA_VISUAL_BASELINE_ENFORCE ?? null,
      QA_VISUAL_DIFF_THRESHOLD: variables.QA_VISUAL_DIFF_THRESHOLD ?? null,
      effectiveBaselineDir: baselineDir,
    },
    readyForAudit,
    recommendedPhase,
  }

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2))
    return
  }

  console.log(`TestPilot QA Runner 预检 (${opts.repo})`)
  console.log(`- 本机工具链: node=${tools.node.version} | pnpm=${tools.pnpm.version || '缺失'} | dsh=${tools.dsh.path || '缺失'} | gh=${tools.gh.version || '缺失'}`)
  console.log(
    `- 仓库 Runner: 总计 ${runners.length} 台 | dsh-qa 标签 ${dshQaRunners.length} 台（在线 ${onlineQaRunners.length} 台）${runnerQueryError ? ` [查询异常: ${runnerQueryError}]` : ''}`,
  )
  console.log(
    `- 门禁变量: QA_NARROW_AUDIT=${variables.QA_NARROW_AUDIT ?? '未设置'} | QA_VISUAL_BASELINE_ENFORCE=${variables.QA_VISUAL_BASELINE_ENFORCE ?? '未设置'} | QA_VISUAL_BASELINE_DIR=${baselineDir}`,
  )
  console.log(`- 当前建议阶段: ${recommendedPhase}`)

  if (opts.printPlan || recommendedPhase !== 'active_enforced') {
    console.log('\n渐进启用步骤：')
    console.log('1) 在安装了 DSH 的巡检机上获取登记 Token 并配置标签 dsh-qa：')
    console.log(`   gh api --method POST repos/${opts.repo}/actions/runners/registration-token --jq .token`)
    console.log('2) 固定基线目录并手动触发一次 update 写入初始基线：')
    console.log(`   gh variable set QA_VISUAL_BASELINE_DIR --repo ${opts.repo} --body "/var/lib/tp-audit/baseline"`)
    console.log(`   gh workflow run narrow-audit.yml --repo ${opts.repo} -f widths=1440,1024,900 -f visual_mode=update`)
    console.log('3) 开启 PR 观测模式（连续 3–5 个 PR 验证无误报）：')
    console.log(`   gh variable set QA_NARROW_AUDIT --repo ${opts.repo} --body true`)
    console.log('4) 观测稳定后开启视觉差异阻断：')
    console.log(`   gh variable set QA_VISUAL_BASELINE_ENFORCE --repo ${opts.repo} --body true`)
  }
}

main()
