/**
 * 宿主核心基础模块单测：cron 调度计算与多宿主 PID 锁隔离。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../helpers/load-ts.mjs'

const { cronNext } = await loadTsModule('src/host/core/cron.ts')
const { acquireHostLock, releaseHostLock, resolveDefaultHostLockPath } =
  await loadTsModule('src/host/core/host-lock.ts')

test('cronNext: 步长、区间、跨日与非法表达式校验', () => {
  const base = new Date(2026, 0, 15, 10, 7, 30)
  const nextQuarter = cronNext('*/15 * * * *', base)
  assert.equal(nextQuarter.getFullYear(), 2026)
  assert.equal(nextQuarter.getMonth(), 0)
  assert.equal(nextQuarter.getDate(), 15)
  assert.equal(nextQuarter.getHours(), 10)
  assert.equal(nextQuarter.getMinutes(), 15)
  assert.equal(nextQuarter.getSeconds(), 0)

  const exactAtTick = new Date(2026, 0, 15, 10, 15, 0)
  assert.equal(cronNext('*/15 * * * *', exactAtTick).getMinutes(), 30)

  const nextRollover = cronNext('0 0 1 2 *', new Date(2026, 0, 31, 23, 59, 0))
  assert.equal(nextRollover.getMonth(), 1)
  assert.equal(nextRollover.getDate(), 1)
  assert.equal(nextRollover.getHours(), 0)

  assert.throws(() => cronNext('* * *'), /5 段/)
  assert.throws(() => cronNext('60 * * * *'), /超出范围/)
  assert.throws(() => cronNext('*/0 * * * *'), /步长不合法/)
  assert.throws(() => cronNext('0 0 31 2 *', base), /未来一年内没有可执行时间/)
})

test('host-lock: 环境变量优先级、冲突检测、损坏恢复与 PID 归属释放', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tp-lock-test-'))
  const prevLockEnv = process.env.TP_HOST_LOCK_PATH
  const prevCacheEnv = process.env.TESTPILOT_CACHE_DIR
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { stdio: 'ignore' })
  try {
    delete process.env.TP_HOST_LOCK_PATH
    process.env.TESTPILOT_CACHE_DIR = join(dir, 'custom-cache')
    assert.equal(resolveDefaultHostLockPath(), join(dir, 'custom-cache', 'host.lock.json'))

    const explicitPath = join(dir, 'nested', 'explicit.lock.json')
    process.env.TP_HOST_LOCK_PATH = explicitPath
    assert.equal(resolveDefaultHostLockPath(), explicitPath)

    // 写入损坏锁文件应自动覆盖且无冲突
    const first = acquireHostLock('w1', explicitPath)
    assert.equal(first.conflict, null)
    assert.equal(existsSync(explicitPath), true)
    assert.equal(statSync(explicitPath).mode & 0o777, 0o600)

    writeFileSync(explicitPath, '{corrupted', 'utf8')
    assert.equal(acquireHostLock('w1', explicitPath).conflict, null)

    // 模拟另一个存活宿主 PID
    writeFileSync(
      explicitPath,
      JSON.stringify({ pid: sleeper.pid, startedAt: '2026-01-01T00:00:00Z', workerId: 'other' }),
      'utf8',
    )
    const conflictStatus = acquireHostLock('w2', explicitPath)
    assert.equal(conflictStatus.conflict?.pid, sleeper.pid)
    assert.equal(conflictStatus.conflict?.workerId, 'other')

    // 若锁归属其它 PID，releaseHostLock 不应误删
    writeFileSync(explicitPath, JSON.stringify({ pid: sleeper.pid, startedAt: '2026-01-01T00:00:00Z' }), 'utf8')
    releaseHostLock(explicitPath)
    assert.equal(existsSync(explicitPath), true)

    // 归属当前进程时正常清理
    acquireHostLock('self', explicitPath)
    releaseHostLock(explicitPath)
    assert.equal(existsSync(explicitPath), false)
  } finally {
    try {
      sleeper.kill('SIGKILL')
    } catch {
      /* ignore */
    }
    if (prevLockEnv === undefined) delete process.env.TP_HOST_LOCK_PATH
    else process.env.TP_HOST_LOCK_PATH = prevLockEnv
    if (prevCacheEnv === undefined) delete process.env.TESTPILOT_CACHE_DIR
    else process.env.TESTPILOT_CACHE_DIR = prevCacheEnv
    rmSync(dir, { recursive: true, force: true })
  }
})
