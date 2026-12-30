/**
 * APP 模拟器页：APK 安装/卸载面板与 Appium 执行引擎面板（由 simulator.ts 按职责拆分）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { AndroidAppInstallResultView, AndroidAppJobView, AppiumStatusView } from './types.js'

export function createSimulatorApkAppiumPanels(kit: ClientKit) {
  const { h, Button, Select, Seg, ErrorBanner, Field, shortRepoPath } = kit

  function ApkInstallPanel(props: {
    connectedDevices: Array<{ serial: string; label: string }>
    apkSerial: string
    setApkSerial: (v: string) => void
    apkMode: 'local' | 'url'
    setApkMode: (v: 'local' | 'url') => void
    apkPathInput: string
    setApkPathInput: (v: string) => void
    apkUrlInput: string
    setApkUrlInput: (v: string) => void
    apkInstalling: boolean
    apkJob: AndroidAppJobView | null
    apkResult: AndroidAppInstallResultView | null
    apkError: string
    setApkError: (v: string) => void
    apkNotice: string
    apkUninstallPkg: string
    setApkUninstallPkg: (v: string) => void
    apkUninstalling: boolean
    runApkInstall: () => void
    cancelApkJob: () => void
    uninstallApk: () => void
    formatMs: (ms: number) => string
  }): JSX.Element {
    const { connectedDevices } = props
    return h(
      'div',
      { className: 'tp-panel', 'data-testid': 'apk-install-panel' },
      h(
        'div',
        { className: 'tp-panel-head' },
        h('h3', null, '安装应用（APK）'),
        h('span', { className: 'tp-hint' }, '支持本地 APK 路径、HTTPS 下载安装与窗口任意位置拖拽安装'),
      ),
      h(
        'div',
        { className: 'tp-stack tp-px-4 tp-py-3' },
        props.apkError ? h(ErrorBanner, { error: props.apkError }) : null,
        props.apkNotice ? h('div', { className: 'tp-hint tp-text-success' }, props.apkNotice) : null,
        h(
          Field,
          { label: '目标设备', hint: connectedDevices.length === 0 ? '未连接设备时无法安装' : undefined },
          h(
            Select,
            {
              value: props.apkSerial,
              'aria-label': '选择安装目标设备',
              disabled: connectedDevices.length === 0 || props.apkInstalling,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => props.setApkSerial(event.target.value),
            },
            connectedDevices.length === 0
              ? h('option', { value: '' }, '暂无在线设备（请先启动模拟器或连接真机）')
              : connectedDevices.map((d) => h('option', { key: d.serial, value: d.serial }, d.label)),
          ),
        ),
        h(
          'div',
          { className: 'tp-flex-col tp-gap-2' },
          h(
            'div',
            { className: 'tp-flex-row tp-flex-wrap tp-gap-2' },
            h('span', { className: 'tp-hint tp-m-0' }, '安装来源'),
            h(Seg, {
              value: props.apkMode,
              items: [
                { value: 'local', label: '本地 APK 路径' },
                { value: 'url', label: 'HTTPS 下载安装' },
              ],
              onChange: (next: string) => {
                props.setApkMode(next as 'local' | 'url')
                props.setApkError('')
              },
            }),
          ),
          props.apkMode === 'local'
            ? h(
                Field,
                {
                  label: 'APK 本地路径',
                  hint: '请输入完整绝对路径（示例：/Users/you/Projects/my-demo-app/app-debug.apk），或直接把 .apk 文件拖入窗口。',
                },
                h('input', {
                  className: 'tp-input',
                  value: props.apkPathInput,
                  placeholder: '/path/to/app-debug.apk',
                  disabled: props.apkInstalling,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => props.setApkPathInput(e.target.value),
                }),
              )
            : h(
                Field,
                {
                  label: 'APK 下载地址（仅支持 https://）',
                  hint: '下载到 ~/.cache/dsh-testpilot/android/apps/ 后自动安装，支持随时取消并清理临时文件。',
                },
                h('input', {
                  className: 'tp-input',
                  value: props.apkUrlInput,
                  placeholder: 'https://example.com/releases/app-release.apk',
                  disabled: props.apkInstalling,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => props.setApkUrlInput(e.target.value),
                }),
              ),
        ),
        h(
          'div',
          { className: 'tp-flex-row tp-flex-wrap tp-gap-2' },
          h(
            Button,
            {
              variant: 'primary',
              disabled:
                connectedDevices.length === 0 ||
                props.apkInstalling ||
                (props.apkMode === 'local' ? !props.apkPathInput.trim() : !props.apkUrlInput.trim()),
              title:
                connectedDevices.length === 0
                  ? '未连接设备，请先启动模拟器或连接真机'
                  : props.apkMode === 'local' && !props.apkPathInput.trim()
                    ? '请填写本机 APK 路径'
                    : props.apkMode === 'url' && !props.apkUrlInput.trim()
                      ? '请填写 APK 下载地址'
                      : '执行 adb install -r',
              onClick: props.runApkInstall,
            },
            props.apkInstalling ? '安装中…' : '安装应用',
          ),
          props.apkJob && (props.apkJob.status === 'pending' || props.apkJob.status === 'running')
            ? h(Button, { variant: 'danger', size: 'sm', onClick: props.cancelApkJob }, '取消任务')
            : null,
          connectedDevices.length === 0
            ? h('span', { className: 'tp-hint' }, '未连接设备：请先在下方启动虚拟设备或到「设备管理」连接真机。')
            : null,
        ),
        props.apkJob
          ? h(
              'div',
              { className: 'tp-panel tp-p-3 tp-mt-1' },
              h(
                'div',
                { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                h(
                  'strong',
                  null,
                  props.apkJob.stage === 'downloading'
                    ? '正在下载 APK'
                    : props.apkJob.stage === 'installing'
                      ? '正在安装到设备'
                      : props.apkJob.message,
                ),
                h('span', { className: 'tp-mono' }, String(props.apkJob.percent) + '%'),
              ),
              h('div', { className: 'tp-hint tp-mt-1' }, props.apkJob.message),
              props.apkJob.logs.length > 0
                ? h(
                    'pre',
                    { className: 'tp-pre tp-mt-2', style: { maxHeight: 120, overflow: 'auto' } },
                    props.apkJob.logs.slice(-10).join('\n'),
                  )
                : null,
            )
          : null,
        props.apkResult
          ? h(
              'div',
              { className: 'tp-panel tp-p-3 tp-mt-1' },
              h(
                'div',
                { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                h('strong', null, '安装结果'),
                h(
                  'span',
                  { className: 'tp-badge tp-badge-confirmed' },
                  '已安装 · ' + props.formatMs(props.apkResult.durationMs),
                ),
              ),
              h(
                'div',
                { className: 'tp-stack tp-mt-1 tp-gap-1' },
                h(
                  'div',
                  { className: 'tp-hint tp-break-all' },
                  '包名：' +
                    (props.apkResult.packageName ?? '未识别') +
                    (props.apkResult.versionName ? ' · 版本 ' + props.apkResult.versionName : ''),
                ),
                h('div', { className: 'tp-hint tp-break-all' }, '文件：' + props.apkResult.apkPath),
              ),
            )
          : null,
        h(
          'div',
          { className: 'tp-divider-top tp-mt-1' },
          h(
            Field,
            { label: '卸载应用（输入包名）' },
            h(
              'div',
              { className: 'tp-flex-row tp-flex-wrap tp-gap-2' },
              h('input', {
                className: 'tp-input tp-min-w-0',
                style: { flex: '1 1 200px' },
                value: props.apkUninstallPkg,
                placeholder: '如 com.example.app',
                disabled: connectedDevices.length === 0 || props.apkUninstalling,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => props.setApkUninstallPkg(e.target.value),
              }),
              h(
                Button,
                {
                  size: 'sm',
                  variant: 'danger',
                  disabled: connectedDevices.length === 0 || !props.apkUninstallPkg.trim() || props.apkUninstalling,
                  onClick: props.uninstallApk,
                },
                props.apkUninstalling ? '卸载中…' : '卸载应用',
              ),
            ),
          ),
        ),
      ),
    )
  }

  function AppiumEnginePanel(props: {
    appiumInfo: AppiumStatusView | null
    appiumBusy: boolean
    appiumError: string
    installAppium: () => void
    toggleAppiumServer: () => void
  }): JSX.Element {
    const { appiumInfo } = props
    return h(
      'div',
      { className: 'tp-panel', 'data-testid': 'appium-engine-panel' },
      h(
        'div',
        { className: 'tp-panel-head' },
        h('h3', null, 'Appium 执行引擎'),
        h(
          'span',
          { className: 'tp-hint', title: appiumInfo ? appiumInfo.managedDir : undefined },
          appiumInfo
            ? `托管目录：${shortRepoPath(appiumInfo.managedDir)} · 服务地址：${appiumInfo.serverUrl}`
            : '正在探测 Appium 安装与服务状态…',
        ),
      ),
      h(
        'div',
        { className: 'tp-stack tp-px-4 tp-py-3' },
        props.appiumError ? h(ErrorBanner, { error: props.appiumError }) : null,
        appiumInfo?.installJob.status === 'error' && appiumInfo.installJob.error
          ? h(ErrorBanner, { error: appiumInfo.installJob.error })
          : null,
        h(
          'div',
          { className: 'tp-flex-row tp-flex-wrap tp-gap-2' },
          h(
            'span',
            { className: 'tp-badge ' + (appiumInfo?.installed ? 'tp-badge-confirmed' : 'tp-badge-draft') },
            appiumInfo?.installed ? 'Appium 已安装' : 'Appium 未安装',
          ),
          h(
            'span',
            { className: 'tp-badge ' + (appiumInfo?.uiautomator2Installed ? 'tp-badge-confirmed' : 'tp-badge-draft') },
            appiumInfo?.uiautomator2Installed ? 'UiAutomator2 已就绪' : 'UiAutomator2 未安装',
          ),
          h(
            'span',
            { className: 'tp-badge ' + (appiumInfo?.serverRunning ? 'tp-badge-confirmed' : 'tp-badge-draft') },
            appiumInfo?.serverRunning ? `服务运行中（${appiumInfo.serverUrl}）` : '服务未启动',
          ),
          h(
            Button,
            {
              size: 'sm',
              variant: appiumInfo?.installed ? 'default' : 'primary',
              disabled: props.appiumBusy || appiumInfo?.installJob.status === 'installing',
              onClick: props.installAppium,
            },
            appiumInfo?.installJob.status === 'installing'
              ? '正在下载安装 Appium…'
              : appiumInfo?.installed
                ? '重新安装 / 更新 Appium'
                : '一键安装 Appium',
          ),
          h(
            Button,
            {
              size: 'sm',
              disabled: props.appiumBusy || !appiumInfo?.installed || appiumInfo?.installJob.status === 'installing',
              onClick: props.toggleAppiumServer,
            },
            appiumInfo?.serverRunning ? '停止服务' : '启动服务',
          ),
        ),
        appiumInfo?.installJob.status === 'installing'
          ? h(
              'div',
              { className: 'tp-hint' },
              appiumInfo.installJob.message +
                (appiumInfo.installJob.logs.length > 0
                  ? `（${appiumInfo.installJob.logs[appiumInfo.installJob.logs.length - 1]}）`
                  : ''),
            )
          : null,
      ),
    )
  }

  return { ApkInstallPanel, AppiumEnginePanel }
}
