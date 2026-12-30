/**
 * 宿主核心基础模块单测：run-lifecycle / credentials / scheduler。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../helpers/load-ts.mjs'

const runLifecycle = await loadTsModule('src/host/core/run-lifecycle.ts')
const credentials = await loadTsModule('src/host/core/credentials.ts')
const schedulerMod = await loadTsModule('src/host/core/scheduler.ts')

function createMemoryDomain(seed = {}) {
  const tables = new Map()
  const ensureTable = (name) => {
    if (!tables.has(name)) {
      tables.set(name, new Map(Object.entries(seed[name] ?? {})))
    }
    const map = tables.get(name)
    return {
      async get(key) {
        return map.get(key)
      },
      async put(key, value) {
        map.set(key, value)
      },
      async delete(key) {
        map.delete(key)
      },
      async *entries() {
        for (const entry of map.entries()) yield entry
      },
    }
  }
  return {
    table: ensureTable,
    tableOf: ensureTable,
    raw: tables,
  }
}

test('run-lifecycle: 终态判断、终态保护写回与心跳停止条件', async () => {
  for (const s of ['passed', 'failed', 'error', 'canceled', 'interrupted']) {
    assert.equal(runLifecycle.isRunTerminalStatus(s), true)
  }
  for (const s of ['queued', 'running']) {
    assert.equal(runLifecycle.isRunTerminalStatus(s), false)
  }

  const domain = createMemoryDomain()
  const runs = domain.table('runs')
  const running = { id: 'RUN-001', status: 'running', updatedAt: '2026-01-01T00:00:00.000Z' }
  assert.deepEqual(await runLifecycle.putRunIfNotTerminal(runs, running), running)

  const canceled = { id: 'RUN-001', status: 'canceled', updatedAt: '2026-01-01T00:00:01.000Z' }
  assert.deepEqual(await runLifecycle.putRunIfNotTerminal(runs, canceled), canceled)

  // 已进入终态后禁止被晚到的 passed 结果覆盖
  const latePass = { id: 'RUN-001', status: 'passed', updatedAt: '2026-01-01T00:00:02.000Z' }
  const after = await runLifecycle.putRunIfNotTerminal(runs, latePass)
  assert.equal(after.status, 'canceled')

  // 心跳在 active 期间刷新 heartbeatAt / workerId，停止后不再写入
  await runs.put('RUN-002', { id: 'RUN-002', status: 'running', updatedAt: '2026-01-01T00:00:00.000Z' })
  const activeRuns = new Map([['RUN-002', new AbortController()]])
  const stop = runLifecycle.startRunHeartbeat(runs, 'RUN-002', activeRuns, 15)
  await new Promise((r) => setTimeout(r, 55))
  const beat = await runs.get('RUN-002')
  assert.ok(beat.heartbeatAt)
  assert.equal(beat.workerId, runLifecycle.RUN_WORKER_ID)
  stop()

  // 从 activeRuns 移除后应自动停止且不报错
  await runs.put('RUN-003', { id: 'RUN-003', status: 'running', updatedAt: '2026-01-01T00:00:00.000Z' })
  const stop3 = runLifecycle.startRunHeartbeat(runs, 'RUN-003', new Map(), 15)
  await new Promise((r) => setTimeout(r, 35))
  assert.equal((await runs.get('RUN-003')).heartbeatAt, undefined)
  stop3()
})

test('credentials: 一次性硬凭证签发、核销防重放、过期与撤销', async () => {
  assert.equal(credentials.credentialStorageKey('CRED/a:b c'), 'cred-CRED_a_b_c')
  assert.match(credentials.computeBindingHash({ a: 1 }), /^[0-9a-f]{24}$/)
  assert.equal(credentials.computeBindingHash({ a: 1 }), credentials.computeBindingHash({ a: 1 }))

  const domain = createMemoryDomain()
  const settings = domain.table('settings')

  const cred = await credentials.issueHardCredential(domain, {
    projectId: 'PROJ-001',
    kind: 'l2_onetime',
    action: 'case.confirm',
    targetId: 'CASE-001',
  })
  assert.equal(cred.usedAt, null)
  assert.equal(cred.revokedAt, null)

  await assert.rejects(
    () => credentials.consumeOneTimeCredential(domain, null, 'l2_onetime', 'case.confirm', 'CASE-001'),
    (err) => err?.status === 403 && err?.code === 'L2_CREDENTIAL_REQUIRED',
  )
  await assert.rejects(
    () => credentials.consumeOneTimeCredential(domain, cred.id, 'l1_batch_confirm', 'case.confirm', 'CASE-001'),
    (err) => err?.status === 403 && err?.code === 'L2_CREDENTIAL_INVALID',
  )
  await assert.rejects(
    () => credentials.consumeOneTimeCredential(domain, cred.id, 'l2_onetime', 'rule.confirm', 'CASE-001'),
    (err) => err?.status === 403 && err?.code === 'L2_CREDENTIAL_MISMATCH',
  )

  const consumed = await credentials.consumeOneTimeCredential(domain, cred.id, 'l2_onetime', 'case.confirm', 'CASE-001')
  assert.ok(consumed.usedAt)

  await assert.rejects(
    () => credentials.consumeOneTimeCredential(domain, cred.id, 'l2_onetime', 'case.confirm', 'CASE-001'),
    (err) => err?.status === 403 && err?.code === 'L2_CREDENTIAL_USED',
  )

  // 撤销与过期路径
  const revCred = await credentials.issueHardCredential(domain, {
    projectId: 'PROJ-001',
    kind: 'l2_onetime',
    action: 'case.confirm',
    targetId: 'CASE-002',
  })
  await credentials.revokeCredential(domain, revCred.id)
  await assert.rejects(
    () => credentials.consumeOneTimeCredential(domain, revCred.id, 'l2_onetime', 'case.confirm', 'CASE-002'),
    (err) => err?.status === 403 && err?.code === 'L2_CREDENTIAL_REVOKED',
  )
  await assert.rejects(
    () => credentials.revokeCredential(domain, 'CRED-missing'),
    (err) => err?.status === 404,
  )

  const expCred = await credentials.issueHardCredential(domain, {
    projectId: 'PROJ-001',
    kind: 'l2_onetime',
    action: 'case.confirm',
    targetId: 'CASE-003',
  })
  const expKey = credentials.credentialStorageKey(expCred.id)
  const storedExp = await settings.get(expKey)
  await settings.put(expKey, { key: expKey, value: { ...storedExp.value, expiresAt: '2020-01-01T00:00:00.000Z' } })
  await assert.rejects(
    () => credentials.consumeOneTimeCredential(domain, expCred.id, 'l2_onetime', 'case.confirm', 'CASE-003'),
    (err) => err?.status === 403 && err?.code === 'L2_CREDENTIAL_EXPIRED',
  )
})

test('credentials: 计划与压测计划绑定哈希校验', async () => {
  const domain = createMemoryDomain({
    suites: {
      'SUITE-1': {
        id: 'SUITE-1',
        kind: 'scenario',
        version: 1,
        updatedAt: '2026-01-01T00:00:00Z',
        scenarioIds: ['SCN-1'],
        webScriptIds: [],
        appScriptIds: [],
      },
    },
    scenarios: {
      'SCN-1': { id: 'SCN-1', version: 1, updatedAt: '2026-01-01T00:00:00Z', status: 'confirmed' },
    },
    environments: {
      'ENV-1': { id: 'ENV-1', baseUrl: 'http://127.0.0.1:4173', authConfig: null, variables: [] },
    },
    perfscenarios: {
      'PERF-1': {
        id: 'PERF-1',
        url: 'http://127.0.0.1:4173/health',
        vus: 5,
        environmentId: 'ENV-1',
        meta: { version: 1, updatedAt: '2026-01-01T00:00:00Z' },
      },
    },
  })

  const plan = {
    id: 'PLAN-1',
    suiteId: 'SUITE-1',
    environmentId: 'ENV-1',
    appProfileId: null,
    deviceId: null,
    concurrency: 1,
  }
  const payload = await credentials.buildPlanBindingPayload(domain, domain.tableOf, 'PROJ-001', plan)
  const planCred = await credentials.issueHardCredential(domain, {
    projectId: 'PROJ-001',
    kind: 'l2_plan_auth',
    action: 'plan.enable',
    targetId: 'PLAN-1',
    bindingPayload: payload,
  })
  assert.equal(
    (
      await credentials.verifyPlanBinding(domain, domain.tableOf, 'PROJ-001', {
        ...plan,
        authCredentialId: planCred.id,
      })
    ).ok,
    true,
  )

  // 修改场景版本后授权自动失效
  await domain
    .table('scenarios')
    .put('SCN-1', { id: 'SCN-1', version: 2, updatedAt: '2026-01-02T00:00:00Z', status: 'confirmed' })
  const invalidAfterChange = await credentials.verifyPlanBinding(domain, domain.tableOf, 'PROJ-001', {
    ...plan,
    authCredentialId: planCred.id,
  })
  assert.equal(invalidAfterChange.ok, false)

  // 压测计划绑定校验
  const perfPlan = { id: 'PPLAN-1', scenarioId: 'PERF-1' }
  const perfPayload = await credentials.buildPerfPlanBindingPayload(domain, domain.tableOf, 'PROJ-001', perfPlan)
  const perfCred = await credentials.issueHardCredential(domain, {
    projectId: 'PROJ-001',
    kind: 'l2_plan_auth',
    action: 'perf_plan.enable',
    targetId: 'PPLAN-1',
    bindingPayload: perfPayload,
  })
  assert.equal(
    (
      await credentials.verifyPerfPlanBinding(domain, domain.tableOf, 'PROJ-001', {
        ...perfPlan,
        authCredentialId: perfCred.id,
      })
    ).ok,
    true,
  )
  await domain.table('perfscenarios').put('PERF-1', {
    id: 'PERF-1',
    url: 'http://127.0.0.1:4173/api/orders',
    vus: 10,
    environmentId: 'ENV-1',
    meta: { version: 2, updatedAt: '2026-01-02T00:00:00Z' },
  })
  assert.equal(
    (
      await credentials.verifyPerfPlanBinding(domain, domain.tableOf, 'PROJ-001', {
        ...perfPlan,
        authCredentialId: perfCred.id,
      })
    ).ok,
    false,
  )
})

test('scheduler: 计划校验、定时器调度与清理无泄漏', async () => {
  const domain = createMemoryDomain({
    plans: {
      'PLAN-ON': { id: 'PLAN-ON', enabled: true, suiteId: 'SUITE-1', environmentId: 'ENV-1', cron: '*/30 * * * *' },
      'PLAN-OFF': { id: 'PLAN-OFF', enabled: false, suiteId: 'SUITE-1', environmentId: 'ENV-1', cron: '*/30 * * * *' },
    },
    perfplans: {
      'PPLAN-ON': { id: 'PPLAN-ON', enabled: true, scenarioId: 'PERF-1', cron: '0 * * * *' },
      'PPLAN-BAD': { id: 'PPLAN-BAD', enabled: true, scenarioId: 'PERF-1', cron: 'bad-cron' },
    },
  })

  const sched = schedulerMod.createSchedulers({
    getDomain: () => domain,
    tableOf: domain.tableOf,
    runSuiteScenariosShared: async () => [],
    runSuiteWebScriptsShared: async () => [],
    runPerfScenarioShared: async () => {
      throw new Error('不应在单元测试内触发')
    },
  })

  try {
    assert.equal(
      sched.planScheduleError({ id: 'P1', enabled: false, suiteId: null, environmentId: null, cron: 'bad' }),
      null,
    )
    assert.equal(
      sched.planScheduleError({ id: 'P2', enabled: true, suiteId: null, environmentId: 'ENV-1', cron: '* * * * *' }),
      '尚未绑定测试套件',
    )
    assert.equal(
      sched.planScheduleError({ id: 'P3', enabled: true, suiteId: 'S1', environmentId: null, cron: '* * * * *' }),
      '尚未选择执行环境',
    )
    assert.match(
      sched.planScheduleError({ id: 'P4', enabled: true, suiteId: 'S1', environmentId: 'E1', cron: 'invalid' }),
      /5 段/,
    )
    assert.ok(
      sched.planNextRunAt({
        id: 'P5',
        enabled: true,
        suiteId: 'S1',
        environmentId: 'E1',
        cron: '*/15 * * * *',
      }) instanceof Date,
    )

    assert.equal(
      sched.perfPlanScheduleError({ id: 'PP1', enabled: true, scenarioId: '', cron: '* * * * *' }),
      '尚未绑定压测场景',
    )
    assert.ok(
      sched.perfPlanNextRunAt({ id: 'PP2', enabled: true, scenarioId: 'PERF-1', cron: '0 * * * *' }) instanceof Date,
    )
    assert.equal(sched.perfPlanNextRunAt({ id: 'PP3', enabled: true, scenarioId: 'PERF-1', cron: 'bad' }), null)

    await sched.startScheduler()
    // 仅 PLAN-ON 与 PPLAN-ON 应注册定时器
    assert.equal(sched.getSchedulerInfo().scheduledTimers, 2)

    sched.clearPlanTimer('PLAN-ON')
    assert.equal(sched.getSchedulerInfo().scheduledTimers, 1)

    sched.clearPerfPlanTimer('PPLAN-ON')
    assert.equal(sched.getSchedulerInfo().scheduledTimers, 0)

    sched.schedulePlan({
      id: 'PLAN-ON',
      enabled: true,
      suiteId: 'SUITE-1',
      environmentId: 'ENV-1',
      cron: '*/30 * * * *',
    })
    sched.schedulePerfPlan({ id: 'PPLAN-ON', enabled: true, scenarioId: 'PERF-1', cron: '0 * * * *' })
    assert.equal(sched.getSchedulerInfo().scheduledTimers, 2)
    sched.clearAllTimers()
    assert.equal(sched.getSchedulerInfo().scheduledTimers, 0)

    // domain 未就绪时 startScheduler 安全返回
    const nullSched = schedulerMod.createSchedulers({
      getDomain: () => null,
      tableOf: domain.tableOf,
      runSuiteScenariosShared: async () => [],
      runSuiteWebScriptsShared: async () => [],
      runPerfScenarioShared: async () => {
        throw new Error('不应触发')
      },
    })
    await nullSched.startScheduler()
    assert.equal(nullSched.getSchedulerInfo().scheduledTimers, 0)
  } finally {
    sched.clearAllTimers()
  }
})
