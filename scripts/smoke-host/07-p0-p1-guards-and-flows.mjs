/** smoke-host 子模块：07-p0-p1-guards-and-flows.mjs（从 scripts/smoke-host.mjs 拆分，保持断言顺序与隔离不变）。 */
import { migrateLegacyScopedSettingKeys } from '../../dist/host/index.js'
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function runP0P1GuardsAndFlows(ctx) {
  const { api, artifactsDir, base, cliJson, cliRun, domain, expect, pollRun, port, scenarioRun, suite, tables, token } =
    ctx

  // P0 安全与闭环收口验证：L3 uiNonce 绕过拦截、计划授权失效暂停、DNS 私网重绑定拦截、APP 生产禁执行、乐观锁 409
  {
    // 1. 直接请求本地端口未带 uiNonce 必须被 L3 拦截，且 AI/CLI 请求 bootstrap 不返回 uiNonce
    const bypassL3 = await api('/tp/api/security/limits', {
      method: 'PATCH',
      headers: { 'x-tp-ui-nonce': '' },
      body: JSON.stringify({ dbMaxRows: 600 }),
    })
    expect(
      bypassL3.status === 403 && bypassL3.body.code === 'L3_FORBIDDEN',
      `无 uiNonce 应拦截 L3：${JSON.stringify(bypassL3.body)}`,
    )

    const bypassCred = await api('/tp/api/credentials/issue', {
      method: 'POST',
      headers: { 'x-tp-ui-nonce': 'invalid-nonce' },
      body: JSON.stringify({ kind: 'l2_onetime', action: 'test_act', targetId: 'T-1' }),
    })
    expect(
      bypassCred.status === 403 && bypassCred.body.code === 'L3_FORBIDDEN',
      `无效 uiNonce 应拦截签发凭证：${JSON.stringify(bypassCred.body)}`,
    )

    const cliBoot = await fetch(`${base}/tp/api/bootstrap`, { headers: { 'x-tp-cli': '1' } }).then((r) => r.json())
    expect(!cliBoot.uiNonce, 'CLI 请求 bootstrap 不应下发 uiNonce')

    // P0-1 (#506)：bootstrap 必须经 DSH 自身 auth()，携带 x-tp-token + 伪造浏览器头不得签发 uiNonce。
    expect(
      ctx.route.auth({ headers: { 'x-tp-token': token }, url: new URL(`${base}/tp/api/bootstrap`) }) === 'required',
      'bootstrap 在 auth() 中必须始终返回 required，禁止凭 x-tp-token 匿名放行',
    )
    const spoofedBoot = await fetch(`${base}/tp/api/bootstrap`, {
      headers: {
        'x-tp-token': token,
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'cors',
        origin: base,
        referer: `${base}/`,
      },
    }).then((r) => r.json())
    expect(
      !spoofedBoot.uiNonce,
      `携带 x-tp-token + 伪造同源头的 bootstrap 不应签发 uiNonce：${JSON.stringify(spoofedBoot)}`,
    )

    // P0-1 (#506)：仅持 runtime.json 令牌（无 uiNonce、无 CLI/AI 自报头）调用全部 L2/L3 动作必须返回 403。
    const tokenOnly = async (p, init = {}) => {
      const res = await fetch(`${base}${p}`, {
        ...init,
        headers: {
          'content-type': 'application/json',
          'x-tp-token': token,
          ...(init.headers ?? {}),
        },
      })
      return { status: res.status, body: await res.json().catch(() => ({})) }
    }
    const p0Case = await tokenOnly('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ title: 'P0-1 仅令牌测试用例子例', steps: ['s1'] }),
    })
    expect(p0Case.status === 201 && p0Case.body.item?.id, `创建测试用例子例失败：${JSON.stringify(p0Case.body)}`)
    for (const patch of [
      { reviewStage: 'approved' },
      { review: 'passed' },
      { status: 'confirmed' },
      { pendingUpdate: false },
    ]) {
      const r = await tokenOnly(`/tp/api/cases/${p0Case.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      })
      expect(
        r.status === 403 && r.body.code === 'L2_FORBIDDEN',
        `仅令牌 PATCH case ${JSON.stringify(patch)} 应 403：${r.status} ${JSON.stringify(r.body)}`,
      )
    }
    const p0CaseEdit = await tokenOnly(`/tp/api/cases/${p0Case.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'P0-1 仅令牌改标题' }),
    })
    expect(
      p0CaseEdit.status === 200 && p0CaseEdit.body.item?.humanEdited !== true,
      `仅令牌修改用例不应标记 humanEdited=true：${JSON.stringify(p0CaseEdit.body)}`,
    )
    const p0CaseBulk = await tokenOnly('/tp/api/cases/bulk', {
      method: 'PATCH',
      body: JSON.stringify({ ids: [p0Case.body.item.id], status: 'confirmed' }),
    })
    expect(
      p0CaseBulk.status === 403 && p0CaseBulk.body.code === 'L2_FORBIDDEN',
      `仅令牌批量确认用例应 403：${p0CaseBulk.status} ${JSON.stringify(p0CaseBulk.body)}`,
    )

    const p0Rule = await tokenOnly('/tp/api/business-rules', {
      method: 'POST',
      body: JSON.stringify({ title: 'P0-1 业务规则', content: '仅令牌测试' }),
    })
    expect(p0Rule.status === 201 && p0Rule.body.item?.id, `创建业务规则失败：${JSON.stringify(p0Rule.body)}`)
    const p0RuleBulk = await tokenOnly('/tp/api/business-rules/bulk', {
      method: 'PATCH',
      body: JSON.stringify({ ids: [p0Rule.body.item.id], status: 'confirmed' }),
    })
    expect(
      p0RuleBulk.status === 403 && p0RuleBulk.body.code === 'L2_FORBIDDEN',
      `仅令牌批量确认业务规则应 403：${p0RuleBulk.status} ${JSON.stringify(p0RuleBulk.body)}`,
    )
    for (const patch of [{ status: 'confirmed' }, { pendingUpdate: false }]) {
      const r = await tokenOnly(`/tp/api/business-rules/${p0Rule.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      })
      expect(
        r.status === 403 && r.body.code === 'L2_FORBIDDEN',
        `仅令牌 PATCH rule ${JSON.stringify(patch)} 应 403：${r.status} ${JSON.stringify(r.body)}`,
      )
    }

    const p0Tp = await tokenOnly('/tp/api/testpoints', {
      method: 'POST',
      body: JSON.stringify({ title: 'P0-1 测试点' }),
    })
    expect(p0Tp.status === 201 && p0Tp.body.item?.id, `创建测试点失败：${JSON.stringify(p0Tp.body)}`)
    const p0TpBulk = await tokenOnly('/tp/api/testpoints/bulk', {
      method: 'PATCH',
      body: JSON.stringify({ ids: [p0Tp.body.item.id], status: 'confirmed' }),
    })
    expect(
      p0TpBulk.status === 403 && p0TpBulk.body.code === 'L2_FORBIDDEN',
      `仅令牌批量确认测试点应 403：${p0TpBulk.status} ${JSON.stringify(p0TpBulk.body)}`,
    )
    for (const patch of [{ status: 'confirmed' }, { pendingUpdate: false }]) {
      const r = await tokenOnly(`/tp/api/testpoints/${p0Tp.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      })
      expect(
        r.status === 403 && r.body.code === 'L2_FORBIDDEN',
        `仅令牌 PATCH testpoint ${JSON.stringify(patch)} 应 403：${r.status} ${JSON.stringify(r.body)}`,
      )
    }

    const p0WebConfirm = await tokenOnly('/tp/api/webscripts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'P0-1 Web',
        source: 'await page.goto("http://127.0.0.1:4173")',
        status: 'confirmed',
      }),
    })
    expect(
      p0WebConfirm.status === 403 && p0WebConfirm.body.code === 'L2_FORBIDDEN',
      `仅令牌创建 confirmed Web 脚本应 403：${p0WebConfirm.status} ${JSON.stringify(p0WebConfirm.body)}`,
    )
    const p0WebDraft = await tokenOnly('/tp/api/webscripts', {
      method: 'POST',
      body: JSON.stringify({ name: 'P0-1 Web Draft', source: 'await page.goto("http://127.0.0.1:4173")' }),
    })
    expect(
      p0WebDraft.status === 201 && p0WebDraft.body.item?.status === 'draft',
      `仅令牌未指定 status 的 Web 脚本应默认 draft：${JSON.stringify(p0WebDraft.body)}`,
    )

    const p0AppConfirm = await tokenOnly('/tp/api/appscripts', {
      method: 'POST',
      body: JSON.stringify({ name: 'P0-1 App', source: '// ok', status: 'confirmed' }),
    })
    expect(
      p0AppConfirm.status === 403 && p0AppConfirm.body.code === 'L2_FORBIDDEN',
      `仅令牌创建 confirmed APP 脚本应 403：${p0AppConfirm.status} ${JSON.stringify(p0AppConfirm.body)}`,
    )
    const p0AppDraft = await tokenOnly('/tp/api/appscripts', {
      method: 'POST',
      body: JSON.stringify({ name: 'P0-1 App Draft', source: '// ok' }),
    })
    expect(
      p0AppDraft.status === 201 && p0AppDraft.body.item?.status === 'draft',
      `仅令牌未指定 status 的 APP 脚本应默认 draft：${JSON.stringify(p0AppDraft.body)}`,
    )

    const p0PlanCreateEnabled = await tokenOnly('/tp/api/plans', {
      method: 'POST',
      body: JSON.stringify({ name: 'P0-1 仅令牌启用计划', enabled: true }),
    })
    expect(
      p0PlanCreateEnabled.status === 403 && p0PlanCreateEnabled.body.code === 'L2_FORBIDDEN',
      `仅令牌创建 enabled 计划应 403：${p0PlanCreateEnabled.status} ${JSON.stringify(p0PlanCreateEnabled.body)}`,
    )
    const p0PerfScn = await tokenOnly('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'P0-1 压测场景',
        targetUrl: 'http://127.0.0.1:4173/health',
        vus: 1,
        durationSec: 1,
      }),
    })
    const p0PerfPlanCreateEnabled = await tokenOnly('/tp/api/perf/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: 'P0-1 仅令牌启用压测计划',
        scenarioId: p0PerfScn.body.item?.id ?? 'PERF-001',
        cron: '0 9 * * *',
        enabled: true,
      }),
    })
    expect(
      p0PerfPlanCreateEnabled.status === 403 && p0PerfPlanCreateEnabled.body.code === 'L2_FORBIDDEN',
      `仅令牌创建 enabled 压测计划应 403：${p0PerfPlanCreateEnabled.status} ${JSON.stringify(p0PerfPlanCreateEnabled.body)}`,
    )
    const p0PerfPlanDraft = await tokenOnly('/tp/api/perf/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: 'P0-1 压测草稿计划',
        scenarioId: p0PerfScn.body.item?.id ?? 'PERF-001',
        cron: '0 9 * * *',
        enabled: false,
      }),
    })
    if (p0PerfPlanDraft.status === 201 && p0PerfPlanDraft.body.item?.id) {
      const p0PerfPlanPatchEnabled = await tokenOnly(`/tp/api/perf/plans/${p0PerfPlanDraft.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: true }),
      })
      expect(
        p0PerfPlanPatchEnabled.status === 403 && p0PerfPlanPatchEnabled.body.code === 'L2_FORBIDDEN',
        `仅令牌 PATCH 启用压测计划应 403：${p0PerfPlanPatchEnabled.status} ${JSON.stringify(p0PerfPlanPatchEnabled.body)}`,
      )
    }
    const p0ProdDbPath = join(tmpdir(), `tp-p0-prod-${process.pid}.db`)
    execFileSync('sqlite3', [p0ProdDbPath, 'CREATE TABLE t (id INTEGER PRIMARY KEY);'])
    try {
      const p0ProdDb = await api('/tp/api/db/connections', {
        method: 'POST',
        body: JSON.stringify({ name: 'P0-1 生产库', kind: 'sqlite', path: p0ProdDbPath, envTag: 'prod' }),
      })
      expect(p0ProdDb.status === 201 && p0ProdDb.body.item?.id, `创建生产库连接失败：${JSON.stringify(p0ProdDb.body)}`)
      const p0ProdTables = await tokenOnly(`/tp/api/db/connections/${p0ProdDb.body.item.id}/tables`)
      expect(
        p0ProdTables.status === 403 && p0ProdTables.body.code === 'L3_FORBIDDEN',
        `仅令牌读取 prod 表清单应 403：${p0ProdTables.status} ${JSON.stringify(p0ProdTables.body)}`,
      )
      const p0ProdQuery = await tokenOnly('/tp/api/db/query', {
        method: 'POST',
        body: JSON.stringify({ connectionId: p0ProdDb.body.item.id, sql: 'SELECT 1' }),
      })
      expect(
        p0ProdQuery.status === 403 && p0ProdQuery.body.code === 'L3_FORBIDDEN',
        `仅令牌查询 prod 库应 403：${p0ProdQuery.status} ${JSON.stringify(p0ProdQuery.body)}`,
      )
      await api(`/tp/api/db/connections/${p0ProdDb.body.item.id}`, { method: 'DELETE' })
    } finally {
      rmSync(p0ProdDbPath, { force: true })
    }

    // 2. 计划授权失效自动暂停 & draft 脚本不可纳入套件
    const draftScn = await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({ name: '草稿节点流阻断', steps: [] }),
    })
    const draftSuiteBlocked = await api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({ name: '包含草稿的套件', kind: 'scenario', scenarioIds: [draftScn.body.item.id] }),
    })
    expect(
      draftSuiteBlocked.status === 422 && draftSuiteBlocked.body.code === 'SCRIPT_NOT_CONFIRMED',
      `套件纳入 draft 脚本应拦截：${JSON.stringify(draftSuiteBlocked.body)}`,
    )

    const p0Env = await api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ scope: 'api', name: 'P0计划测试环境', baseUrl: 'http://127.0.0.1:4173' }),
    })
    const p0Plan = await api('/tp/api/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: 'P0授权计划',
        suiteId: suite.body.item.id,
        environmentId: p0Env.body.item.id,
        cron: '0 9 * * 1-5',
        enabled: false,
      }),
    })
    const cliEnableBlocked = await api(`/tp/api/plans/${p0Plan.body.item.id}`, {
      method: 'PATCH',
      headers: { 'x-tp-cli': '1' },
      body: JSON.stringify({ enabled: true }),
    })
    expect(
      cliEnableBlocked.status === 403 && cliEnableBlocked.body.code === 'L2_FORBIDDEN',
      `CLI 禁止启用计划：${JSON.stringify(cliEnableBlocked.body)}`,
    )

    const p0Cred = await api('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: p0Plan.body.item.id }),
    })
    const p0Enabled = await api(`/tp/api/plans/${p0Plan.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: true, authCredentialId: p0Cred.body.credential.id }),
    })
    expect(
      p0Enabled.status === 200 && p0Enabled.body.item.enabled === true,
      `带授权凭证启用计划失败：${JSON.stringify(p0Enabled.body)}`,
    )

    // 变更环境 baseUrl 端口/地址，绑定哈希失效 -> 计划查询时自动置为 paused
    await api(`/tp/api/environments/${p0Env.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ baseUrl: 'http://localhost:4173' }),
    })
    const plansAfterDrift = await api('/tp/api/plans')
    const drifted = plansAfterDrift.body.items.find((p) => p.id === p0Plan.body.item.id)
    expect(
      drifted && drifted.enabled === false && drifted.paused === true,
      `绑定环境变更后计划应自动暂停：${JSON.stringify(drifted)}`,
    )

    // 3. DNS 私网重绑定拦截：域名白名单不得放行私网/保留 IP，必须显式 CIDR；解析失败默认 fail-closed 阻断
    const { isResolvedIpAllowed, checkTargetUrlStrict } = await import('../../dist/host/index.js')
    const domainOnlyRules = [{ kind: 'domain', pattern: 'api.internal.example' }]
    for (const badIp of ['10.0.0.1', '172.16.0.5', '192.168.1.10', '169.254.169.254', 'fe80::1', '::ffff:127.0.0.1']) {
      expect(isResolvedIpAllowed(badIp, domainOnlyRules) === false, `域名白名单不得自动放行私网/保留 IP：${badIp}`)
    }
    expect(
      isResolvedIpAllowed('10.20.30.5', [{ kind: 'cidr', pattern: '10.20.30.0/24' }]) === true,
      '显式 CIDR 白名单应放行匹配私网 IP',
    )
    expect(isResolvedIpAllowed('93.184.216.34', domainOnlyRules) === true, '域名白名单应放行公网 IP')
    const ipStrictCheck = await checkTargetUrlStrict('http://10.20.30.5:8080/health', [
      { kind: 'cidr', pattern: '10.20.30.0/24' },
    ])
    expect(ipStrictCheck.ok === true, `纯 IP 字面量 CIDR 白名单应直接放行：${JSON.stringify(ipStrictCheck)}`)
    const dnsFailClosedCheck = await checkTargetUrlStrict('https://nonexistent-rebind-guard.invalid/api', [
      { kind: 'domain', pattern: 'nonexistent-rebind-guard.invalid' },
    ])
    expect(
      dnsFailClosedCheck.ok === false && /DNS 解析失败/.test(dnsFailClosedCheck.message),
      `不可解析域名应按 fail-closed 阻断：${JSON.stringify(dnsFailClosedCheck)}`,
    )

    // 4. APP 生产标签默认禁执行 & 乐观锁 409
    const prodAppProf = await api('/tp/api/app/profiles', {
      method: 'POST',
      body: JSON.stringify({ name: '生产APP档案', packageName: 'com.prod.wallet', envTag: 'prod' }),
    })
    const appScriptP0 = await api('/tp/api/appscripts', {
      method: 'POST',
      body: JSON.stringify({ name: '生产禁止脚本', source: 'export default async function () {}' }),
    })
    const prodAppRun = await api(`/tp/api/appscripts/${appScriptP0.body.item.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ appProfileId: prodAppProf.body.item.id, appiumUrl: 'http://127.0.0.1:47999' }),
    })
    expect(
      prodAppRun.status === 403 && prodAppRun.body.code === 'APP_PROD_BLOCKED',
      `APP 生产标签应默认禁执行：${JSON.stringify(prodAppRun.body)}`,
    )

    const versionConflict = await api(`/tp/api/environments/${p0Env.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '冲突覆盖', expectedVersion: 999 }),
    })
    expect(
      versionConflict.status === 409 && versionConflict.body.code === 'VERSION_CONFLICT',
      `传入错误版本号应报 409 冲突：${JSON.stringify(versionConflict.body)}`,
    )

    // 5. 302 跳私网发包前阻断
    const redirServer = createServer((_req, rRes) => {
      rRes.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' })
      rRes.end()
    })
    await new Promise((resolve) => redirServer.listen(0, '127.0.0.1', resolve))
    try {
      const redirPort = redirServer.address().port
      const redirExec = await api('/tp/api/execute', {
        method: 'POST',
        body: JSON.stringify({ method: 'GET', url: `http://127.0.0.1:${redirPort}/jump` }),
      })
      expect(
        redirExec.status === 200 &&
          redirExec.body.run?.status === 'error' &&
          String(redirExec.body.run?.error ?? '').includes('HTTP 重定向目标'),
        `302 跳私网应在发包前阻断：${JSON.stringify(redirExec.body)}`,
      )
    } finally {
      await new Promise((resolve) => redirServer.close(resolve))
    }

    // 6. 生产 APP 永久禁定时（即使环境非 prod，存在 prod 档案即阻断）
    const prodAppSuite = await api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({ name: '生产APP套件', kind: 'app', appScriptIds: [appScriptP0.body.item.id] }),
    })
    expect(prodAppSuite.status === 201, `创建生产APP套件失败：${JSON.stringify(prodAppSuite.body)}`)
    const prodAppPlan = await api('/tp/api/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: '生产APP禁定时',
        suiteId: prodAppSuite.body.item.id,
        environmentId: p0Env.body.item.id,
        cron: '0 9 * * 1-5',
        enabled: true,
      }),
    })
    expect(
      prodAppPlan.status === 403 && prodAppPlan.body.code === 'APP_PROD_SCHEDULE_FORBIDDEN',
      `生产 APP 应永久禁定时：${JSON.stringify(prodAppPlan.body)}`,
    )

    // 6b. 存在 prod 档案时，绑定 test 档案的 APP 计划不应被误伤，绑定 prod 档案仍被阻断
    const testAppProf = await api('/tp/api/app/profiles', {
      method: 'POST',
      body: JSON.stringify({ name: '测试APP档案', packageName: 'com.test.wallet', envTag: 'test' }),
    })
    expect(testAppProf.status === 201, `创建测试APP档案失败：${JSON.stringify(testAppProf.body)}`)
    const testAppPlanDraft = await api('/tp/api/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: '测试APP计划',
        suiteId: prodAppSuite.body.item.id,
        environmentId: p0Env.body.item.id,
        appProfileId: testAppProf.body.item.id,
        cron: '0 9 * * 1-5',
        enabled: false,
      }),
    })
    expect(testAppPlanDraft.status === 201, `创建测试APP计划失败：${JSON.stringify(testAppPlanDraft.body)}`)
    const testAppCred = await api('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: testAppPlanDraft.body.item.id }),
    })
    const testAppPlanEnabled = await api(`/tp/api/plans/${testAppPlanDraft.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: true, authCredentialId: testAppCred.body.credential.id }),
    })
    expect(
      testAppPlanEnabled.status === 200 && testAppPlanEnabled.body.item.enabled === true,
      `绑定 test 档案的 APP 计划应允许启用：${JSON.stringify(testAppPlanEnabled.body)}`,
    )
    const prodProfilePlanBlocked = await api(`/tp/api/plans/${testAppPlanDraft.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        enabled: true,
        appProfileId: prodAppProf.body.item.id,
        authCredentialId: testAppCred.body.credential.id,
      }),
    })
    expect(
      prodProfilePlanBlocked.status === 403 && prodProfilePlanBlocked.body.code === 'APP_PROD_SCHEDULE_FORBIDDEN',
      `绑定 prod 档案的 APP 计划应阻断：${JSON.stringify(prodProfilePlanBlocked.body)}`,
    )

    // 7. 压测定时计划高并发强确认阈值应读取 limits.perfConfirmVus（而非硬编码 50）
    const limitsLower = await api('/tp/api/security/limits', {
      method: 'PATCH',
      body: JSON.stringify({ perfConfirmVus: 15 }),
    })
    expect(
      limitsLower.status === 200 && limitsLower.body.globalLimits?.perfConfirmVus === 15,
      `更新 perfConfirmVus 失败：${JSON.stringify(limitsLower.body)}`,
    )
    const perfScn20 = await api('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '动态阈值20VU压测',
        url: `http://127.0.0.1:${port}/tp/api/health`,
        method: 'GET',
        vus: 20,
        durationSec: 5,
      }),
    })
    expect(perfScn20.status === 201, `创建压测场景失败：${JSON.stringify(perfScn20.body)}`)
    const perfPlanDraft = await api('/tp/api/perf/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: '动态阈值压测计划',
        scenarioId: perfScn20.body.item.id,
        cron: '0 9 * * 1-5',
        enabled: false,
      }),
    })
    expect(perfPlanDraft.status === 201, `创建压测计划草稿失败：${JSON.stringify(perfPlanDraft.body)}`)
    const perfPlanAuth = await api('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l2_plan_auth', action: 'perf_plan_enable', targetId: perfPlanDraft.body.item.id }),
    })
    const perfPlanNeedConfirm = await api(`/tp/api/perf/plans/${perfPlanDraft.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: true, authCredentialId: perfPlanAuth.body.credential.id }),
    })
    expect(
      perfPlanNeedConfirm.status === 403 && perfPlanNeedConfirm.body.code === 'L2_CREDENTIAL_REQUIRED',
      `scenario.vus(20) > perfConfirmVus(15) 启用计划应要求强确认凭证：${JSON.stringify(perfPlanNeedConfirm.body)}`,
    )
    await api('/tp/api/security/limits', {
      method: 'PATCH',
      body: JSON.stringify({ perfConfirmVus: 50 }),
    })

    // 8. #348 完整 CLI-first 端到端回归（零配置跨目录 shim / stdin / fields / batch追踪 / 领域命令 / 脱敏错误）
    const cliHelpRes = await cliRun(['help'])
    expect(
      cliHelpRes.code === 0 && cliHelpRes.stdout.includes('tp update <resource> --id <id>'),
      `CLI help 应包含 update 用法：${cliHelpRes.stdout}`,
    )
    const cliModDraft = await cliJson(['draft', 'modules', '--data', JSON.stringify({ name: 'CLI烟测模块' })])
    expect(cliModDraft.ok === true && cliModDraft.item?.id, `CLI draft modules 失败：${JSON.stringify(cliModDraft)}`)
    const cliModQuery = await cliJson(['query', 'modules'])
    expect(
      cliModQuery.ok === true &&
        cliModQuery.items?.some((m) => m.id === cliModDraft.item.id && m.name === 'CLI烟测模块'),
      `CLI query modules 失败：${JSON.stringify(cliModQuery)}`,
    )
    const cliModById = await cliJson(['query', 'modules', '--id', cliModDraft.item.id])
    expect(
      cliModById.ok === true && cliModById.item?.id === cliModDraft.item.id && cliModById.item?.name === 'CLI烟测模块',
      `CLI query modules --id 降级查找失败：${JSON.stringify(cliModById)}`,
    )
    const cliModMissing = await cliRun(['query', 'modules', '--id', 'MOD-999999'])
    expect(
      cliModMissing.code !== 0 &&
        cliModMissing.stderr.includes('NOT_FOUND') &&
        !cliModMissing.stderr.includes('无此路由'),
      `CLI query 不存在 ID 应返回清晰 NOT_FOUND 而非无此路由：${cliModMissing.stderr}`,
    )
    const cliModUpdate = await cliJson([
      'update',
      'modules',
      '--id',
      cliModDraft.item.id,
      '--data',
      JSON.stringify({ name: 'CLI烟测模块-已更新' }),
    ])
    expect(
      cliModUpdate.ok === true && cliModUpdate.item?.name === 'CLI烟测模块-已更新',
      `CLI update modules 失败：${JSON.stringify(cliModUpdate)}`,
    )
    const cliSpecs = await cliJson(['query', 'case-specs'])
    expect(
      cliSpecs.ok === true && Array.isArray(cliSpecs.items),
      `CLI query case-specs 失败：${JSON.stringify(cliSpecs)}`,
    )
    const cliWebDraft = await cliJson(['draft', 'web', '--stdin'], {
      stdin: JSON.stringify({ name: 'CLI脚本草稿', source: 'export default async function () {}' }),
    })
    expect(cliWebDraft.ok === true && cliWebDraft.item?.id, `CLI draft web 失败：${JSON.stringify(cliWebDraft)}`)
    const cliWebUpdate = await cliJson(['update', 'web', '--id', cliWebDraft.item.id, '--stdin'], {
      stdin: JSON.stringify({ name: 'CLI脚本草稿-已更新' }),
    })
    expect(
      cliWebUpdate.ok === true && cliWebUpdate.item?.name === 'CLI脚本草稿-已更新',
      `CLI update web 失败：${JSON.stringify(cliWebUpdate)}`,
    )

    // 批次追踪与审计闭环（x-tp-batch-id + x-tp-skill -> AiWriteBatch.targetIds + ai/generations + audit-logs）
    const cliBatch = await cliJson([
      'batch',
      'create',
      '--skill',
      'requirement-design',
      '--object-type',
      'case',
      '--count',
      '1',
    ])
    expect(cliBatch.ok === true && cliBatch.batch?.id, `CLI batch create 失败：${JSON.stringify(cliBatch)}`)
    const cliBatchCase = await cliJson(
      ['draft', 'cases', '--batch', cliBatch.batch.id, '--skill', 'requirement-design', '--stdin'],
      {
        stdin: JSON.stringify([{ title: '验证CLI批次追踪用例', steps: ['执行步骤'] }]),
      },
    )
    const trackedCaseId = cliBatchCase.items?.[0]?.id
    expect(Boolean(trackedCaseId), `CLI 批次写用例失败：${JSON.stringify(cliBatchCase)}`)
    const cliBatchList = await cliJson(['batch', 'list'])
    const trackedBatch = cliBatchList.items?.find((b) => b.id === cliBatch.batch.id)
    expect(
      trackedBatch && trackedBatch.targetIds?.includes(trackedCaseId),
      `x-tp-batch-id 未自动追加到 AiWriteBatch.targetIds：${JSON.stringify(trackedBatch)}`,
    )
    const cliAuditAi = await cliJson(['audit', 'list', '--actor', 'ai'])
    expect(
      cliAuditAi.ok === true && cliAuditAi.items?.some((a) => a.actor === 'ai'),
      `CLI audit list --actor ai 异常：${JSON.stringify(cliAuditAi)}`,
    )
    const firstAuditId = cliAuditAi.items[0].id
    const cliAuditById = await cliJson(['query', 'audit', '--id', firstAuditId])
    expect(
      cliAuditById.ok === true && cliAuditById.item?.id === firstAuditId,
      `CLI query audit --id 应提取单条记录：${JSON.stringify(cliAuditById)}`,
    )

    // 领域命令实测：overview / source overview / db connections / db schema / db sql --stdin / db snippet-save / app devices / defect dedup / compact vs pretty
    const cliOv = await cliJson(['overview'])
    expect(cliOv.ok === true && cliOv.counts?.docs >= 1, `CLI overview 失败：${JSON.stringify(cliOv)}`)
    const cliSrc = await cliJson(['source', 'overview'])
    expect(cliSrc.ok === true, `CLI source overview 失败：${JSON.stringify(cliSrc)}`)
    const cliDbForbid = await cliRun(['draft', 'db', '--stdin'], {
      stdin: JSON.stringify({ name: 'CLI禁建库', kind: 'sqlite', path: '/tmp/nope.db' }),
    })
    expect(
      cliDbForbid.code !== 0 && cliDbForbid.stderr.includes('L3_FORBIDDEN'),
      `CLI 建库应被 L3 拦截：${cliDbForbid.stderr}`,
    )
    const cliDemoDbPath = join(artifactsDir, 'cli-smoke.sqlite')
    execFileSync('sqlite3', [
      cliDemoDbPath,
      'CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT); INSERT INTO items VALUES (1, "hello");',
    ])
    const createdCliDb = await api('/tp/api/db/connections', {
      method: 'POST',
      body: JSON.stringify({ name: 'CLI烟测库', kind: 'sqlite', path: cliDemoDbPath }),
    })
    expect(
      createdCliDb.status === 201 && createdCliDb.body.item?.id,
      `创建 CLI 烟测库失败：${JSON.stringify(createdCliDb.body)}`,
    )
    const cliDbConns = await cliJson(['db', 'connections'])
    expect(
      cliDbConns.ok === true && cliDbConns.items?.some((c) => c.id === createdCliDb.body.item.id),
      `CLI db connections 失败：${JSON.stringify(cliDbConns)}`,
    )
    const firstDbId = createdCliDb.body.item.id
    const cliDbSchema = await cliJson(['db', 'schema', firstDbId])
    expect(
      cliDbSchema.ok === true &&
        Array.isArray(cliDbSchema.tables) &&
        cliDbSchema.tables.some((t) => t.name === 'items'),
      `CLI db schema 失败：${JSON.stringify(cliDbSchema)}`,
    )
    const cliDbSql = await cliJson(['db', 'sql', firstDbId, '--stdin'], { stdin: 'SELECT id, title FROM items' })
    expect(
      cliDbSql.ok === true &&
        Array.isArray(cliDbSql.rows) &&
        cliDbSql.rows.length === 1 &&
        cliDbSql.rows[0].title === 'hello',
      `CLI db sql --stdin 失败：${JSON.stringify(cliDbSql)}`,
    )
    const cliSnippet = await cliJson(['db', 'snippet-save', '--stdin'], {
      stdin: JSON.stringify({ name: 'CLI模板', sql: 'SELECT id, title FROM items', connectionId: firstDbId }),
    })
    expect(cliSnippet.ok === true && cliSnippet.item?.id, `CLI db snippet-save 失败：${JSON.stringify(cliSnippet)}`)
    await api(`/tp/api/sqlsnippets/${cliSnippet.item.id}`, { method: 'DELETE' })
    await api(`/tp/api/db/connections/${firstDbId}`, { method: 'DELETE' })
    const cliDevices = await cliJson(['app', 'devices'])
    expect(
      cliDevices.ok === true && Array.isArray(cliDevices.items),
      `CLI app devices 失败：${JSON.stringify(cliDevices)}`,
    )
    const cliDedup = await cliJson(['defect', 'dedup', '--stdin'], { stdin: JSON.stringify({ title: '人工登记缺陷' }) })
    expect(
      cliDedup.ok === true && Array.isArray(cliDedup.matchedOpen) && cliDedup.matchedOpen.length >= 1,
      `CLI defect dedup 失败：${JSON.stringify(cliDedup)}`,
    )
    const compactOut = await cliRun(['overview'])
    const prettyOut = await cliRun(['overview', '--pretty'])
    expect(
      !compactOut.stdout.trim().includes('\n') && prettyOut.stdout.trim().includes('\n'),
      '默认输出应为单行紧凑 JSON，--pretty 应为多行缩进 JSON',
    )

    console.log(
      '- P0 security closure: uiNonce origin guard, 302 pre-send block, plan auth auto-pause, DNS private rebind block, APP prod block/no-schedule, perfConfirmVus dynamic threshold, CLI-first full suite & optimistic lock ok',
    )

    // 回归（旧键兼容）：上一版落盘的 security:<id> / app_profile:<id>:<profileId> 必须仍可读取、参与安全判定，
    // 并可通过一次性迁移收敛到带连字符的新命名空间键（旧键删除、新键继续生效）。
    {
      const legacyProject = 'ws-legacy-key'
      const legacyHeaders = {
        'x-tp-workspace': legacyProject,
        'x-tp-workspace-name': encodeURIComponent('旧键兼容工作区'),
      }
      const settingsTbl = tables.get('settings')
      expect(Boolean(settingsTbl), 'settings 表应已初始化')
      const legacySecKey = `security:${legacyProject}`
      const legacyNowIso = new Date().toISOString()
      settingsTbl.set(legacySecKey, {
        key: legacySecKey,
        value: {
          allowlist: [
            {
              id: 'AL-LEGACY-1',
              projectId: legacyProject,
              kind: 'domain',
              pattern: 'legacy.example.com',
              note: '旧键白名单',
              allowSlash16Confirmed: false,
              createdAt: legacyNowIso,
              updatedAt: legacyNowIso,
            },
          ],
          aiEgress: { docsAndText: true, redactedLogs: true, sqlResults: true, screenshotsAndTraces: false },
          customRedactRules: [],
        },
      })
      const legacySecurity = await api('/tp/api/security/config', { headers: legacyHeaders })
      expect(
        legacySecurity.status === 200 &&
          legacySecurity.body.workspaceSecurity?.aiEgress?.sqlResults === true &&
          legacySecurity.body.workspaceSecurity?.allowlist?.some((entry) => entry.pattern === 'legacy.example.com'),
        `旧键 security:<id> 应仍能读取工作区安全配置：${JSON.stringify(legacySecurity.body).slice(0, 300)}`,
      )
      const legacyProfileId = 'APROF-LEGACY-1'
      const legacyNow = new Date().toISOString()
      const legacyProfileKey = `app_profile:${legacyProject}:${legacyProfileId}`
      settingsTbl.set(legacyProfileKey, {
        key: legacyProfileKey,
        value: {
          id: legacyProfileId,
          projectId: legacyProject,
          name: '旧键生产应用档案',
          envTag: 'prod',
          apkPath: '',
          packageName: 'com.legacy.wallet',
          launchActivity: '',
          accountVars: {},
          createdAt: legacyNow,
          updatedAt: legacyNow,
        },
      })
      const legacyProfiles = await api('/tp/api/app/profiles', { headers: legacyHeaders })
      expect(
        legacyProfiles.status === 200 && legacyProfiles.body.items?.some((item) => item.id === legacyProfileId),
        `旧键 app_profile:<id>:<profileId> 应仍能读取 APP 档案：${JSON.stringify(legacyProfiles.body).slice(0, 300)}`,
      )
      const legacyScript = await api('/tp/api/appscripts', {
        method: 'POST',
        headers: legacyHeaders,
        body: JSON.stringify({ name: '旧键档案脚本', source: 'export default async function () {}' }),
      })
      const legacySuite = await api('/tp/api/suites', {
        method: 'POST',
        headers: legacyHeaders,
        body: JSON.stringify({ name: '旧键生产档案套件', kind: 'app', appScriptIds: [legacyScript.body.item?.id] }),
      })
      const legacyEnv = await api('/tp/api/environments', {
        method: 'POST',
        headers: legacyHeaders,
        body: JSON.stringify({ name: '旧键兼容环境', baseUrl: base }),
      })
      const legacyPlan = await api('/tp/api/plans', {
        method: 'POST',
        headers: legacyHeaders,
        body: JSON.stringify({
          name: '旧键生产档案计划',
          suiteId: legacySuite.body.item?.id,
          environmentId: legacyEnv.body.item?.id,
          appProfileId: legacyProfileId,
          cron: '0 9 * * 1-5',
          enabled: false,
        }),
      })
      expect(
        legacyScript.status === 201 &&
          legacySuite.status === 201 &&
          legacyEnv.status === 201 &&
          legacyPlan.status === 201,
        `旧键兼容测试夹具创建失败：${[legacyScript.status, legacySuite.status, legacyEnv.status, legacyPlan.status].join('/')}`,
      )
      const legacyCred = await api('/tp/api/credentials/issue', {
        method: 'POST',
        headers: legacyHeaders,
        body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: legacyPlan.body.item.id }),
      })
      const legacyPlanEnable = await api(`/tp/api/plans/${legacyPlan.body.item.id}`, {
        method: 'PATCH',
        headers: legacyHeaders,
        body: JSON.stringify({
          enabled: true,
          appProfileId: legacyProfileId,
          authCredentialId: legacyCred.body.credential?.id,
        }),
      })
      expect(
        legacyPlanEnable.status === 403 && legacyPlanEnable.body.code === 'APP_PROD_SCHEDULE_FORBIDDEN',
        `旧键 prod APP 档案仍应阻止启用定时计划：${legacyPlanEnable.status} ${JSON.stringify(legacyPlanEnable.body).slice(0, 200)}`,
      )
      const migrated = await migrateLegacyScopedSettingKeys(domain)
      const settingsAfterMigration = tables.get('settings')
      expect(
        migrated === 2 &&
          !settingsAfterMigration.has(legacySecKey) &&
          settingsAfterMigration.has(`security-${legacyProject}`) &&
          !settingsAfterMigration.has(legacyProfileKey) &&
          settingsAfterMigration.has(`app_profile-${legacyProject}-${legacyProfileId}`),
        `旧键迁移数量/键名不符：migrated=${migrated} keys=${JSON.stringify([...settingsAfterMigration.keys()].filter((key) => key.includes('legacy')))}`,
      )
      const migratedSecurity = await api('/tp/api/security/config', { headers: legacyHeaders })
      const migratedProfiles = await api('/tp/api/app/profiles', { headers: legacyHeaders })
      expect(
        migratedSecurity.body.workspaceSecurity?.aiEgress?.sqlResults === true &&
          migratedProfiles.body.items?.some((item) => item.id === legacyProfileId),
        '旧键迁移后安全配置与 APP 档案应继续可读',
      )
      console.log('- legacy scoped settings: security:/app_profile: fallback + migration + prod schedule guard ok')
    }

    // P1-1: 跨模块关联、逐层待更新阻断与传播、父子批次运行与套件重试标偶发、草稿试跑隔离、归因人工覆写实时重算聚合
    {
      const p1Doc = await api('/tp/api/docs', {
        method: 'POST',
        body: JSON.stringify({ title: 'P1-1需求文档', content: '初始需求内容' }),
      })
      expect(p1Doc.status === 201, `创建P1文档失败：${JSON.stringify(p1Doc.body)}`)
      await api(`/tp/api/docs/${p1Doc.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmed' }),
      })
      const p1Mod = await api('/tp/api/function-modules', {
        method: 'POST',
        body: JSON.stringify({ name: 'P1-1模块' }),
      })
      const p1Rule = await api('/tp/api/business-rules', {
        method: 'POST',
        body: JSON.stringify({
          moduleId: p1Mod.body.item.id,
          title: 'P1-1业务规则',
          content: '规则正文',
          status: 'confirmed',
        }),
      })
      const p1Tp = await api('/tp/api/testpoints', {
        method: 'POST',
        body: JSON.stringify({
          docId: p1Doc.body.item.id,
          moduleId: p1Mod.body.item.id,
          title: 'P1-1测试点',
          category: 'functional',
          priority: 'P0',
          description: '测试点说明',
        }),
      })
      await api(`/tp/api/testpoints/${p1Tp.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmed' }),
      })
      const p1Case = await api('/tp/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          moduleId: p1Mod.body.item.id,
          testPointId: p1Tp.body.item.id,
          title: 'P1-1主流程用例',
          steps: ['步骤1'],
        }),
      })
      expect(p1Case.status === 201, `创建P1用例失败：${JSON.stringify(p1Case.body)}`)
      // 评审通过该用例并关联一个已确认节点流
      await api(`/tp/api/cases/${p1Case.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmed', review: 'passed', reviewStage: 'approved' }),
      })
      const p1ScnConfirmed = await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({ name: 'P1-1已确认节点流', steps: [] }),
      })
      expect(p1ScnConfirmed.body.item?.id, `创建P1节点流失败：${JSON.stringify(p1ScnConfirmed.body)}`)
      await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmed' }),
      })
      const linkedRes = await api(`/tp/api/cases/${p1Case.body.item.id}/link-scripts`, {
        method: 'POST',
        body: JSON.stringify({ scenarioIds: [p1ScnConfirmed.body.item.id] }),
      })
      expect(linkedRes.status === 200, `关联已确认脚本失败：${JSON.stringify(linkedRes.body)}`)

      // 1) 修订已确认文档 -> 自动传播 pendingUpdate -> 阻断新用例创建与 AI 预评审
      const docRevised = await api(`/tp/api/docs/${p1Doc.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: '修订后的需求内容 v2' }),
      })
      expect(
        docRevised.status === 200 &&
          docRevised.body.propagated?.testPoints >= 1 &&
          docRevised.body.propagated?.rules >= 1 &&
          docRevised.body.propagated?.cases >= 1,
        `修订已确认文档应自动传播 pendingUpdate：${JSON.stringify(docRevised.body)}`,
      )
      const blockedNewCase = await api('/tp/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          moduleId: p1Mod.body.item.id,
          testPointId: p1Tp.body.item.id,
          title: '应被待更新阻断的用例',
          steps: ['s1'],
        }),
      })
      expect(
        blockedNewCase.status === 409 && blockedNewCase.body.code === 'PENDING_UPDATE_BLOCKED',
        `待更新测试点/规则应阻断新建用例：${JSON.stringify(blockedNewCase.body)}`,
      )
      const blockedPreReview = await api(`/tp/api/cases/${p1Case.body.item.id}/submit-review`, { method: 'POST' })
      expect(
        blockedPreReview.status === 409 && blockedPreReview.body.code === 'PENDING_UPDATE_BLOCKED',
        `待更新规则/测试点应阻断 AI 预评审：${JSON.stringify(blockedPreReview.body)}`,
      )

      // 无 L2 凭证清除待更新应被拦截；AI PATCH 不得自动清除 pendingUpdate
      const clearRuleNoCred = await api(`/tp/api/business-rules/${p1Rule.body.item.id}/confirm-no-update`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      expect(clearRuleNoCred.status === 403, `无凭证清除规则待更新应 403：${JSON.stringify(clearRuleNoCred.body)}`)
      const aiPatchRule = await api(`/tp/api/business-rules/${p1Rule.body.item.id}`, {
        method: 'PATCH',
        headers: { 'x-tp-actor': 'ai' },
        body: JSON.stringify({ title: 'AI尝试编辑清除待更新' }),
      })
      expect(
        aiPatchRule.status === 200 && aiPatchRule.body.item.pendingUpdate === true,
        `AI PATCH 不得自动清除 pendingUpdate：${JSON.stringify(aiPatchRule.body)}`,
      )
      const aiExplicitClearRule = await api(`/tp/api/business-rules/${p1Rule.body.item.id}`, {
        method: 'PATCH',
        headers: { 'x-tp-actor': 'ai' },
        body: JSON.stringify({ pendingUpdate: false, status: 'confirmed' }),
      })
      expect(
        aiExplicitClearRule.status === 403,
        `AI PATCH 显式清除规则待更新或确认应 403：${JSON.stringify(aiExplicitClearRule.body)}`,
      )
      const aiExplicitApproveCase = await api(`/tp/api/cases/${p1Case.body.item.id}`, {
        method: 'PATCH',
        headers: { 'x-tp-actor': 'ai' },
        body: JSON.stringify({ reviewStage: 'approved', pendingUpdate: false }),
      })
      expect(
        aiExplicitApproveCase.status === 403,
        `AI PATCH 显式终审通过用例或清除待更新应 403：${JSON.stringify(aiExplicitApproveCase.body)}`,
      )

      // L2 清除规则与测试点待更新标记 -> 放行新建用例与提交评审
      const credRuleClear = await api('/tp/api/credentials/issue', {
        method: 'POST',
        body: JSON.stringify({ kind: 'l2_onetime', action: 'rule_confirm_no_update', targetId: p1Rule.body.item.id }),
      })
      const clearRule = await api(`/tp/api/business-rules/${p1Rule.body.item.id}/confirm-no-update`, {
        method: 'POST',
        body: JSON.stringify({ credentialId: credRuleClear.body.credential.id }),
      })
      expect(
        clearRule.status === 200 && clearRule.body.item.pendingUpdate === false,
        `清除规则待更新失败：${JSON.stringify(clearRule.body)}`,
      )
      const credTpClear = await api('/tp/api/credentials/issue', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'l2_onetime',
          action: 'testpoint_confirm_no_update',
          targetId: p1Tp.body.item.id,
        }),
      })
      const clearTp = await api(`/tp/api/testpoints/${p1Tp.body.item.id}/confirm-no-update`, {
        method: 'POST',
        body: JSON.stringify({ credentialId: credTpClear.body.credential.id }),
      })
      expect(
        clearTp.status === 200 && clearTp.body.item.pendingUpdate === false,
        `清除测试点待更新失败：${JSON.stringify(clearTp.body)}`,
      )
      const unblockedCase = await api('/tp/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          moduleId: p1Mod.body.item.id,
          testPointId: p1Tp.body.item.id,
          title: '清除待更新后放行用例',
          steps: ['s1'],
        }),
      })
      expect(unblockedCase.status === 201, `清除待更新后应放行新建用例：${JSON.stringify(unblockedCase.body)}`)

      // 用例修订退回草稿 -> upstream_warning；复审通过 -> pending_sync；废弃 -> upstream_deprecated；恢复草稿 -> upstream_warning
      const demoted = await api(`/tp/api/cases/${p1Case.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'P1-1主流程用例-修订版' }),
      })
      expect(
        demoted.status === 200 &&
          demoted.body.item.status === 'draft' &&
          demoted.body.item.lastApprovedSnapshot?.title === 'P1-1主流程用例',
        `用例修订应退回草稿并保留快照：${JSON.stringify(demoted.body)}`,
      )
      const scnAfterDemote = await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`)
      expect(
        scnAfterDemote.body.item.syncStatus === 'upstream_warning',
        `用例修订应标关联脚本 upstream_warning：${JSON.stringify(scnAfterDemote.body)}`,
      )

      const reApproved = await api(`/tp/api/cases/${p1Case.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ review: 'passed', reviewStage: 'approved' }),
      })
      expect(
        reApproved.status === 200 && reApproved.body.item.lastApprovedSnapshot?.title === 'P1-1主流程用例-修订版',
        `复审通过应更新快照：${JSON.stringify(reApproved.body)}`,
      )
      const scnAfterReApprove = await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`)
      expect(
        scnAfterReApprove.body.item.syncStatus === 'pending_sync',
        `复审通过应标关联脚本 pending_sync：${JSON.stringify(scnAfterReApprove.body)}`,
      )

      await api(`/tp/api/cases/${p1Case.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ reviewStage: 'deprecated' }),
      })
      const scnAfterDep = await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`)
      expect(
        scnAfterDep.body.item.syncStatus === 'upstream_deprecated',
        `用例废弃应标关联脚本 upstream_deprecated：${JSON.stringify(scnAfterDep.body)}`,
      )

      await api(`/tp/api/cases/${p1Case.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ reviewStage: 'draft', status: 'draft' }),
      })
      const scnAfterRestore = await api(`/tp/api/scenarios/${p1ScnConfirmed.body.item.id}`)
      expect(
        scnAfterRestore.body.item.syncStatus === 'upstream_warning',
        `用例恢复草稿应还原脚本为 upstream_warning：${JSON.stringify(scnAfterRestore.body)}`,
      )

      // 2) 草稿脚本凭 L2 一次性凭证试跑（isTrialRun: true）且不计入聚合状态
      const draftOnlyScn = await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({ name: 'P1-1草稿试跑节点流', steps: [] }),
      })
      const trialNeedCred = await api(`/tp/api/scenarios/${draftOnlyScn.body.item.id}/execute`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: p0Env.body.item.id, trialRun: true }),
      })
      expect(
        trialNeedCred.status === 403 && trialNeedCred.body.code === 'L2_CREDENTIAL_REQUIRED',
        `草稿试跑缺凭证应 403：${JSON.stringify(trialNeedCred.body)}`,
      )
      const trialCred = await api('/tp/api/credentials/issue', {
        method: 'POST',
        body: JSON.stringify({ kind: 'l2_onetime', action: 'draft_trial_run', targetId: draftOnlyScn.body.item.id }),
      })
      const trialRunRes = await api(`/tp/api/scenarios/${draftOnlyScn.body.item.id}/execute`, {
        method: 'POST',
        body: JSON.stringify({
          environmentId: p0Env.body.item.id,
          trialRun: true,
          credentialId: trialCred.body.credential.id,
        }),
      })
      expect(
        trialRunRes.status === 200 && trialRunRes.body.run?.isTrialRun === true,
        `草稿试跑应标记 isTrialRun=true：${JSON.stringify(trialRunRes.body)}`,
      )
      const trialCase = await api('/tp/api/cases', {
        method: 'POST',
        body: JSON.stringify({ moduleId: p1Mod.body.item.id, title: '仅关联草稿脚本用例', steps: ['s1'] }),
      })
      await api(`/tp/api/cases/${trialCase.body.item.id}/link-scripts`, {
        method: 'POST',
        body: JSON.stringify({ scenarioIds: [draftOnlyScn.body.item.id] }),
      })
      const trialAgg = await api(`/tp/api/cases/${trialCase.body.item.id}/aggregated-status`)
      expect(
        trialAgg.status === 200 && trialAgg.body.aggregatedStatus === 'unlinked',
        `草稿试跑不得计入用例聚合状态：${JSON.stringify(trialAgg.body)}`,
      )

      // 3) 套件自动重试（0-3 次）通过标 flaky=true 与父子批次运行；4) 归因人工覆写实时重算聚合
      let flakyHitCount = 0
      let alwaysFail = false
      const flakyServer = createServer((_req, fRes) => {
        flakyHitCount += 1
        if (alwaysFail || flakyHitCount === 1) {
          fRes.writeHead(500, { 'content-type': 'application/json' })
          fRes.end(JSON.stringify({ ok: false, attempt: flakyHitCount }))
        } else {
          fRes.writeHead(200, { 'content-type': 'application/json' })
          fRes.end(JSON.stringify({ ok: true, attempt: flakyHitCount }))
        }
      })
      await new Promise((resolve) => flakyServer.listen(0, '127.0.0.1', resolve))
      try {
        const flakyPort = flakyServer.address().port
        const flakyEnv = await api('/tp/api/environments', {
          method: 'POST',
          body: JSON.stringify({ scope: 'api', name: 'P1-1抖动环境', baseUrl: `http://127.0.0.1:${flakyPort}` }),
        })
        const flakyApi = await api('/tp/api/interfaces', {
          method: 'POST',
          body: JSON.stringify({
            name: '抖动接口',
            method: 'GET',
            path: '/flaky',
            assertions: [{ type: 'status', expected: 200 }],
          }),
        })
        const flakyScn = await api('/tp/api/scenarios', {
          method: 'POST',
          body: JSON.stringify({
            name: 'P1-1抖动节点流',
            steps: [
              {
                name: '调用抖动接口',
                kind: 'request',
                interfaceId: flakyApi.body.item.id,
                assertions: [{ type: 'status', expected: 200 }],
              },
            ],
          }),
        })
        await api(`/tp/api/scenarios/${flakyScn.body.item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
        const flakySuite = await api('/tp/api/suites', {
          method: 'POST',
          body: JSON.stringify({
            name: 'P1-1重试套件',
            kind: 'scenario',
            scenarioIds: [flakyScn.body.item.id],
            retryCount: 2,
          }),
        })
        expect(
          flakySuite.status === 201 && flakySuite.body.item.retryCount === 2,
          `创建重试套件失败：${JSON.stringify(flakySuite.body)}`,
        )
        const suiteRunFlaky = await api(`/tp/api/suites/${flakySuite.body.item.id}/run`, {
          method: 'POST',
          body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
        })
        expect(
          suiteRunFlaky.status === 200 &&
            suiteRunFlaky.body.batchRun?.kind === 'suite' &&
            suiteRunFlaky.body.batchRun?.status === 'passed' &&
            suiteRunFlaky.body.batchRun?.childRunIds?.length === 2 &&
            suiteRunFlaky.body.results?.[0]?.status === 'passed' &&
            suiteRunFlaky.body.results?.[0]?.flaky === true &&
            suiteRunFlaky.body.results?.[0]?.retryCount === 1,
          `套件重试通过应产出父批次并标 flaky=true：${JSON.stringify(suiteRunFlaky.body)}`,
        )
        const flakyChildRun = await api(`/tp/api/runs/${suiteRunFlaky.body.results[0].runId}`)
        expect(
          flakyChildRun.body.item?.parentBatchId === suiteRunFlaky.body.batchRun.id &&
            flakyChildRun.body.item?.flaky === true,
          `子运行应回填 parentBatchId 与 flaky：${JSON.stringify(flakyChildRun.body)}`,
        )

        // 4) 归因人工覆写实时重算聚合：制造一次正式失败运行 -> 聚合=failed -> 人工覆写 env_or_flaky -> 聚合立即变为 incomplete
        const triageCase = await api('/tp/api/cases', {
          method: 'POST',
          body: JSON.stringify({ moduleId: p1Mod.body.item.id, title: 'P1-1归因覆写用例', steps: ['s1'] }),
        })
        await api(`/tp/api/cases/${triageCase.body.item.id}/link-scripts`, {
          method: 'POST',
          body: JSON.stringify({ scenarioIds: [flakyScn.body.item.id] }),
        })
        alwaysFail = true
        const failRunRes = await api(`/tp/api/scenarios/${flakyScn.body.item.id}/execute`, {
          method: 'POST',
          body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
        })
        expect(
          failRunRes.status === 200 && failRunRes.body.run?.status === 'failed',
          `预期正式运行失败：${JSON.stringify(failRunRes.body)}`,
        )
        const aggBeforeOverride = await api(`/tp/api/cases/${triageCase.body.item.id}/aggregated-status`)
        expect(
          aggBeforeOverride.body.aggregatedStatus === 'failed',
          `正式运行失败后聚合应为 failed：${JSON.stringify(aggBeforeOverride.body)}`,
        )

        const overrideRes = await api(`/tp/api/runs/${failRunRes.body.run.id}/triage`, {
          method: 'PATCH',
          body: JSON.stringify({ conclusion: 'env_or_flaky', note: '测试环境网络抖动' }),
        })
        expect(
          overrideRes.status === 200 &&
            overrideRes.body.item?.triageConclusion === 'env_or_flaky' &&
            overrideRes.body.recomputedCases?.some(
              (c) => c.caseId === triageCase.body.item.id && c.aggregatedStatus === 'incomplete',
            ),
          `归因覆写为 env_or_flaky 后应立即重算聚合为 incomplete：${JSON.stringify(overrideRes.body)}`,
        )
        const aggAfterOverride = await api(`/tp/api/cases/${triageCase.body.item.id}/aggregated-status`)
        expect(
          aggAfterOverride.body.aggregatedStatus === 'incomplete',
          `覆写后查询聚合状态应为 incomplete：${JSON.stringify(aggAfterOverride.body)}`,
        )
      } finally {
        await new Promise((resolve) => flakyServer.close(resolve))
      }

      console.log(
        '- P1-1 closure: pendingUpdate propagation/blocking/clear, case syncStatus lifecycle, draft trialRun exclusion, suite retry flaky & batchRun, triage override live recompute ok',
      )
    }

    // P1-2: 统一鉴权（Bearer / API-Key / Login Fixture）、默认只读 DB 连接绑定、节点流 condition/loop/db_assert 与数据驱动后台异步执行
    {
      const seenAuthHeaders = []
      let loopHits = 0
      let skipHits = 0
      const p12Server = createServer((sReq, sRes) => {
        if (sReq.url === '/echo-auth') {
          seenAuthHeaders.push({
            authorization: sReq.headers.authorization ?? null,
            customKey: sReq.headers['x-custom-key'] ?? null,
          })
          sRes.writeHead(200, { 'content-type': 'application/json' })
          sRes.end(JSON.stringify({ ok: true, token: 'login-tok-999' }))
          return
        }
        if (sReq.url === '/loop-hit') {
          loopHits += 1
          sRes.writeHead(200, { 'content-type': 'application/json' })
          sRes.end(JSON.stringify({ ok: true, count: loopHits }))
          return
        }
        if (sReq.url === '/should-skip') {
          skipHits += 1
          sRes.writeHead(200, { 'content-type': 'application/json' })
          sRes.end(JSON.stringify({ ok: true }))
          return
        }
        sRes.writeHead(200, { 'content-type': 'application/json' })
        sRes.end(JSON.stringify({ ok: true }))
      })
      await new Promise((resolve) => p12Server.listen(0, '127.0.0.1', resolve))
      try {
        const p12Port = p12Server.address().port
        const echoApi = await api('/tp/api/interfaces', {
          method: 'POST',
          body: JSON.stringify({ name: 'P1-2回显鉴权', method: 'GET', path: '/echo-auth' }),
        })
        const loopApi = await api('/tp/api/interfaces', {
          method: 'POST',
          body: JSON.stringify({ name: 'P1-2循环接口', method: 'GET', path: '/loop-hit' }),
        })
        const skipApi = await api('/tp/api/interfaces', {
          method: 'POST',
          body: JSON.stringify({ name: 'P1-2跳过接口', method: 'GET', path: '/should-skip' }),
        })

        // 1) Bearer 统一鉴权 + 默认只读 DB 连接绑定
        const p12DbPath = join(tmpdir(), `tp-p12-${Date.now()}.sqlite`)
        execFileSync('sqlite3', [
          p12DbPath,
          'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO users VALUES (1, "alice"), (2, "bob");',
        ])
        const p12DbConn = await api('/tp/api/db/connections', {
          method: 'POST',
          body: JSON.stringify({ name: 'P1-2只读库', kind: 'sqlite', path: p12DbPath, envTag: 'test' }),
        })
        expect(
          p12DbConn.status === 201 && p12DbConn.body.item?.id,
          `创建P1-2 SQLite 连接失败：${JSON.stringify(p12DbConn.body)}`,
        )
        const bearerEnv = await api('/tp/api/environments', {
          method: 'POST',
          body: JSON.stringify({
            scope: 'api',
            name: 'P1-2-Bearer环境',
            baseUrl: `http://127.0.0.1:${p12Port}`,
            variables: [{ key: 'apiToken', value: 'secret-xyz', secret: false }],
            authConfig: { type: 'bearer', tokenRef: 'apiToken' },
            defaultDbConnectionId: p12DbConn.body.item.id,
          }),
        })
        expect(
          bearerEnv.status === 201 &&
            bearerEnv.body.item.authConfig?.type === 'bearer' &&
            bearerEnv.body.item.defaultDbConnectionId === p12DbConn.body.item.id,
          `创建 Bearer + 默认 DB 环境失败：${JSON.stringify(bearerEnv.body)}`,
        )
        await api('/tp/api/execute', {
          method: 'POST',
          body: JSON.stringify({ interfaceId: echoApi.body.item.id, environmentId: bearerEnv.body.item.id }),
        })
        expect(
          seenAuthHeaders.at(-1)?.authorization === 'Bearer secret-xyz',
          `Bearer 鉴权未注入：${JSON.stringify(seenAuthHeaders)}`,
        )

        // 2) API-Key 统一鉴权
        const apiKeyEnv = await api('/tp/api/environments', {
          method: 'POST',
          body: JSON.stringify({
            scope: 'api',
            name: 'P1-2-ApiKey环境',
            baseUrl: `http://127.0.0.1:${p12Port}`,
            variables: [{ key: 'myKey', value: 'k-123', secret: false }],
            authConfig: { type: 'api_key', headerName: 'X-Custom-Key', tokenRef: 'myKey' },
          }),
        })
        await api('/tp/api/execute', {
          method: 'POST',
          body: JSON.stringify({ interfaceId: echoApi.body.item.id, environmentId: apiKeyEnv.body.item.id }),
        })
        expect(seenAuthHeaders.at(-1)?.customKey === 'k-123', `API-Key 鉴权未注入：${JSON.stringify(seenAuthHeaders)}`)

        // 3) Login Fixture 统一鉴权
        const loginFix = await api('/tp/api/fixtures', {
          method: 'POST',
          body: JSON.stringify({
            name: 'P1-2登录夹具',
            steps: [
              {
                name: '登录取token',
                kind: 'request',
                interfaceId: echoApi.body.item.id,
                extracts: [{ name: 'loginTok', from: 'jsonpath', expr: '$.token' }],
              },
            ],
          }),
        })
        const loginEnv = await api('/tp/api/environments', {
          method: 'POST',
          body: JSON.stringify({
            scope: 'api',
            name: 'P1-2-LoginFixture环境',
            baseUrl: `http://127.0.0.1:${p12Port}`,
            authConfig: { type: 'login_fixture', fixtureId: loginFix.body.item.id },
          }),
        })
        const loginScn = await api('/tp/api/scenarios', {
          method: 'POST',
          body: JSON.stringify({
            name: 'P1-2登录夹具节点流',
            steps: [
              {
                name: '携带登录态请求',
                kind: 'request',
                interfaceId: echoApi.body.item.id,
                headers: { Authorization: 'Bearer {{loginTok}}' },
              },
            ],
          }),
        })
        await api(`/tp/api/scenarios/${loginScn.body.item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
        const loginRun = await api(`/tp/api/scenarios/${loginScn.body.item.id}/execute`, {
          method: 'POST',
          body: JSON.stringify({ environmentId: loginEnv.body.item.id }),
        })
        expect(
          loginRun.status === 200 &&
            loginRun.body.run?.status === 'passed' &&
            seenAuthHeaders.at(-1)?.authorization === 'Bearer login-tok-999',
          `Login Fixture 鉴权未生效：${JSON.stringify(loginRun.body)}`,
        )

        // 4) 节点流 condition（跳过）+ loop（3 次）+ db_assert（复用环境默认 DB-001 只读查询）
        const engineScn = await api('/tp/api/scenarios', {
          method: 'POST',
          body: JSON.stringify({
            name: 'P1-2流程引擎节点流',
            steps: [
              { name: '条件不命中', kind: 'condition', conditionExpr: '{{mode}} == "run"' },
              { name: '应被跳过', kind: 'request', interfaceId: skipApi.body.item.id },
              { name: '循环3次', kind: 'loop', loopCount: 3 },
              { name: '循环目标接口', kind: 'request', interfaceId: loopApi.body.item.id },
              { name: '只读DB行数断言', kind: 'db_assert', body: 'SELECT id FROM users', expectedRowCount: 2 },
            ],
          }),
        })
        await api(`/tp/api/scenarios/${engineScn.body.item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
        const engineRun = await api(`/tp/api/scenarios/${engineScn.body.item.id}/execute`, {
          method: 'POST',
          body: JSON.stringify({ environmentId: bearerEnv.body.item.id, variables: { mode: 'skip' } }),
        })
        expect(
          engineRun.status === 200 &&
            engineRun.body.run?.status === 'passed' &&
            skipHits === 0 &&
            loopHits === 3 &&
            engineRun.body.run?.extracted?.__dbRowCount === '2',
          `流程引擎 condition/loop/db_assert 验证失败：skipHits=${skipHits} loopHits=${loopHits} body=${JSON.stringify(engineRun.body)}`,
        )
        // 4b) 异步单场景分支同样支持 env 登录夹具 + db_assert
        const engineAsyncStart = await api(`/tp/api/scenarios/${engineScn.body.item.id}/execute?async=1`, {
          method: 'POST',
          body: JSON.stringify({ environmentId: bearerEnv.body.item.id, variables: { mode: 'skip' } }),
        })
        expect(
          engineAsyncStart.status === 202 && engineAsyncStart.body.run?.id,
          `异步流程引擎启动失败：${JSON.stringify(engineAsyncStart.body)}`,
        )
        const engineAsyncDone = await pollRun(engineAsyncStart.body.run.id)
        expect(
          engineAsyncDone.status === 'passed' && engineAsyncDone.extracted?.__dbRowCount === '2',
          `异步单场景 db_assert 未生效：${JSON.stringify(engineAsyncDone)}`,
        )

        // 5) 数据驱动后台异步执行（?async=1 + dataRows -> 202 + 父子 BatchRun）
        const ddScn = await api('/tp/api/scenarios', {
          method: 'POST',
          body: JSON.stringify({
            name: 'P1-2数据驱动异步节点流',
            steps: [{ name: '执行请求', kind: 'request', interfaceId: echoApi.body.item.id }],
          }),
        })
        await api(`/tp/api/scenarios/${ddScn.body.item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
        const ddAsync = await api(`/tp/api/scenarios/${ddScn.body.item.id}/execute?async=1`, {
          method: 'POST',
          body: JSON.stringify({
            environmentId: bearerEnv.body.item.id,
            dataRows: [
              { name: '行1', variables: { v: '1' } },
              { name: '行2', variables: { v: '2' } },
            ],
          }),
        })
        expect(
          ddAsync.status === 202 && ddAsync.body.async === true && ddAsync.body.batchRun?.id,
          `数据驱动异步应返回 202 与 batchRun：${JSON.stringify(ddAsync.body)}`,
        )
        let finishedBatch = null
        for (let i = 0; i < 40; i += 1) {
          const bList = await api('/tp/api/batch-runs')
          const found = (bList.body.items ?? []).find((b) => b.id === ddAsync.body.batchRun.id)
          if (found && found.status !== 'running' && found.status !== 'queued') {
            finishedBatch = found
            break
          }
          await new Promise((r) => setTimeout(r, 100))
        }
        expect(
          finishedBatch &&
            finishedBatch.status === 'passed' &&
            finishedBatch.counts?.passed === 2 &&
            finishedBatch.childRunIds?.length === 2,
          `数据驱动后台批次未完成：${JSON.stringify(finishedBatch)}`,
        )
      } finally {
        await new Promise((resolve) => p12Server.close(resolve))
      }

      console.log(
        '- P1-2 closure: Bearer/API-Key/LoginFixture auth, default DB binding, condition/loop/db_assert engine & async data-driven batchRun ok',
      )
    }

    /* ---------------- P1-4 / P1-5 / Android 控件树真实 XML 解析专项验收 ---------------- */
    {
      // 1. P1-4: 缺陷防重（仅 scriptId 相同不误合并）与已解决真实重跑一键复测 + 脚本已删 409 + 变更回归计划与合并 L2 确认
      const bugA = await api('/tp/api/defects', {
        method: 'POST',
        body: JSON.stringify({
          title: 'P1-4 登录按钮无响应',
          severity: 'critical',
          status: 'open',
          webScriptId: 'WEB-001',
        }),
      })
      expect(bugA.status === 201 && bugA.body.item?.id, `创建缺陷 A 失败：${JSON.stringify(bugA.body)}`)
      const dedupRes = await api('/tp/api/defects/dedup-check', {
        method: 'POST',
        body: JSON.stringify({ title: 'P1-4 登录按钮无响应' }),
      })
      expect(
        dedupRes.status === 200 &&
          dedupRes.body.recommendation === 'merge_existing' &&
          (dedupRes.body.matchedOpen ?? []).some((d) => d.id === bugA.body.item.id),
        `相似缺陷防重未命中：${JSON.stringify(dedupRes.body)}`,
      )
      const dedupPrefix = await api('/tp/api/defects/dedup-check', {
        method: 'POST',
        body: JSON.stringify({ title: 'P1-4 登录按钮无响应（复现）' }),
      })
      expect(
        dedupPrefix.status === 200 &&
          dedupPrefix.body.recommendation === 'merge_existing' &&
          (dedupPrefix.body.matchedOpen ?? []).some((d) => d.id === bugA.body.item.id),
        `相似前缀标题防重应命中：${JSON.stringify(dedupPrefix.body)}`,
      )
      const dedupDifferent = await api('/tp/api/defects/dedup-check', {
        method: 'POST',
        body: JSON.stringify({ title: '完全不相关的支付超时问题', webScriptId: 'WEB-001' }),
      })
      expect(
        dedupDifferent.status === 200 &&
          !(dedupDifferent.body.matchedOpen ?? []).some((d) => d.id === bugA.body.item.id),
        `仅 webScriptId 相同不应误合并不同缺陷：${JSON.stringify(dedupDifferent.body)}`,
      )
      // 无关联脚本的缺陷复测应返回 409
      const bugNoScript = await api('/tp/api/defects', {
        method: 'POST',
        body: JSON.stringify({ title: '无脚本缺陷409测试', status: 'resolved' }),
      })
      const retest409 = await api(`/tp/api/defects/${bugNoScript.body.item.id}/retest`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      expect(retest409.status === 409, `无关联脚本复测应返回 409：${JSON.stringify(retest409.body)}`)

      // 关联真实通过场景的缺陷：修改为不关联 webScriptId（仅 runId -> SCN-001）以验证真实场景重跑通过
      const bugRealPass = await api('/tp/api/defects', {
        method: 'POST',
        body: JSON.stringify({ title: 'P1-4 真实重跑通过测试', status: 'resolved', runId: scenarioRun.body.run.id }),
      })
      const retestRes = await api(`/tp/api/defects/${bugRealPass.body.item.id}/retest`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      expect(
        retestRes.status === 200 &&
          /^RUN-\d{3,}$/.test(retestRes.body.retestRunId) &&
          retestRes.body.outcome === 'passed' &&
          retestRes.body.suggestClose === true &&
          (retestRes.body.item?.retestRunIds ?? []).includes(retestRes.body.retestRunId),
        `已解决缺陷真实一键复测失败：${JSON.stringify(retestRes.body)}`,
      )
      // P2 加固：缺陷一键复测必须来自人工界面（AI/CLI 调用应返回 403）
      const retestFromAi = await api(`/tp/api/defects/${bugRealPass.body.item.id}/retest`, {
        method: 'POST',
        headers: { 'x-tp-actor': 'ai' },
        body: JSON.stringify({}),
      })
      expect(retestFromAi.status === 403, `AI 调用缺陷一键复测应被拒绝：${JSON.stringify(retestFromAi.body)}`)

      // P2 加固：/tp/api/health 暴露 hostConflict 字段
      const healthCheckP2 = await api('/tp/api/health')
      expect(
        healthCheckP2.status === 200 && 'hostConflict' in healthCheckP2.body,
        `健康检查缺少 hostConflict 字段：${JSON.stringify(healthCheckP2.body)}`,
      )

      // 验证草稿节点流未传 trialRun 也必须强制 L2 凭证（不可绕过）
      const draftScnGuard = await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: '草稿防绕过节点流',
          steps: [{ kind: 'request', interfaceId: 'API-005', name: '健康检查' }],
        }),
      })
      const bypassAttempt = await api(`/tp/api/scenarios/${draftScnGuard.body.item.id}/execute`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: 'ENV-001' }),
      })
      expect(
        bypassAttempt.status === 403 && bypassAttempt.body.code === 'L2_CREDENTIAL_REQUIRED',
        `草稿节点流不传 trialRun 也应被 L2 拦截：${JSON.stringify(bypassAttempt.body)}`,
      )

      const regPlan = await api('/tp/api/source/regression-plan', {
        method: 'POST',
        body: JSON.stringify({ changedFilesCount: 3 }),
      })
      expect(
        regPlan.status === 200 && Array.isArray(regPlan.body.confirmedWebIds),
        `生成变更回归计划失败：${JSON.stringify(regPlan.body)}`,
      )
      const regConfirm = await api('/tp/api/source/regression-confirm', {
        method: 'POST',
        body: JSON.stringify({ scriptIds: regPlan.body.confirmedWebIds }),
      })
      expect(
        regConfirm.status === 201 && regConfirm.body.batch?.kind === 'regression',
        `变更回归合并 L2 确认失败：${JSON.stringify(regConfirm.body)}`,
      )

      // 2. P1-5: 压测阶梯加压 rampUpSec + 有限步接口链路 scenarioId + 固化监控快照
      const perfScn = await api('/tp/api/perf/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: 'P1-5 阶梯链路压测',
          method: 'GET',
          url: 'http://127.0.0.1:4173/health',
          vus: 2,
          rampUpSec: 1,
          scenarioId: 'SCN-001',
          durationSec: 2,
        }),
      })
      expect(
        perfScn.status === 201 && perfScn.body.item?.rampUpSec === 1 && perfScn.body.item?.scenarioId === 'SCN-001',
        `创建 P1-5 压测场景失败：${JSON.stringify(perfScn.body)}`,
      )
      const perfPatch = await api(`/tp/api/perf/scenarios/${perfScn.body.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ rampUpSec: 0, scenarioId: 'SCN-001' }),
      })
      expect(
        perfPatch.status === 200 &&
          perfPatch.body.item?.rampUpSec === 0 &&
          perfPatch.body.item?.scenarioId === 'SCN-001',
        `更新 P1-5 压测场景失败：${JSON.stringify(perfPatch.body)}`,
      )
      const perfExec = await api(`/tp/api/perf/scenarios/${perfScn.body.item.id}/run`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      const perfSeries = perfExec.body.run?.perf?.series ?? []
      expect(
        perfExec.status === 200 &&
          perfExec.body.run?.perf?.linkedScenarioId === 'SCN-001' &&
          (perfExec.body.run?.perf?.monitorSnapshot?.source === 'host' ||
            perfExec.body.run?.perf?.monitorSnapshot?.source === 'hybrid') &&
          typeof perfExec.body.run?.perf?.monitorSnapshot?.capturedAt === 'string' &&
          typeof perfExec.body.run?.perf?.monitorSnapshot?.rssMb === 'number' &&
          perfSeries.length > 0 &&
          perfSeries.every(
            (pt) =>
              typeof pt.p50Ms === 'number' &&
              typeof pt.p90Ms === 'number' &&
              typeof pt.p95Ms === 'number' &&
              typeof pt.p99Ms === 'number' &&
              pt.p50Ms <= pt.p90Ms &&
              pt.p90Ms <= pt.p95Ms &&
              pt.p95Ms <= pt.p99Ms,
          ),
        `P1-5 压测运行未固化监控快照、链路标识或逐秒分位序列：${JSON.stringify(perfExec.body.run?.perf)}`,
      )

      // 2b. 有限步接口链路真实多步执行（step1 提取 token -> step2 携带校验）+ Mock Prometheus hybrid 快照
      let chainStep2Hits = 0
      let promQueries = 0
      const chainPromServer = createServer((req, res) => {
        const u = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (u.pathname === '/chain/login') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ token: 'chain-tok-99' }))
          return
        }
        if (u.pathname === '/chain/profile') {
          if (req.headers['x-chain-token'] === 'chain-tok-99') {
            chainStep2Hits += 1
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: true }))
          } else {
            res.writeHead(401, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: false }))
          }
          return
        }
        if (u.pathname === '/api/v1/query_range') {
          promQueries += 1
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              status: 'success',
              data: {
                resultType: 'matrix',
                result: [
                  {
                    metric: { job: 'demo' },
                    values: [
                      [1700000000, '42.5'],
                      [1700000015, '55.0'],
                    ],
                  },
                ],
              },
            }),
          )
          return
        }
        res.writeHead(404)
        res.end()
      })
      await new Promise((resolve) => chainPromServer.listen(0, '127.0.0.1', resolve))
      const cpPort = chainPromServer.address().port
      try {
        const cpEnv = await api('/tp/api/environments', {
          method: 'POST',
          body: JSON.stringify({ name: '链路压测环境', baseUrl: `http://127.0.0.1:${cpPort}`, scope: 'api' }),
        })
        const apiStep1 = await api('/tp/api/interfaces', {
          method: 'POST',
          body: JSON.stringify({ name: '链路登录', method: 'GET', path: '/chain/login' }),
        })
        const apiStep2 = await api('/tp/api/interfaces', {
          method: 'POST',
          body: JSON.stringify({ name: '链路详情', method: 'GET', path: '/chain/profile' }),
        })
        const chainScn = await api('/tp/api/scenarios', {
          method: 'POST',
          body: JSON.stringify({
            name: '两步链路压测场景',
            steps: [
              {
                kind: 'request',
                interfaceId: apiStep1.body.item.id,
                name: '取令牌',
                extracts: [{ name: 'tk', from: 'jsonpath', expr: '$.token' }],
              },
              {
                kind: 'request',
                interfaceId: apiStep2.body.item.id,
                name: '查详情',
                headers: { 'x-chain-token': '{{tk}}' },
              },
            ],
          }),
        })
        await api(`/tp/api/scenarios/${chainScn.body.item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
        const promColl = await api('/tp/api/perf/collectors', {
          method: 'POST',
          body: JSON.stringify({ name: 'MockProm', baseUrl: `http://127.0.0.1:${cpPort}` }),
        })
        const chainPerf = await api('/tp/api/perf/scenarios', {
          method: 'POST',
          body: JSON.stringify({
            name: '真实两步链路压测',
            method: 'GET',
            url: `http://127.0.0.1:${cpPort}/chain/login`,
            environmentId: cpEnv.body.item.id,
            scenarioId: chainScn.body.item.id,
            vus: 2,
            durationSec: 1,
          }),
        })
        const chainPerfRun = await api(`/tp/api/perf/scenarios/${chainPerf.body.item.id}/run`, {
          method: 'POST',
          body: JSON.stringify({}),
        })
        expect(
          chainPerfRun.status === 200 &&
            chainStep2Hits > 0 &&
            chainPerfRun.body.run?.perf?.success > 0 &&
            chainPerfRun.body.run?.perf?.failed === 0 &&
            promQueries > 0 &&
            chainPerfRun.body.run?.perf?.monitorSnapshot?.source === 'hybrid' &&
            (chainPerfRun.body.run?.perf?.monitorSnapshot?.panels ?? []).length > 0,
          `有限步链路压测或 Prometheus hybrid 快照验证失败：hits=${chainStep2Hits} prom=${promQueries} perf=${JSON.stringify(chainPerfRun.body.run?.perf)}`,
        )
        await api(`/tp/api/perf/collectors/${promColl.body.item.id}`, { method: 'DELETE' })
      } finally {
        await new Promise((resolve) => chainPromServer.close(resolve))
      }

      // 3. Android 控件树真实 XML 解析 + /ui-tree 路由回退
      const { parseAndroidUiHierarchyXml } = await import('../../dist/host/index.js')
      const sampleXml = `UI hierchary dumped to: /data/local/tmp/tp_window_dump.xml
<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="android:id/content" class="android.widget.FrameLayout" package="com.demo.app" content-desc="" clickable="false" enabled="true" scrollable="false" bounds="[0,0][1080,2400]">
    <node index="0" text="登录 &amp; 注册" resource-id="com.demo.app:id/btn_login" class="android.widget.Button" package="com.demo.app" content-desc="login_button" clickable="true" enabled="true" scrollable="false" bounds="[120,800][960,940]" />
  </node>
</hierarchy>`
      const parsedNodes = parseAndroidUiHierarchyXml(sampleXml)
      expect(
        parsedNodes.length === 2 &&
          parsedNodes[0].depth === 0 &&
          parsedNodes[0].resourceId === 'android:id/content' &&
          parsedNodes[1].depth === 1 &&
          parsedNodes[1].resourceId === 'com.demo.app:id/btn_login' &&
          parsedNodes[1].contentDesc === 'login_button' &&
          parsedNodes[1].text === '登录 & 注册' &&
          parsedNodes[1].clickable === true &&
          parsedNodes[1].bounds === '[120,800][960,940]',
        `Android UI 树 XML 解析结果不符合预期：${JSON.stringify(parsedNodes)}`,
      )
      const devCreate = await api('/tp/api/devices', {
        method: 'POST',
        body: JSON.stringify({ name: 'UI树测试设备', platform: 'android', serial: '' }),
      })
      expect(devCreate.status === 201 && devCreate.body.item?.id, `创建测试设备失败：${JSON.stringify(devCreate.body)}`)
      const uiTreeRes = await api(`/tp/api/app/devices/${devCreate.body.item.id}/ui-tree`)
      expect(
        uiTreeRes.status === 200 &&
          uiTreeRes.body.source === 'fallback' &&
          typeof uiTreeRes.body.warning === 'string' &&
          Array.isArray(uiTreeRes.body.nodes) &&
          uiTreeRes.body.nodes.length >= 1,
        `Android /ui-tree 回退响应异常：${JSON.stringify(uiTreeRes.body)}`,
      )

      // 4. Zod v4 全局中文校验文案回归（缺参/枚举不匹配不得裸露英文 Invalid ...）
      const zodZhBadProj = await api('/tp/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: '缺key项目' }),
      })
      expect(
        zodZhBadProj.status === 422 &&
          typeof zodZhBadProj.body.error === 'string' &&
          !/^Invalid /i.test(zodZhBadProj.body.error) &&
          /无效|期望/.test(zodZhBadProj.body.error),
        `Zod 缺参校验应返回中文文案：${JSON.stringify(zodZhBadProj.body)}`,
      )
      const zodZhBadDef = await api('/tp/api/defects', {
        method: 'POST',
        body: JSON.stringify({ title: 'bad', severity: 'major' }),
      })
      expect(
        zodZhBadDef.status === 422 &&
          typeof zodZhBadDef.body.error === 'string' &&
          !/^Invalid /i.test(zodZhBadDef.body.error) &&
          /无效|期望/.test(zodZhBadDef.body.error),
        `Zod 枚举校验应返回中文文案：${JSON.stringify(zodZhBadDef.body)}`,
      )

      console.log(
        '- P1-4/P1-5/Android UI-Tree: defect dedup/retest, regression L2 batch, perf rampUp/scenario/monitorSnapshot & adb XML parser ok',
      )
    }
  }
}
