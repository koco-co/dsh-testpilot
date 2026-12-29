/**
 * P1-4 (#511) Android 隔离测试：在全新子进程 + 隔离 HOME/ANDROID_* 下模拟无 SDK 干净机器，
 * 验证 #109 镜像目录与删除状态码确定（无 SDK 返回 409，非法 ID 返回 422，AVD 引用返回 409）。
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
const FAKE_HOST_URL = new URL('../helpers/fake-host.mjs', import.meta.url).href

test('无 Android SDK 隔离环境下 #109 镜像目录与删除状态码确定', async () => {
  const isoDir = mkdtempSync(join(tmpdir(), 'tp-android-iso-'))
  const script = `
    import assert from 'node:assert/strict'
    import { mkdirSync, writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    import { startFakeHost } from ${JSON.stringify(FAKE_HOST_URL)}
    const host = await startFakeHost()
    try {
      const res = await host.api('/tp/api/android/images')
      assert.equal(res.status, 200)
      const catalog = res.body.images
      assert.equal(catalog.sdkReady, false)
      assert.ok(catalog.hints.length > 0)

      const bad = await host.api('/tp/api/android/images/bad-id', { method: 'DELETE' })
      assert.equal(bad.status, 422)

      const missing = await host.api('/tp/api/android/images/' + encodeURIComponent('system-images;android-30;default;' + catalog.abi), { method: 'DELETE' })
      assert.equal(missing.status, 409)

      const avdDir = join(process.env.ANDROID_AVD_HOME, 'ci-avd.avd')
      mkdirSync(avdDir, { recursive: true })
      writeFileSync(join(avdDir, 'config.ini'), 'image.sysdir.1=system-images;android-34;google_apis;arm64-v8a/\\n')
      const refDel = await host.api('/tp/api/android/images/' + encodeURIComponent('system-images;android-34;google_apis;arm64-v8a'), { method: 'DELETE' })
      assert.equal(refDel.status, 409)
      assert.match(JSON.stringify(refDel.body), /ci-avd/)
    } finally {
      await host.close()
    }
  `
  try {
    await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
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
    })
    assert.ok(true)
  } finally {
    rmSync(isoDir, { recursive: true, force: true })
  }
})
