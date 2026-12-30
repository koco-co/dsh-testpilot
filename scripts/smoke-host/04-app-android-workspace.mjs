/** smoke-host 子模块：04-app-android-workspace.mjs（从 scripts/smoke-host.mjs 拆分，保持断言顺序与隔离不变）。 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function runAppAndroidAndWorkspace(ctx) {
  const { api, artifactsDir, base, cliJson, createdWorkspaces, cs, expect, llmCalls, token, tp } = ctx

  // v1.7：APP 设备登记 + 脚本资产
  const deviceCreated = await api('/tp/api/devices', {
    method: 'POST',
    body: JSON.stringify({ name: 'Pixel 模拟器', serial: 'emulator-5554', note: 'smoke' }),
  })
  expect(
    deviceCreated.status === 201 && deviceCreated.body.item.id === 'DEV-001',
    `设备创建失败：${JSON.stringify(deviceCreated.body).slice(0, 200)}`,
  )
  expect((await api('/tp/api/devices')).body.items.length === 1, '设备列表异常')
  const devicePatched = await api('/tp/api/devices/DEV-001', {
    method: 'PATCH',
    body: JSON.stringify({ status: 'online' }),
  })
  expect(devicePatched.status === 200 && devicePatched.body.item.status === 'online', '设备状态更新失败')
  const detected = await api('/tp/api/devices/detect')
  expect(detected.status === 200, 'adb 探测接口异常：' + JSON.stringify(detected.body).slice(0, 200))
  expect(
    (detected.body.devices ?? []).every((item) => item.source === 'emulator' || item.source === 'physical'),
    '#111 adb 探测结果应标注设备来源',
  )
  if (detected.body.adb.available) {
    expect(
      typeof detected.body.adb.path === 'string' && detected.body.adb.path.length > 0,
      'adb 可用时应返回可执行文件路径',
    )
  } else {
    expect(
      typeof detected.body.hint === 'string' && detected.body.hint.includes('未找到 adb'),
      'adb 不可用时应给出安装提示',
    )
  }
  const appCreated = await api('/tp/api/appscripts', {
    method: 'POST',
    body: JSON.stringify({ name: '登录流程', platform: 'android', source: 'await driver.$("~login").click()' }),
  })
  expect(
    appCreated.status === 201 && appCreated.body.item.id === 'APP-001',
    `APP 脚本创建失败：${JSON.stringify(appCreated.body).slice(0, 200)}`,
  )
  const appPatched = await api('/tp/api/appscripts/APP-001', {
    method: 'PATCH',
    body: JSON.stringify({ description: 'smoke 更新' }),
  })
  expect(appPatched.status === 200 && appPatched.body.item.description === 'smoke 更新', 'APP 脚本更新失败')
  await api('/tp/api/appscripts/APP-001', { method: 'DELETE' })
  expect((await api('/tp/api/appscripts')).body.items.length === 0, 'APP 脚本删除失败')
  await api('/tp/api/devices/DEV-001', { method: 'DELETE' })
  expect((await api('/tp/api/devices')).body.items.length === 0, '设备删除失败')
  console.log(`- v1.7: 设备=DEV-001 adb可用=${detected.body.adb.available ? 'yes' : 'no'} 脚本=APP-001 更新/删除=ok`)

  // #108：Android 工具链探测与 SDK 引导安装
  const androidToolchain = await api('/tp/api/android/toolchain')
  expect(
    androidToolchain.status === 200 && androidToolchain.body.toolchain,
    '#108 工具链探测失败：' + JSON.stringify(androidToolchain.body).slice(0, 300),
  )
  const androidInfo = androidToolchain.body.toolchain
  expect(typeof androidInfo.platform === 'string' && typeof androidInfo.arch === 'string', '#108 工具链平台信息缺失')
  expect(
    androidInfo.java && typeof androidInfo.java.compatible === 'boolean' && Array.isArray(androidInfo.javaCandidates),
    '#108 JDK 探测结构异常',
  )
  expect(
    androidInfo.sdk &&
      typeof androidInfo.sdk.root === 'string' &&
      androidInfo.sdk.root.length > 0 &&
      typeof androidInfo.sdk.managed === 'boolean',
    '#108 SDK 探测结构异常',
  )
  expect(
    Array.isArray(androidInfo.hints) && typeof androidInfo.scrcpy?.available === 'boolean',
    '#108 工具链提示或投屏探测结构异常',
  )
  const licenseRejected = await api('/tp/api/android/sdk/bootstrap', { method: 'POST', body: JSON.stringify({}) })
  expect(
    licenseRejected.status === 422 && JSON.stringify(licenseRejected.body).includes('许可'),
    '#108 未确认许可应 422：' + JSON.stringify(licenseRejected.body).slice(0, 200),
  )
  const relativeJava = await api('/tp/api/android/sdk/bootstrap', {
    method: 'POST',
    body: JSON.stringify({ acceptLicense: true, javaPath: 'relative/java' }),
  })
  expect(
    relativeJava.status === 422 && JSON.stringify(relativeJava.body).includes('绝对路径'),
    '#108 相对 JDK 路径应 422：' + JSON.stringify(relativeJava.body).slice(0, 200),
  )
  const badJava = await api('/tp/api/android/sdk/bootstrap', {
    method: 'POST',
    body: JSON.stringify({ acceptLicense: true, javaPath: '/nonexistent/bin/java' }),
  })
  expect(badJava.status === 422, '#108 不在探测结果的 JDK 应 422，实际 ' + badJava.status)
  const missingJob = await api('/tp/api/android/jobs/AJOB-NOPE')
  expect(missingJob.status === 404, '#108 未知安装任务应 404，实际 ' + missingJob.status)
  console.log(
    '- #108: 平台=' +
      androidInfo.platform +
      '/' +
      androidInfo.arch +
      ' Java=' +
      (androidInfo.java.available
        ? androidInfo.java.version + '(' + (androidInfo.java.compatible ? '兼容' : '过低') + ')'
        : '缺失') +
      ' SDK来源=' +
      androidInfo.sdk.source +
      ' 许可未确认=422 非法路径=422',
  )

  // #109：Android 系统镜像目录（稳定渠道）与下载/删除
  const androidImages = await api('/tp/api/android/images')
  expect(
    androidImages.status === 200 && androidImages.body.images,
    '#109 系统镜像目录读取失败：' + JSON.stringify(androidImages.body).slice(0, 300),
  )
  const imageCatalog = androidImages.body.images
  expect(
    typeof imageCatalog.sdkReady === 'boolean' &&
      typeof imageCatalog.abi === 'string' &&
      typeof imageCatalog.platform === 'string',
    '#109 镜像目录结构异常',
  )
  expect(
    Array.isArray(imageCatalog.installed) && Array.isArray(imageCatalog.available) && Array.isArray(imageCatalog.hints),
    '#109 镜像列表结构异常',
  )
  expect(imageCatalog.disk && typeof imageCatalog.disk.path === 'string', '#109 镜像目录缺少磁盘信息')
  if (imageCatalog.sdkReady) {
    const allImages = imageCatalog.installed.concat(imageCatalog.available)
    expect(
      allImages.every(
        (item) =>
          typeof item.id === 'string' &&
          /^system-images;android-\d+;[a-z_]+;(arm64-v8a|x86_64)$/.test(item.id) &&
          item.abi === imageCatalog.abi &&
          typeof item.installed === 'boolean' &&
          typeof item.displayName === 'string',
      ),
      '#109 镜像条目字段异常：' + JSON.stringify(allImages[0] ?? null).slice(0, 200),
    )
  } else {
    expect(imageCatalog.hints.length > 0, '#109 未就绪 SDK 应给出引导提示')
  }
  const badImageInstall = await api('/tp/api/android/images/not-a-real-image/install', { method: 'POST' })
  expect(badImageInstall.status === 422, '#109 非法镜像标识安装应 422，实际 ' + badImageInstall.status)
  const badImageRemove = await api('/tp/api/android/images/not-a-real-image', { method: 'DELETE' })
  expect(badImageRemove.status === 422, '#109 非法镜像标识删除应 422，实际 ' + badImageRemove.status)
  const missingImageRemove = await api(
    '/tp/api/android/images/' + encodeURIComponent('system-images;android-30;default;' + imageCatalog.abi),
    { method: 'DELETE' },
  )
  // 无 SDK 时宿主先返回 409（未安装 Android 运行环境），SDK 就绪时才检查镜像不存在并返回 404。
  const expectedMissingImageRemoveStatus = imageCatalog.sdkReady ? 404 : 409
  expect(
    missingImageRemove.status === expectedMissingImageRemoveStatus,
    `#109 未安装镜像删除应 ${expectedMissingImageRemoveStatus}，实际 ${missingImageRemove.status}`,
  )
  // AVD 引用保护：伪造 ~/.android/avd 下的设备配置指向该镜像，删除时必须 409 并列出设备名。
  const avdHomeBackup = process.env.ANDROID_AVD_HOME
  const fakeAvdHome = join(tmpdir(), `dsh-tp-smoke-avd-${process.pid}`)
  mkdirSync(join(fakeAvdHome, 'smoke-avd.avd'), { recursive: true })
  writeFileSync(
    join(fakeAvdHome, 'smoke-avd.avd', 'config.ini'),
    'image.sysdir.1=system-images;android-34;google_apis;arm64-v8a/\n',
  )
  process.env.ANDROID_AVD_HOME = fakeAvdHome
  try {
    const referencedRemove = await api(
      '/tp/api/android/images/' + encodeURIComponent('system-images;android-34;google_apis;arm64-v8a'),
      { method: 'DELETE' },
    )
    expect(
      referencedRemove.status === 409 && JSON.stringify(referencedRemove.body).includes('smoke-avd'),
      '#109 被 AVD 引用的镜像删除应 409 并列出设备名：' +
        referencedRemove.status +
        ' ' +
        JSON.stringify(referencedRemove.body).slice(0, 200),
    )
  } finally {
    if (avdHomeBackup === undefined) delete process.env.ANDROID_AVD_HOME
    else process.env.ANDROID_AVD_HOME = avdHomeBackup
    rmSync(fakeAvdHome, { recursive: true, force: true })
  }
  console.log(
    '- #109: 镜像目录=' +
      (imageCatalog.sdkReady
        ? '就绪(' + imageCatalog.installed.length + ' 已安装/' + imageCatalog.available.length + ' 可下载)'
        : '未就绪') +
      ' abi=' +
      imageCatalog.abi +
      ' 非法ID=422 未安装=404 AVD引用=409',
  )

  // #110：Android 虚拟设备（AVD）创建 / 改名 / 删除 / 默认选择与来源识别
  const avdsList = await api('/tp/api/android/avds')
  expect(
    avdsList.status === 200 && avdsList.body.avds,
    '#110 虚拟设备列表读取失败：' + JSON.stringify(avdsList.body).slice(0, 300),
  )
  const avdCatalog = avdsList.body.avds
  expect(
    typeof avdCatalog.sdkReady === 'boolean' && Array.isArray(avdCatalog.avds) && Array.isArray(avdCatalog.hints),
    '#110 虚拟设备列表结构异常',
  )
  expect(
    typeof avdCatalog.avdHome === 'string' && 'defaultAvd' in avdCatalog,
    '#110 虚拟设备列表缺少 avdHome/defaultAvd',
  )
  expect(
    avdCatalog.avds.every(
      (item) =>
        typeof item.name === 'string' &&
        typeof item.path === 'string' &&
        (item.source === 'plugin' || item.source === 'android-studio') &&
        typeof item.running === 'boolean',
    ),
    '#110 虚拟设备条目字段异常：' + JSON.stringify(avdCatalog.avds[0] ?? null).slice(0, 300),
  )
  const androidProfiles = await api('/tp/api/android/device-profiles')
  expect(
    androidProfiles.status === 200 && Array.isArray(androidProfiles.body.profiles),
    '#110 机型档案读取失败：' + JSON.stringify(androidProfiles.body).slice(0, 200),
  )
  const badAvdCreate = await api('/tp/api/android/avds', {
    method: 'POST',
    body: JSON.stringify({
      name: 'bad/name',
      imageId: 'system-images;android-34;default;arm64-v8a',
      deviceProfile: 'medium_phone',
      ramMb: 4096,
      diskGb: 4,
    }),
  })
  expect(badAvdCreate.status === 422, '#110 非法虚拟设备名称应 422，实际 ' + badAvdCreate.status)
  const missingAvdRename = await api('/tp/api/android/avds/NO_SUCH_AVD', {
    method: 'PATCH',
    body: JSON.stringify({ name: 'NOPE_AVD' }),
  })
  // #116：宿主先判断 SDK 就绪（409）再查设备是否存在（404）；无 SDK 的 CI runner 上应接受 409。
  const expectedMissingAvdRenameStatus = avdCatalog.sdkReady ? 404 : 409
  expect(
    missingAvdRename.status === expectedMissingAvdRenameStatus,
    '#110 不存在的虚拟设备改名应 ' +
      expectedMissingAvdRenameStatus +
      '（SDK' +
      (avdCatalog.sdkReady ? '就绪' : '未就绪') +
      '），实际 ' +
      missingAvdRename.status,
  )
  if (avdCatalog.sdkReady && imageCatalog.installed.length > 0 && androidProfiles.body.profiles.length > 0) {
    const smokeAvdName = 'smoke_avd_' + process.pid
    const smokeAvdImage = imageCatalog.installed[0].id
    const smokeAvdProfile = androidProfiles.body.profiles[0].id
    const createdAvd = await api('/tp/api/android/avds', {
      method: 'POST',
      body: JSON.stringify({
        name: smokeAvdName,
        imageId: smokeAvdImage,
        deviceProfile: smokeAvdProfile,
        ramMb: 4096,
        diskGb: 4,
      }),
    })
    expect(
      createdAvd.status === 201 && createdAvd.body.avd && createdAvd.body.avd.name === smokeAvdName,
      '#110 创建虚拟设备失败：' + createdAvd.status + ' ' + JSON.stringify(createdAvd.body).slice(0, 300),
    )
    expect(
      createdAvd.body.avd.source === 'plugin' && createdAvd.body.avd.ramMb === 4096 && createdAvd.body.avd.diskGb === 4,
      '#110 创建结果参数异常：' + JSON.stringify(createdAvd.body.avd).slice(0, 300),
    )
    const afterCreate = await api('/tp/api/android/avds')
    expect(
      afterCreate.body.avds.avds.some((item) => item.name === smokeAvdName),
      '#110 创建后列表未包含新虚拟设备',
    )
    const duplicatedAvd = await api('/tp/api/android/avds', {
      method: 'POST',
      body: JSON.stringify({
        name: smokeAvdName,
        imageId: smokeAvdImage,
        deviceProfile: smokeAvdProfile,
        ramMb: 2048,
        diskGb: 2,
      }),
    })
    expect(duplicatedAvd.status === 422, '#110 重名虚拟设备应 422，实际 ' + duplicatedAvd.status)
    const renamedAvd = await api('/tp/api/android/avds/' + encodeURIComponent(smokeAvdName), {
      method: 'PATCH',
      body: JSON.stringify({ name: smokeAvdName + '_r' }),
    })
    expect(
      renamedAvd.status === 200 && renamedAvd.body.avd.name === smokeAvdName + '_r',
      '#110 虚拟设备改名失败：' + renamedAvd.status + ' ' + JSON.stringify(renamedAvd.body).slice(0, 300),
    )
    const defaultSet = await api('/tp/api/android/avds/' + encodeURIComponent(smokeAvdName + '_r') + '/default', {
      method: 'POST',
    })
    expect(
      defaultSet.status === 200 && defaultSet.body.defaultAvd === smokeAvdName + '_r',
      '#110 设置默认虚拟设备失败：' + defaultSet.status,
    )
    const afterDefault = await api('/tp/api/android/avds')
    expect(
      afterDefault.body.avds.avds.find((item) => item.name === smokeAvdName + '_r').isDefault === true,
      '#110 默认虚拟设备未在列表中标记',
    )
    const removedAvd = await api('/tp/api/android/avds/' + encodeURIComponent(smokeAvdName + '_r'), {
      method: 'DELETE',
    })
    expect(
      removedAvd.status === 200 && removedAvd.body.result.removed === true,
      '#110 删除虚拟设备失败：' + removedAvd.status + ' ' + JSON.stringify(removedAvd.body).slice(0, 300),
    )
    const afterRemove = await api('/tp/api/android/avds')
    expect(
      !afterRemove.body.avds.avds.some((item) => item.name === smokeAvdName + '_r'),
      '#110 删除后列表仍包含虚拟设备',
    )
    console.log(
      '- #110: 列表结构=ok 机型档案=' +
        androidProfiles.body.profiles.length +
        ' 非法名=422 不存在=' +
        expectedMissingAvdRenameStatus +
        ' 重名=422 创建/改名/默认/删除=ok',
    )
  } else {
    console.log(
      '- #110: 列表结构=ok 机型档案=' +
        androidProfiles.body.profiles.length +
        ' 非法名=422 不存在=' +
        expectedMissingAvdRenameStatus +
        '（无已安装镜像，跳过真实 CRUD）',
    )
  }

  // #111：Android 模拟器启动 / 停止 / 会话
  const sessionsList = await api('/tp/api/android/sessions')
  expect(
    sessionsList.status === 200 && Array.isArray(sessionsList.body.sessions),
    '#111 模拟器会话列表读取失败：' + JSON.stringify(sessionsList.body).slice(0, 300),
  )
  expect(
    sessionsList.body.sessions.every(
      (item) =>
        typeof item.name === 'string' &&
        'serial' in item &&
        (item.logPath === null || typeof item.logPath === 'string') &&
        (item.state === 'booting' || item.state === 'online' || item.state === 'offline' || item.state === 'orphan'),
    ),
    '#111 模拟器会话条目字段异常：' + JSON.stringify(sessionsList.body.sessions[0] ?? null).slice(0, 300),
  )
  const badSessionStart = await api('/tp/api/android/avds/NO_SUCH_AVD/start', { method: 'POST' })
  expect(badSessionStart.status === 422, '#111 启动不存在的虚拟设备应 422，实际 ' + badSessionStart.status)
  const badSessionStop = await api('/tp/api/android/avds/NO_SUCH_AVD/stop', { method: 'POST' })
  expect(badSessionStop.status === 404, '#111 停止不存在的虚拟设备应 404，实际 ' + badSessionStop.status)
  const missingSessionJob = await api('/tp/api/android/jobs/ASESS-NOPE')
  expect(missingSessionJob.status === 404, '#111 未知模拟器任务应 404，实际 ' + missingSessionJob.status)
  let idleStopChecked = false
  const idleAvd = avdCatalog.avds.find(
    (item) => !item.running && !sessionsList.body.sessions.some((session) => session.name === item.name),
  )
  if (idleAvd && avdCatalog.sdkReady) {
    const idleStop = await api('/tp/api/android/avds/' + encodeURIComponent(idleAvd.name) + '/stop', { method: 'POST' })
    expect(idleStop.status === 409, '#111 停止未运行的虚拟设备应 409，实际 ' + idleStop.status)
    idleStopChecked = true
  }
  console.log('- #111: 会话列表=ok 未知AVD启动=422 停止=404 未知任务=404' + (idleStopChecked ? ' 未运行停止=409' : ''))

  // #43：Android 设备投屏、触控与截图契约（adb 缺失或设备未连接时应返回可轮询空态，不伪造画面）
  const screenMissingSerial = await api('/tp/api/android/screen')
  expect(screenMissingSerial.status === 422, '#43 画面接口缺少 serial 应 422，实际 ' + screenMissingSerial.status)
  const screenBadSerial = await api('/tp/api/android/screen?serial=' + encodeURIComponent('bad/serial!'))
  expect(screenBadSerial.status === 422, '#43 画面接口非法序列号应 422，实际 ' + screenBadSerial.status)
  const screenUnknown = await api('/tp/api/android/screen?serial=emulator-99999')
  expect(
    screenUnknown.status === 200 && screenUnknown.body.screen && screenUnknown.body.screen.available === false,
    '#43 未知设备画面应返回可轮询空态：' +
      screenUnknown.status +
      ' ' +
      JSON.stringify(screenUnknown.body).slice(0, 300),
  )
  expect(
    typeof screenUnknown.body.screen.reason === 'string' &&
      screenUnknown.body.screen.reason.length > 0 &&
      screenUnknown.body.screen.serial === 'emulator-99999' &&
      screenUnknown.body.screen.source === 'emulator',
    '#43 空态缺少中文原因或字段异常：' + JSON.stringify(screenUnknown.body.screen).slice(0, 300),
  )
  const inputMissingSerial = await api('/tp/api/android/input', {
    method: 'POST',
    body: JSON.stringify({ action: 'tap', x: 1, y: 1 }),
  })
  expect(inputMissingSerial.status === 422, '#43 输入接口缺少 serial 应 422，实际 ' + inputMissingSerial.status)
  const inputBadAction = await api('/tp/api/android/input', {
    method: 'POST',
    body: JSON.stringify({ serial: 'emulator-99999', action: 'explode' }),
  })
  expect(inputBadAction.status === 422, '#43 不支持的输入操作应 422，实际 ' + inputBadAction.status)
  const screenshotUnknown = await api('/tp/api/android/screenshot', {
    method: 'POST',
    body: JSON.stringify({ serial: 'emulator-99999' }),
  })
  expect(screenshotUnknown.status === 409, '#43 未知设备截图应 409，实际 ' + screenshotUnknown.status)
  const screenshotMissingSerial = await api('/tp/api/android/screenshot', { method: 'POST', body: JSON.stringify({}) })
  expect(
    screenshotMissingSerial.status === 422,
    '#43 截图接口缺少 serial 应 422，实际 ' + screenshotMissingSerial.status,
  )
  console.log('- #43: 画面缺参/非法序列号=422 未知设备空态=200 输入缺参/非法动作=422 截图未知设备=409 缺参=422')

  // #150：scrcpy 高帧率投屏流状态探测、参数校验与无依赖/离线降级单测
  const streamStatus = await api('/tp/api/android/stream/status')
  expect(
    streamStatus.status === 200 &&
      streamStatus.body.ok === true &&
      typeof streamStatus.body.available === 'boolean' &&
      streamStatus.body.scrcpy &&
      typeof streamStatus.body.scrcpy.available === 'boolean' &&
      (streamStatus.body.reason === null || typeof streamStatus.body.reason === 'string'),
    `#150 投屏流能力探测返回异常：${streamStatus.status} ${JSON.stringify(streamStatus.body).slice(0, 300)}`,
  )
  const streamMissingSerial = await api('/tp/api/android/stream')
  expect(streamMissingSerial.status === 422, `#150 投屏流缺 serial 应 422，实际 ${streamMissingSerial.status}`)
  const streamBadSerial = await api('/tp/api/android/stream?serial=' + encodeURIComponent('bad/serial!'))
  expect(streamBadSerial.status === 422, `#150 投屏流非法 serial 应 422，实际 ${streamBadSerial.status}`)
  const streamOffline = await api('/tp/api/android/stream?serial=emulator-99999')
  expect(
    (streamOffline.status === 409 || streamOffline.status === 503) &&
      streamOffline.body.ok === false &&
      typeof streamOffline.body.error === 'string' &&
      streamOffline.body.error.length > 0,
    `#150 投屏流离线/缺依赖应返回 409/503 与中文原因，实际 ${streamOffline.status} ${JSON.stringify(streamOffline.body).slice(0, 300)}`,
  )
  {
    const { build } = await import('esbuild')
    const streamBundle = await build({
      entryPoints: [new URL('../../src/host/android/stream.ts', import.meta.url).pathname],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
    })
    const { createAndroidStreamService } = await import(
      `data:text/javascript;base64,${Buffer.from(streamBundle.outputFiles[0].text).toString('base64')}`
    )
    const fallbackSvc = createAndroidStreamService({
      probe: async () => ({
        sdk: { adb: '/usr/bin/adb', root: '/tmp/sdk' },
        scrcpy: { available: false, path: null },
      }),
    })
    const fallbackCap = await fallbackSvc.capability()
    expect(
      fallbackCap.available === false &&
        typeof fallbackCap.reason === 'string' &&
        fallbackCap.reason.includes('adb 轮询'),
      `#150 缺 scrcpy 时 capability 应降级提示 adb 轮询：${JSON.stringify(fallbackCap)}`,
    )
    let mockStatus = 0
    let mockBody = ''
    const mockRes = {
      set statusCode(v) {
        mockStatus = v
      },
      get statusCode() {
        return mockStatus
      },
      setHeader() {},
      end(chunk) {
        mockBody = String(chunk ?? '')
      },
    }
    await fallbackSvc.stream('emulator-5554', { on() {} }, mockRes)
    const parsedFallback = JSON.parse(mockBody || '{}')
    expect(
      mockStatus === 503 && parsedFallback.ok === false && String(parsedFallback.error ?? '').includes('adb 轮询'),
      `#150 缺 scrcpy 时 stream 应返回 503 降级原因：${mockStatus} ${mockBody}`,
    )
    const noAdbSvc = createAndroidStreamService({
      probe: async () => ({
        sdk: { adb: null, root: null },
        scrcpy: { available: false, path: null },
      }),
    })
    const noAdbCap = await noAdbSvc.capability()
    expect(
      noAdbCap.available === false && String(noAdbCap.reason ?? '').includes('adb'),
      `#150 缺 adb 时 capability 应提示缺少 adb：${JSON.stringify(noAdbCap)}`,
    )
  }
  console.log(
    `- #150: stream/status=200(available=${streamStatus.body.available}) 缺参/非法=422 离线/降级=${streamOffline.status} 缺scrcpy/adb单测=503/降级ok`,
  )

  // #147：APK 拖拽上传超 1 MB 载荷回归（突破默认 1 MB readJson 上限，直达业务校验而非 413）
  {
    const over1MbBase64 = Buffer.alloc(1_200_000, 0x41).toString('base64')
    const nonApkLarge = await api('/tp/api/android/apps/install', {
      method: 'POST',
      body: JSON.stringify({ serial: 'emulator-5554', fileName: 'oversize-147.txt', base64: over1MbBase64 }),
    })
    expect(
      nonApkLarge.status === 422 && String(nonApkLarge.body?.error ?? '').includes('.apk'),
      `#147 超 1 MB 非 .apk 上传应由业务层返回 422 而非 413，实际 ${nonApkLarge.status} ${JSON.stringify(nonApkLarge.body).slice(0, 200)}`,
    )
    const apkLargeOffline = await api('/tp/api/android/apps/install', {
      method: 'POST',
      body: JSON.stringify({ serial: 'emulator-59999', fileName: 'large-147.apk', base64: over1MbBase64 }),
    })
    const noAdb422 = apkLargeOffline.status === 422 && String(apkLargeOffline.body?.error ?? '').includes('未找到 adb')
    expect(
      apkLargeOffline.status !== 413 && (apkLargeOffline.status === 409 || apkLargeOffline.status === 503 || noAdb422),
      `#147 超 1 MB .apk 上传不应被 1 MB 上限 413 拦截，应返回 409/503 或无 adb 的 422，实际 ${apkLargeOffline.status} ${JSON.stringify(apkLargeOffline.body).slice(0, 200)}`,
    )
    const nonHttpsUrl = await api('/tp/api/android/apps/install', {
      method: 'POST',
      body: JSON.stringify({ serial: 'emulator-5554', url: 'http://127.0.0.1:9999/demo.apk' }),
    })
    expect(
      nonHttpsUrl.status === 422 && String(nonHttpsUrl.body?.error ?? '').includes('https://'),
      `#147 非 https:// APK 下载地址应返回 422，实际 ${nonHttpsUrl.status} ${JSON.stringify(nonHttpsUrl.body).slice(0, 200)}`,
    )
    console.log(`- #147: >1MB Base64 上传穿透默认上限(nonApk=422, offline=${apkLargeOffline.status}) 非HTTPS=422 ok`)
  }

  // v1.14：APP 公共流程 + 串行套件（kind=app 资产编排，执行依赖 Appium 返回 422）
  const aflowCreated = await api('/tp/api/appflows', {
    method: 'POST',
    body: JSON.stringify({
      name: '登录并进入首页',
      description: 'smoke',
      content: '1. 打开 App\n2. 输入账号密码\n3. 点击登录',
    }),
  })
  expect(
    aflowCreated.status === 201 && aflowCreated.body.item.id === 'AFLOW-001',
    `APP 公共流程创建失败：${JSON.stringify(aflowCreated.body).slice(0, 200)}`,
  )
  const aflowList = await api('/tp/api/appflows')
  expect(
    aflowList.body.items.length === 1 && aflowList.body.items[0].content.includes('点击登录'),
    'APP 公共流程列表/内容异常',
  )
  const aflowPatched = await api('/tp/api/appflows/AFLOW-001', {
    method: 'PATCH',
    body: JSON.stringify({ description: 'smoke2' }),
  })
  expect(aflowPatched.status === 200 && aflowPatched.body.item.description === 'smoke2', 'APP 公共流程更新失败')
  const appSuiteScript = await api('/tp/api/appscripts', {
    method: 'POST',
    body: JSON.stringify({ name: '登录脚本', platform: 'android', source: '// smoke app script' }),
  })
  expect(appSuiteScript.status === 201, `APP 套件脚本创建失败：${JSON.stringify(appSuiteScript.body).slice(0, 200)}`)
  const appScriptId = appSuiteScript.body.item.id
  const appSuiteCreated = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: '登录串行套件', description: 'smoke', kind: 'app', appScriptIds: [appScriptId] }),
  })
  expect(
    appSuiteCreated.status === 201 &&
      appSuiteCreated.body.item.kind === 'app' &&
      appSuiteCreated.body.item.appScriptIds[0] === appScriptId,
    `APP 串行套件创建失败：${JSON.stringify(appSuiteCreated.body).slice(0, 300)}`,
  )
  const appSuitePatched = await api(`/tp/api/suites/${appSuiteCreated.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ description: 'smoke2' }),
  })
  expect(appSuitePatched.status === 200 && appSuitePatched.body.item.description === 'smoke2', 'APP 串行套件更新失败')
  const appSuiteBadScript = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: '坏套件', kind: 'app', appScriptIds: ['APP-999'] }),
  })
  expect(appSuiteBadScript.status === 404, `引用不存在脚本应 404，实际 ${appSuiteBadScript.status}`)
  const noProfileBlocked = await api(`/tp/api/appscripts/${appScriptId}/run`, {
    method: 'POST',
    body: JSON.stringify({ deviceId: 'emulator-5554', appiumUrl: 'http://127.0.0.1:47999' }),
  })
  expect(
    noProfileBlocked.status === 403 && noProfileBlocked.body.code === 'APP_PROFILE_REQUIRED',
    `无应用档案应阻断 APP 执行：${JSON.stringify(noProfileBlocked.body)}`,
  )
  const testAppProf = await api('/tp/api/app/profiles', {
    method: 'POST',
    body: JSON.stringify({ name: '冒烟测试档案', packageName: 'com.example.smoke', envTag: 'test' }),
  })
  expect(testAppProf.status === 201, `创建测试应用档案失败：${testAppProf.status}`)
  const appSuiteRun = await api(`/tp/api/suites/${appSuiteCreated.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({ appiumUrl: 'http://127.0.0.1:47999' }),
  })
  expect(
    appSuiteRun.status === 422 && String(appSuiteRun.body.error).includes('Appium'),
    `APP 套件执行应 422 并说明 Appium 依赖，实际 ${appSuiteRun.status}`,
  )
  const appSuiteList = await api('/tp/api/suites?kind=app')
  expect(
    appSuiteList.body.items.length === 1 && appSuiteList.body.items[0].id === appSuiteCreated.body.item.id,
    'APP 串行套件列表异常',
  )
  const overviewV14 = await api('/tp/api/overview')
  expect(overviewV14.body.counts.appFlows === 1, `overview.appFlows 应为 1，实际 ${overviewV14.body.counts.appFlows}`)
  const appFlowDeleted = await api('/tp/api/appflows/AFLOW-001', { method: 'DELETE' })
  expect(appFlowDeleted.status === 200, 'APP 公共流程删除失败')
  expect((await api('/tp/api/appflows')).body.items.length === 0, 'APP 公共流程清理失败')
  console.log(
    `- v1.14: 公共流程=AFLOW-001 串行套件=${appSuiteCreated.body.item.id} 脚本=${appScriptId} 引用校验=404 执行=422(Appium)`,
  )

  // #165：Appium 状态查询 + APP 脚本/串行套件端到端执行（本机 W3C WebDriver 桩）
  {
    const appiumStatus = await api('/tp/api/app/appium/status')
    expect(appiumStatus.status === 200 && Boolean(appiumStatus.body.status?.managedDir), 'Appium 状态查询失败')
    const { createServer } = await import('node:http')
    const mockWd = createServer((req, res) => {
      const urlPath = req.url || '/'
      res.setHeader('content-type', 'application/json')
      if (req.method === 'GET' && urlPath === '/status') {
        res.end(JSON.stringify({ value: { ready: true, message: 'mock appium ready' } }))
        return
      }
      if (req.method === 'POST' && urlPath === '/session') {
        res.end(JSON.stringify({ value: { sessionId: 'mock-session-1', capabilities: {} } }))
        return
      }
      if (req.method === 'POST' && urlPath.endsWith('/element')) {
        res.end(JSON.stringify({ value: { 'element-6066-11e4-a52e-4f735466cecf': 'el-1' } }))
        return
      }
      if (req.method === 'POST' && urlPath.endsWith('/click')) {
        res.end(JSON.stringify({ value: null }))
        return
      }
      if (req.method === 'GET' && urlPath.endsWith('/screenshot')) {
        // 1x1 PNG base64
        res.end(
          JSON.stringify({
            value: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          }),
        )
        return
      }
      if (req.method === 'DELETE' && urlPath.startsWith('/session/')) {
        res.end(JSON.stringify({ value: null }))
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ value: { error: 'unknown command', message: urlPath } }))
    })
    await new Promise((resolveListen) => mockWd.listen(0, '127.0.0.1', resolveListen))
    const mockPort = mockWd.address().port
    const mockAppiumUrl = `http://127.0.0.1:${mockPort}`
    try {
      const devCreated = await api('/tp/api/devices', {
        method: 'POST',
        body: JSON.stringify({ name: 'Mock Android', platform: 'android', serial: 'emulator-5554', status: 'online' }),
      })
      expect(devCreated.status === 201, `登记模拟设备失败：${devCreated.status}`)
      await api(`/tp/api/appscripts/${appScriptId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          source: `export default async function ({ driver, step, assert }) {
  await step('点击登录', async () => { await driver.$('~login').click() })
  assert(true, 'ok')
}`,
        }),
      })
      const appRunRes = await api(`/tp/api/appscripts/${appScriptId}/run`, {
        method: 'POST',
        body: JSON.stringify({
          deviceId: 'emulator-5554',
          appiumUrl: mockAppiumUrl,
          appProfileId: testAppProf.body.item.id,
        }),
      })
      expect(
        appRunRes.status === 200 && appRunRes.body.run?.status === 'passed',
        `APP 脚本执行应通过，实际 ${appRunRes.status} ${JSON.stringify(appRunRes.body)}`,
      )
      const pngArtifact = appRunRes.body.run.artifacts.find((a) => a.endsWith('final.png'))
      expect(appRunRes.body.run.kind === 'app' && Boolean(pngArtifact), 'APP 运行记录应包含截图证据')
      const shotRes = await fetch(`${base}/tp/api/artifacts/${appRunRes.body.run.id}/${pngArtifact}`, {
        headers: { 'x-tp-token': token },
      })
      expect(shotRes.status === 200, `APP 截图证据读取失败：${shotRes.status}`)
      const suiteRunRes = await api(`/tp/api/suites/${appSuiteCreated.body.item.id}/run`, {
        method: 'POST',
        body: JSON.stringify({ deviceId: 'emulator-5554', appiumUrl: mockAppiumUrl }),
      })
      expect(
        suiteRunRes.status === 200 &&
          suiteRunRes.body.results?.length === 1 &&
          suiteRunRes.body.results[0].status === 'passed',
        `APP 串行套件执行失败：${JSON.stringify(suiteRunRes.body)}`,
      )
      console.log(
        `- #165: Appium 状态=${appiumStatus.status} 单脚本=${appRunRes.body.run.id}(passed) 串行套件=${suiteRunRes.body.results[0].runId}`,
      )
    } finally {
      await new Promise((resolveClose) => mockWd.close(resolveClose))
    }
  }

  // v1.15：服务器数据采集（Prometheus 兼容 HTTP 数据源，靶场 /metrics 桩）
  const collectorCreate = await api('/tp/api/perf/collectors', {
    method: 'POST',
    body: JSON.stringify({ name: '本机靶场指标', description: 'smoke', baseUrl: 'http://127.0.0.1:4173/metrics' }),
  })
  expect(
    collectorCreate.status === 201 && /^PCOLL-\d{3,}$/.test(collectorCreate.body.item.id),
    `采集器创建失败：${JSON.stringify(collectorCreate.body).slice(0, 200)}`,
  )
  const collectorId = collectorCreate.body.item.id
  const collectorList = await api('/tp/api/perf/collectors')
  expect(collectorList.body.items.length === 1 && collectorList.body.items[0].id === collectorId, '采集器列表异常')
  const collectorTest = await api(`/tp/api/perf/collectors/${collectorId}/test`, { method: 'POST' })
  expect(
    collectorTest.status === 200 &&
      collectorTest.body.ok === true &&
      collectorTest.body.samples > 0 &&
      collectorTest.body.series > 0,
    `采集器连接测试失败：${JSON.stringify(collectorTest.body).slice(0, 300)}`,
  )
  const collectorQuery = await api(`/tp/api/perf/collectors/${collectorId}/query`, {
    method: 'POST',
    body: JSON.stringify({ expr: 'network', rangeSeconds: 300, stepSeconds: 60 }),
  })
  expect(
    collectorQuery.status === 200 && collectorQuery.body.series.length > 0 && collectorQuery.body.stats.count > 0,
    `采集器查询失败：${JSON.stringify(collectorQuery.body).slice(0, 300)}`,
  )
  const collectorBadBase = await api('/tp/api/perf/collectors', {
    method: 'POST',
    body: JSON.stringify({ name: '外部地址', baseUrl: 'http://example.com/metrics' }),
  })
  expect(collectorBadBase.status === 422, `非白名单采集器地址应 422，实际 ${collectorBadBase.status}`)
  const collectorPanel = await api(`/tp/api/perf/collectors/${collectorId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      panels: [{ id: 'PANEL-001', name: '网卡流量', expr: 'network', category: 'network', unit: 'MiB/s' }],
    }),
  })
  expect(collectorPanel.status === 200 && collectorPanel.body.item.panels.length === 1, '采集器面板保存失败')
  const collectorDeleted = await api(`/tp/api/perf/collectors/${collectorId}`, { method: 'DELETE' })
  expect(collectorDeleted.status === 200, '采集器删除失败')
  expect((await api('/tp/api/perf/collectors')).body.items.length === 0, '采集器清理失败')
  console.log(
    `- v1.15: 采集器=${collectorId} 连接测试=${collectorTest.body.samples} 采样点 查询序列=${collectorQuery.body.series.length} 非白名单=422 面板=PANEL-001`,
  )

  /* ---------- v1.8：依赖手工映射 / 批量状态 / newman 导入 / 节点流数据驱动 ---------- */
  const manualMap = await api('/tp/api/dependencies/mappings', {
    method: 'POST',
    body: JSON.stringify({
      sourceInterfaceId: 'API-009',
      sourceField: 'data.items[].product_id',
      targetInterfaceId: 'API-010',
      targetParam: 'product_id',
      targetIn: 'path',
      note: '冒烟手工映射',
    }),
  })
  expect(
    manualMap.status === 201 && /^MAP-[A-Z0-9]{4,16}$/.test(manualMap.body.item.id),
    `手工映射创建失败：${JSON.stringify(manualMap.body)}`,
  )
  const depsManual = await api('/tp/api/dependencies')
  expect(depsManual.body.stats.verifiedCount === 1, `手工映射计数错误：${JSON.stringify(depsManual.body.stats)}`)
  expect(
    depsManual.body.mappings.some((item) => item.id === manualMap.body.item.id && item.status === 'manual'),
    '图谱中缺少手工映射',
  )
  const delMap = await api(`/tp/api/dependencies/mappings/${manualMap.body.item.id}`, { method: 'DELETE' })
  expect(delMap.status === 200, '删除手工映射失败')
  const depsAfterDelete = await api('/tp/api/dependencies')
  expect(depsAfterDelete.body.stats.verifiedCount === 0, '删除手工映射后计数未恢复')

  const bulkTp = await api('/tp/api/testpoints/bulk', {
    method: 'PATCH',
    body: JSON.stringify({ ids: [tp.body.item.id], status: 'confirmed' }),
  })
  expect(bulkTp.status === 200 && bulkTp.body.updated === 1, `批量确认测试点失败：${JSON.stringify(bulkTp.body)}`)
  const bulkCase = await api('/tp/api/cases/bulk', {
    method: 'PATCH',
    body: JSON.stringify({ ids: [cs.body.item.id], status: 'published' }),
  })
  expect(bulkCase.status === 422, `非法批量状态应 422：${bulkCase.status}`)
  const bulkCase2 = await api('/tp/api/cases/bulk', {
    method: 'PATCH',
    body: JSON.stringify({ ids: [cs.body.item.id], status: 'confirmed' }),
  })
  expect(bulkCase2.status === 200 && bulkCase2.body.updated === 1, '批量确认用例失败')

  const newmanReport = {
    run: {
      executions: [
        {
          item: { name: '登录成功', request: { method: 'POST', url: { raw: 'http://127.0.0.1:4173/api/auth/login' } } },
          response: { code: 200, responseTime: 42 },
          assertions: [{ assertion: '状态码为 200' }],
        },
        {
          item: { name: '订单不存在', request: { method: 'POST', url: { raw: 'http://127.0.0.1:4173/api/orders' } } },
          response: { code: 404, responseTime: 30 },
          assertions: [{ assertion: '状态码为 200' }],
        },
      ],
    },
  }
  const newman = await api('/tp/api/newman/import', {
    method: 'POST',
    body: JSON.stringify({ fileName: 'newman.json', content: JSON.stringify(newmanReport) }),
  })
  expect(
    newman.status === 200 && newman.body.imported === 2 && newman.body.skipped === 0,
    `newman 导入失败：${JSON.stringify(newman.body)}`,
  )
  const newmanBad = await api('/tp/api/newman/import', {
    method: 'POST',
    body: JSON.stringify({ content: 'not json' }),
  })
  expect(newmanBad.status === 422, `newman 非法内容应 422：${newmanBad.status}`)
  const newmanRuns = await api('/tp/api/runs?limit=50')
  expect(
    newmanRuns.body.items.filter(
      (item) => item.kind === 'debug' && item.request?.url?.includes('/api/auth/login') && item.status === 'passed',
    ).length >= 1,
    'newman 导入的运行未出现在运行中心',
  )

  const dataDrivenScenario = await api('/tp/api/scenarios/SCN-001/execute', {
    method: 'POST',
    body: JSON.stringify({
      environmentId: 'ENV-001',
      dataRows: [
        { name: '第一行', variables: {} },
        { name: '第二行', variables: {} },
      ],
    }),
  })
  expect(
    dataDrivenScenario.status === 200 &&
      dataDrivenScenario.body.summary?.total === 2 &&
      dataDrivenScenario.body.rows?.[0]?.runId,
    `节点流数据驱动失败：${JSON.stringify(dataDrivenScenario.body).slice(0, 300)}`,
  )
  console.log(
    `- v1.8b: 手工映射=ok 批量=TP/CASE newman=${newman.body.imported} 节点流数据行=${dataDrivenScenario.body.summary?.passed}/${dataDrivenScenario.body.summary?.total}`,
  )

  const assetsYaml = await api('/tp/api/assets/export?format=yaml')
  expect(
    assetsYaml.status === 200 &&
      assetsYaml.body.content.includes('projects:') &&
      assetsYaml.body.content.includes('interfaces:'),
    '资产 YAML 导出失败',
  )
  expect(assetsYaml.body.filename.endsWith('.yaml'), '资产 YAML 文件名错误')
  const assetsJson = await api('/tp/api/assets/export?format=json')
  expect(assetsJson.status === 200 && JSON.parse(assetsJson.body.content).projects.length >= 1, '资产 JSON 导出失败')
  const exportedAssets = JSON.parse(assetsJson.body.content)
  const exportedCredentialAreas = JSON.stringify({
    interfaces: exportedAssets.interfaces.map((item) => ({ headers: item.headers, body: item.body })),
    environments: exportedAssets.environments.map((item) => item.variables),
    scenarios: exportedAssets.scenarios.map((item) => item.steps),
  })
  expect(
    !exportedCredentialAreas.includes('super-secret-token') &&
      !exportedCredentialAreas.includes('demo123') &&
      !exportedCredentialAreas.includes('sekret-123'),
    '资产导出不得包含接口/节点流请求与环境变量中的原始凭据',
  )
  expect(exportedCredentialAreas.includes('***'), '资产导出的凭据应替换为 *** 占位符')
  console.log(`- v1.7: 资产导出=YAML/JSON ok`)

  /* v1.8 Wave3：源码与版本、经验沉淀、覆盖率口径、审计、环境变量导入/轮换、缺陷指派 */

  const sourceOverview = await api('/tp/api/source/overview')
  expect(
    sourceOverview.status === 200 &&
      sourceOverview.body.available === true &&
      typeof sourceOverview.body.branch === 'string',
    `源码概览失败：${sourceOverview.status} ${JSON.stringify(sourceOverview.body)}`,
  )
  expect(Array.isArray(sourceOverview.body.commits) && sourceOverview.body.commits.length >= 1, '源码提交列表为空')
  expect(
    typeof sourceOverview.body.sourceDir === 'string' && sourceOverview.body.sourceDir.length > 0,
    '源码概览未返回分析目录',
  )

  // #260：非 Git 目录时 /tp/api/source/overview 应返回 200 + available:false，不抛 503
  const prevRepoDirEnv = process.env.TESTPILOT_REPO_DIR
  process.env.TESTPILOT_REPO_DIR = tmpdir()
  try {
    const nonGitOverview = await api('/tp/api/source/overview')
    expect(
      nonGitOverview.status === 200 &&
        nonGitOverview.body.available === false &&
        nonGitOverview.body.code === 'SOURCE_NOT_GIT',
      `#260 非 Git 工作区应返回 200 available:false：${nonGitOverview.status} ${JSON.stringify(nonGitOverview.body)}`,
    )
  } finally {
    if (prevRepoDirEnv === undefined) delete process.env.TESTPILOT_REPO_DIR
    else process.env.TESTPILOT_REPO_DIR = prevRepoDirEnv
  }

  // 保存当前版本作为分析基线，并验证目录登记与非法目录校验（issue #30）
  const sourceBaseline = await api('/tp/api/source/baseline', { method: 'POST' })
  expect(
    sourceBaseline.status === 200 && /^[0-9a-f]{7,40}$/.test(sourceBaseline.body.baseline),
    `保存源码基线失败：${JSON.stringify(sourceBaseline.body)}`,
  )
  const sourceOverviewAfterBaseline = await api('/tp/api/source/overview')
  expect(
    sourceOverviewAfterBaseline.body.baseline === sourceBaseline.body.baseline &&
      String(sourceOverviewAfterBaseline.body.range).includes('..HEAD'),
    '源码概览未回显基线范围',
  )
  const sourceConfigBad = await api('/tp/api/source/config', {
    method: 'PATCH',
    body: JSON.stringify({ sourceDir: '/tmp/testpilot-not-a-repo' }),
  })
  expect(sourceConfigBad.status === 422, `非法源码目录应 422：${sourceConfigBad.status}`)
  const sourceConfigOk = await api('/tp/api/source/config', {
    method: 'PATCH',
    body: JSON.stringify({ sourceDir: process.cwd() }),
  })
  expect(
    sourceConfigOk.status === 200 && sourceConfigOk.body.sourceDir === process.cwd(),
    `保存源码目录失败：${JSON.stringify(sourceConfigOk.body)}`,
  )
  const sourceConfigReset = await api('/tp/api/source/config', {
    method: 'PATCH',
    body: JSON.stringify({ sourceDir: '' }),
  })
  expect(
    sourceConfigReset.status === 200 && sourceConfigReset.body.sourceDir !== '',
    '清空源码目录后应回退到当前工作区/插件仓库',
  )

  // #30：选择历史源码版本时，分析必须读取该提交自己的 diff，而不是仍然分析 HEAD/已保存基线。
  const sourceVersionRepo = join(artifactsDir, 'source-version-repo')
  mkdirSync(sourceVersionRepo, { recursive: true })
  const versionGit = (args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
      cwd: sourceVersionRepo,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'TP Smoke',
        GIT_AUTHOR_EMAIL: 'tp-smoke@example.test',
        GIT_COMMITTER_NAME: 'TP Smoke',
        GIT_COMMITTER_EMAIL: 'tp-smoke@example.test',
      },
    }).trim()
  versionGit(['init', '-q'])
  versionGit(['checkout', '-q', '-b', 'fixture'])
  writeFileSync(join(sourceVersionRepo, 'version-history.txt'), 'SOURCE_VERSION_30_ALPHA\n')
  versionGit(['add', 'version-history.txt'])
  versionGit(['commit', '-q', '-m', 'fixture: first version'])
  const sourceVersionOne = versionGit(['rev-parse', 'HEAD'])
  writeFileSync(join(sourceVersionRepo, 'version-history.txt'), 'SOURCE_VERSION_30_BETA\n')
  versionGit(['add', 'version-history.txt'])
  versionGit(['commit', '-q', '-m', 'fixture: second version'])
  const sourceVersionTwo = versionGit(['rev-parse', 'HEAD'])
  const sourceVersionConfig = await api('/tp/api/source/config', {
    method: 'PATCH',
    body: JSON.stringify({ sourceDir: sourceVersionRepo }),
  })
  expect(
    sourceVersionConfig.status === 200 && sourceVersionConfig.body.sourceDir === sourceVersionRepo,
    `#30 源码版本测试仓库登记失败：${JSON.stringify(sourceVersionConfig.body)}`,
  )
  const sourceVersionOverview = await api('/tp/api/source/overview')
  expect(
    sourceVersionOverview.body.available === true &&
      sourceVersionOverview.body.commits.length === 2 &&
      String(sourceVersionOverview.body.commits[0].hash).startsWith(sourceVersionTwo.slice(0, 7)) &&
      String(sourceVersionOverview.body.commits[1].hash).startsWith(sourceVersionOne.slice(0, 7)),
    `#30 源码概览未返回可选择的历史提交：${JSON.stringify(sourceVersionOverview.body.commits)}`,
  )
  const sourceAnalyzeOld = await api('/tp/api/source/analyze', {
    method: 'POST',
    body: JSON.stringify({ commit: sourceVersionOne, hint: '冒烟：分析所选旧版本' }),
  })
  const sourceAnalyzePromptText = (call) => String(call?.messages?.[0]?.content?.[0]?.text ?? '')
  const sourceAnalyzeOldPrompt = sourceAnalyzePromptText(llmCalls[llmCalls.length - 1])
  expect(
    sourceAnalyzeOld.status === 200 &&
      sourceAnalyzeOld.body.commit === sourceVersionOne &&
      sourceAnalyzeOld.body.range === `commit ${sourceVersionOne.slice(0, 8)}` &&
      sourceAnalyzeOldPrompt.includes(`SOURCE_VERSION_30_ALPHA`) &&
      !sourceAnalyzeOldPrompt.includes('SOURCE_VERSION_30_BETA') &&
      sourceAnalyzeOldPrompt.includes(sourceVersionOne.slice(0, 8)),
    `#30 选择旧提交分析时 diff 不是该版本：status=${sourceAnalyzeOld.status} body=${JSON.stringify(sourceAnalyzeOld.body).slice(0, 300)}`,
  )
  const sourceAnalyzeNew = await api('/tp/api/source/analyze', {
    method: 'POST',
    body: JSON.stringify({ commit: sourceVersionTwo.slice(0, 7) }),
  })
  const sourceAnalyzeNewPrompt = sourceAnalyzePromptText(llmCalls[llmCalls.length - 1])
  expect(
    sourceAnalyzeNew.status === 200 &&
      sourceAnalyzeNew.body.commit === sourceVersionTwo &&
      sourceAnalyzeNewPrompt.includes('SOURCE_VERSION_30_BETA') &&
      sourceAnalyzeNewPrompt.includes(sourceVersionTwo.slice(0, 8)) &&
      !sourceAnalyzeNewPrompt.includes('commit ' + sourceVersionOne.slice(0, 8)),
    `#30 选择新提交分析时 diff 未切换到所选版本：status=${sourceAnalyzeNew.status} body=${JSON.stringify(sourceAnalyzeNew.body).slice(0, 300)}`,
  )
  const sourceAnalyzeBadVersion = await api('/tp/api/source/analyze', {
    method: 'POST',
    body: JSON.stringify({ commit: 'deadbeef00000000000000000000000000000000' }),
  })
  expect(
    sourceAnalyzeBadVersion.status === 422 && sourceAnalyzeBadVersion.body.code === 'INVALID_COMMIT',
    `#30 不存在的源码版本应 422 INVALID_COMMIT：${sourceAnalyzeBadVersion.status} ${JSON.stringify(sourceAnalyzeBadVersion.body)}`,
  )
  await api('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: '' }) })
  console.log(
    `- #30: 业务分析可选择源码版本，旧/新提交分别只送入各自 diff ok (${sourceVersionOne.slice(0, 7)} / ${sourceVersionTwo.slice(0, 7)})`,
  )

  const expCreate = await api('/tp/api/experiences', {
    method: 'POST',
    body: JSON.stringify({
      title: '登录用例设计经验',
      content: '先覆盖正常路径，再补边界与异常。',
      tags: ['登录', '用例设计'],
    }),
  })
  expect(expCreate.status === 201 && expCreate.body.item.id === 'EXP-001', '经验沉淀创建失败')
  const expList = await api('/tp/api/experiences')
  expect(expList.status === 200 && expList.body.items.length === 1, '经验沉淀列表错误')
  const expPatch = await api('/tp/api/experiences/EXP-001', {
    method: 'PATCH',
    body: JSON.stringify({ title: '登录用例设计经验（修订）' }),
  })
  expect(expPatch.status === 200 && expPatch.body.item.title.includes('修订'), '经验沉淀更新失败')
  const expGet = await api('/tp/api/experiences/EXP-001')
  expect(expGet.status === 200 && expGet.body.item.tags.length === 2, '经验沉淀详情错误')
  const expMissing = await api('/tp/api/experiences/EXP-999', { method: 'PATCH', body: JSON.stringify({ title: 'x' }) })
  expect(expMissing.status === 404, '不存在的经验记录未返回 404')

  const reqCoverage = await api('/tp/api/coverage/requirements')
  expect(
    reqCoverage.status === 200 && reqCoverage.body.summary && Array.isArray(reqCoverage.body.modules),
    `需求覆盖口径接口错误：${reqCoverage.status} ${JSON.stringify(reqCoverage.body)}`,
  )

  const envImport = await api('/tp/api/environments/import', {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001', variables: [{ key: 'importedVar', value: 'v1' }] }),
  })
  expect(
    envImport.status === 200 && envImport.body.item.variables.some((v) => v.key === 'importedVar'),
    '环境变量批量导入失败',
  )
  const envRotate = await api('/tp/api/environments/ENV-002/rotate-secret', {
    method: 'POST',
    body: JSON.stringify({ key: 'secretToken', value: 'rotated-secret' }),
  })
  expect(envRotate.status === 200, `环境密钥轮换失败：${envRotate.status} ${JSON.stringify(envRotate.body)}`)

  const auditList = await api('/tp/api/audit?limit=50')
  expect(
    auditList.status === 200 && Array.isArray(auditList.body.items) && auditList.body.items.length >= 2,
    `审计日志接口错误：${auditList.status} ${JSON.stringify(auditList.body)}`,
  )

  const expDelete = await api('/tp/api/experiences/EXP-001', { method: 'DELETE' })
  expect(expDelete.status === 200, '经验沉淀删除失败')

  const bugAssigned = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({ title: '指派筛选用例', severity: 'minor', assignee: '张三' }),
  })
  expect(bugAssigned.status === 201 && bugAssigned.body.item.assignee === '张三', '缺陷指派字段创建失败')
  const bugByAssignee = await api('/tp/api/defects?assignee=%E5%BC%A0%E4%B8%89')
  expect(bugByAssignee.status === 200 && bugByAssignee.body.items.length === 1, '按指派筛选缺陷失败')
  const bugByNone = await api('/tp/api/defects?assignee=%E6%9D%8E%E5%9B%9B')
  expect(bugByNone.status === 200 && bugByNone.body.items.length === 0, '按指派筛选缺陷未生效')
  console.log(
    `- v1.8c: 源码提交=${sourceOverview.body.commits.length} 经验=EXP-001 需求覆盖=ok 审计=${auditList.body.items.length} 环境导入/轮换=ok 缺陷指派=ok`,
  )

  // 手工创建接口时也应接受并返回请求体。
  const bodyCreated = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: '请求体创建校验',
      method: 'POST',
      path: '/api/auth/login',
      body: '{"username":"demo"}',
    }),
  })
  expect(
    bodyCreated.status === 201 && bodyCreated.body.item.body === '{"username":"demo"}',
    `手工创建接口未保存请求体：${JSON.stringify(bodyCreated.body)}`,
  )

  // 无断言失败运行派生的缺陷应带真实状态码证据（不再写「无失败断言 / 断言未通过」）。
  const noAssertIface = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name: '无断言 404', method: 'GET', path: '/tp/api/not-found' }),
  })
  const noAssertRun = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: noAssertIface.body.item.id, environmentId: 'ENV-001' }),
  })
  expect(
    noAssertRun.body.run.status === 'failed' && noAssertRun.body.run.assertions.length === 0,
    `无断言失败运行构造失败：${JSON.stringify(noAssertRun.body)}`,
  )
  const derivedDefect = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({ runId: noAssertRun.body.run.id }),
  })
  expect(
    derivedDefect.status === 201 &&
      derivedDefect.body.item.expected === '接口返回 2xx 状态码' &&
      String(derivedDefect.body.item.actual).includes('HTTP 401') &&
      String(derivedDefect.body.item.actual).includes('error') &&
      derivedDefect.body.item.steps.some((step) => String(step).includes('401')) &&
      !derivedDefect.body.item.steps.some((step) => String(step).includes('断言')),
    `无断言运行派生缺陷内容错误：${JSON.stringify(derivedDefect.body.item)}`,
  )

  const removableDefect = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({ title: '冒烟：可删除缺陷', severity: 'minor' }),
  })
  expect(removableDefect.status === 201, '可删除缺陷创建失败')
  const defectDeleted = await api(`/tp/api/defects/${removableDefect.body.item.id}`, { method: 'DELETE' })
  expect(defectDeleted.status === 200 && defectDeleted.body.id === removableDefect.body.item.id, '缺陷删除失败')
  const defectListAfterDelete = await api('/tp/api/defects?limit=100')
  expect(
    defectListAfterDelete.status === 200 &&
      !defectListAfterDelete.body.items.some((item) => item.id === removableDefect.body.item.id),
    '删除后的缺陷仍出现在列表中',
  )
  const defectDeleteAgain = await api(`/tp/api/defects/${removableDefect.body.item.id}`, { method: 'DELETE' })
  expect(defectDeleteAgain.status === 404, `重复删除缺陷应 404，实际 ${defectDeleteAgain.status}`)
  const derivedDelete = await api(`/tp/api/defects/${derivedDefect.body.item.id}`, { method: 'DELETE' })
  const runAfterDefectDelete = await api(`/tp/api/runs/${noAssertRun.body.run.id}`)
  expect(
    derivedDelete.status === 200 && runAfterDefectDelete.body.item.defectId === null,
    `删除关联缺陷后运行记录未解除关联：${JSON.stringify(runAfterDefectDelete.body.item && runAfterDefectDelete.body.item.defectId)}`,
  )

  // 回归（issue #27 & #347）：CLI 自动透传 cwd，Host 按 cwd 反查工作区并严格隔离，读写不落默认工作区
  mkdirSync('/tmp/tp-smoke-ws-a', { recursive: true })
  const scopedDoctor = await cliJson(['doctor'], { cwd: '/tmp/tp-smoke-ws-a' })
  expect(
    scopedDoctor.projectId === 'ws-a' && scopedDoctor.workspaceSource === 'cwd',
    `CLI 未按 cwd 自动识别工作区：${JSON.stringify(scopedDoctor)}`,
  )
  const scopedInterface = await cliJson(['draft', 'interfaces', '--stdin'], {
    cwd: '/tmp/tp-smoke-ws-a',
    stdin: JSON.stringify({ name: '工作区隔离接口', method: 'GET', path: '/tp/api/health' }),
  })
  const scopedInterfaceId = scopedInterface.item.id
  const defaultInterfacesAfterScoped = await api('/tp/api/interfaces?limit=100')
  expect(
    !defaultInterfacesAfterScoped.body.items.some((item) => item.id === scopedInterfaceId),
    'CLI 不应把数据写入默认工作区',
  )
  const wsAHeaders = { 'x-tp-workspace': 'ws-a', 'x-tp-workspace-name': encodeURIComponent('冒烟工作区 A') }
  const scopedInterfaces = await api('/tp/api/interfaces?limit=100', { headers: wsAHeaders })
  expect(
    scopedInterfaces.body.items.some((item) => item.id === scopedInterfaceId),
    'CLI 未把数据写入当前目录所属工作区',
  )

  // 回归（审计归属）：writeAudit 必须写入当前请求工作区，而不是固定落到默认工作区。
  {
    const wsClientErr = await api('/tp/api/client-errors', {
      method: 'POST',
      headers: wsAHeaders,
      body: JSON.stringify({ code: 'WS-AUDIT', scope: 'workbench', message: '工作区审计归属验证' }),
    })
    expect(wsClientErr.status === 200, `工作区客户端错误上报失败：${wsClientErr.status}`)
    const wsAudit = await api('/tp/api/audit?limit=200', { headers: wsAHeaders })
    expect(
      wsAudit.body.items.some(
        (entry) =>
          entry.action === 'client.error' && String(entry.detail).includes('WS-AUDIT') && entry.projectId === 'ws-a',
      ),
      `当前工作区的审计记录未归属到当前工作区：${JSON.stringify(wsAudit.body.items?.slice(0, 3))}`,
    )
    const defaultAuditForWs = await api('/tp/api/audit?limit=200')
    expect(
      !defaultAuditForWs.body.items.some(
        (entry) => entry.action === 'client.error' && String(entry.detail).includes('WS-AUDIT'),
      ),
      '工作区审计记录串入了默认工作区',
    )
  }

  // 回归（跨工作区恢复保护）：覆盖当前工作区仍须拒绝会改写其它工作区同编号记录的导入；
  // 导入到新建工作区则自动分配新编号并登记、切换，源/目标工作区互不影响。
  {
    const wsADoc = await api('/tp/api/docs', {
      method: 'POST',
      headers: wsAHeaders,
      body: JSON.stringify({ title: '工作区A跨区恢复保护文档' }),
    })
    expect(wsADoc.status === 201, `工作区 A 文档创建失败：${wsADoc.status}`)
    const wsABackup = await api('/tp/api/backup', { headers: wsAHeaders })
    expect(wsABackup.status === 200 && wsABackup.body.tables?.docs, `工作区 A 备份失败：${wsABackup.status}`)
    const wsBHeaders = { 'x-tp-workspace': 'ws-restore-b', 'x-tp-workspace-name': encodeURIComponent('冒烟工作区 B') }
    const conflictRestore = await api('/tp/api/backup/restore', {
      method: 'POST',
      headers: wsBHeaders,
      body: JSON.stringify({ backup: wsABackup.body, confirm: 'RESTORE' }),
    })
    expect(
      conflictRestore.status === 409 && String(conflictRestore.body.error ?? '').includes('冲突'),
      `覆盖当前工作区的跨工作区编号冲突应 409 拒绝：${conflictRestore.status} ${JSON.stringify(conflictRestore.body).slice(0, 200)}`,
    )
    const wsADocsAfter = await api('/tp/api/docs', { headers: wsAHeaders })
    expect(
      wsADocsAfter.body.items.some((item) => item.id === wsADoc.body.item.id),
      '跨工作区恢复被拒绝后，源工作区文档不应丢失',
    )
    const wsBDocsAfter = await api('/tp/api/docs', { headers: wsBHeaders })
    expect(wsBDocsAfter.body.items.length === 0, '跨工作区覆盖被拒绝后，目标工作区不应出现任何数据')

    const createdBeforeImport = createdWorkspaces.length
    const importedRestore = await api('/tp/api/backup/restore', {
      method: 'POST',
      headers: wsBHeaders,
      body: JSON.stringify({ backup: wsABackup.body, confirm: 'RESTORE', mode: 'new_workspace' }),
    })
    const importedWorkspace = importedRestore.body?.newWorkspace
    expect(
      importedRestore.status === 200 &&
        createdWorkspaces.length === createdBeforeImport + 1 &&
        importedWorkspace?.workspaceId === createdWorkspaces[createdBeforeImport].id &&
        importedWorkspace.workspaceId !== 'ws-a' &&
        importedWorkspace.workspaceId !== 'ws-restore-b',
      `跨工作区导入到新工作区应自动建区成功：${importedRestore.status} ${JSON.stringify(importedRestore.body).slice(0, 300)}`,
    )
    const importedHeaders = {
      'x-tp-workspace': importedWorkspace.workspaceId,
      'x-tp-workspace-name': encodeURIComponent(importedWorkspace.title),
    }
    const importedDocs = await api('/tp/api/docs', { headers: importedHeaders })
    const importedDoc = importedDocs.body.items.find((item) => item.title === '工作区A跨区恢复保护文档')
    expect(
      Boolean(importedDoc) &&
        importedDoc.id !== wsADoc.body.item.id &&
        importedDoc.projectId === importedWorkspace.workspaceId,
      `导入新工作区的文档应重映射 ID 并归属新工作区：${JSON.stringify(importedDocs.body.items?.slice(0, 2))}`,
    )
    const wsADocsAfterImport = await api('/tp/api/docs', { headers: wsAHeaders })
    expect(
      wsADocsAfterImport.body.items.length === 1 && wsADocsAfterImport.body.items[0].id === wsADoc.body.item.id,
      '导入新工作区后源工作区文档应保持原样',
    )
    const importedInterfaces = await api('/tp/api/interfaces?limit=100', { headers: importedHeaders })
    const importedInterface = importedInterfaces.body.items.find((item) => item.name === '工作区隔离接口')
    expect(
      Boolean(importedInterface) &&
        importedInterface.id !== scopedInterfaceId &&
        importedInterface.projectId === importedWorkspace.workspaceId,
      `导入新工作区的接口应重映射 ID 并归属新工作区：${JSON.stringify(importedInterfaces.body.items?.slice(0, 2))}`,
    )
    const wsAInterfacesAfterImport = await api('/tp/api/interfaces?limit=100', { headers: wsAHeaders })
    expect(
      wsAInterfacesAfterImport.body.items.some((item) => item.id === scopedInterfaceId),
      '导入新工作区后源工作区接口不应丢失或被改写',
    )
    const importedRegistry = await api('/tp/api/workspace-registry')
    expect(
      importedRegistry.body.workspaceIds?.includes(importedWorkspace.workspaceId),
      `跨工作区导入应把自动创建的工作区写入登记清单：${JSON.stringify(importedRegistry.body)}`,
    )
    console.log(
      '- 审计归属/跨工作区恢复保护: audit-scope=ok, overwrite-conflict=409, import-new-workspace=ok, remap+source-intact=ok',
    )
  }

  Object.assign(ctx, { testAppProf, wsAHeaders })
}
