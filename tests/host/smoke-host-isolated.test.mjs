/**
 * P1-4 (#511)：在隔离 ANDROID_* / HOME 环境中通过 node:test 运行全量 smoke-host 回归，
 * 确保断言数量零丢失且干净机器上无需手动启靶场即可一条命令通过。
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const execFileAsync = promisify(execFile)
const SMOKE_HOST = fileURLToPath(new URL('../../scripts/smoke-host.mjs', import.meta.url))

test('smoke-host 全量回归（隔离 ANDROID_* / HOME）', { timeout: 120_000 }, async () => {
  const isoDir = mkdtempSync(join(tmpdir(), 'tp-smoke-iso-'))
  try {
    const { stdout } = await execFileAsync(process.execPath, [SMOKE_HOST], {
      env: {
        ...process.env,
        HOME: isoDir,
        ANDROID_HOME: join(isoDir, 'no-android-sdk'),
        ANDROID_SDK_ROOT: join(isoDir, 'no-android-sdk'),
        ANDROID_AVD_HOME: join(isoDir, 'avd'),
        QA_ANDROID_SDK_ROOT: join(isoDir, 'no-android-sdk'),
        TP_ANDROID_SDK_ROOT: join(isoDir, 'no-android-sdk'),
        TESTPILOT_ANDROID_SDK_ROOT: join(isoDir, 'no-android-sdk'),
        TESTPILOT_CACHE_DIR: join(isoDir, 'cache'),
        TP_ARTIFACTS_DIR: join(isoDir, 'artifacts'),
        TP_COUNTER_FILE: join(isoDir, 'counters.json'),
      },
      maxBuffer: 10 * 1024 * 1024,
    })
    assert.match(stdout, /host smoke ok/)
  } finally {
    rmSync(isoDir, { recursive: true, force: true })
  }
})
