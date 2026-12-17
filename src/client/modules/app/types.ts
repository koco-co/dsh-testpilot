/**
 * dsh-testpilot APP 自动化模块共享类型与辅助函数。
 */

export interface SuiteItem {
  id: string
  name: string
  description: string
  kind?: string
  caseIds: string[]
  webScriptIds: string[]
  appScriptIds: string[]
  envId: string | null
  updatedAt?: string
  meta: { createdAt: string; updatedAt: string }
}

export interface DeviceItem {
  id: string
  name: string
  platform: string
  serial: string
  status: string
  source: string
  note: string
  meta: { updatedAt: string }
}

export interface AppScriptItem {
  id: string
  name: string
  platform: string
  description: string
  source: string
  status?: 'draft' | 'confirmed'
  sourceCaseId?: string | null
  lastRunId: string | null
  meta: { updatedAt: string }
}

export interface AppFlowItem {
  id: string
  name: string
  description: string
  content: string
  meta: { updatedAt: string }
}

export const DEVICE_STATUS_LABEL: Record<string, string> = {
  online: '在线',
  offline: '离线',
  busy: '占用',
  unauthorized: '未授权',
}

export interface DetectedDevice {
  serial: string
  state: string
  model: string
  os: string
  resolution: string
  activeTask: string
  source?: 'emulator' | 'physical'
}

export const DEVICE_STATE_CLASS: Record<string, string> = {
  online: 'tp-badge-confirmed',
  busy: 'tp-badge-running',
  unauthorized: 'tp-badge-draft',
  offline: 'tp-badge-deprecated',
}

export interface DeviceDetectResult {
  adb: { available: boolean; path: string | null }
  devices: DetectedDevice[]
  hint: string | null
  error: string | null
}

export interface EnvironmentItem {
  id: string
  name: string
  baseUrl: string
  variables: Array<{ key: string; value: string; secret: boolean; masked?: string | null }>
  updatedAt: string
}

export type AndroidScreenSource = 'emulator' | 'physical'

export interface AndroidScreenFrameView {
  available: true
  serial: string
  source: AndroidScreenSource
  width: number
  height: number
  mimeType: string
  imageBase64: string
  capturedAt: string
}

export interface AndroidScreenUnavailableView {
  available: false
  serial: string
  source: AndroidScreenSource
  reason: string
  checkedAt: string
}

export type AndroidScreenView = AndroidScreenFrameView | AndroidScreenUnavailableView

export interface AndroidScreenshotView {
  path: string
  serial: string
  source: AndroidScreenSource
  width: number
  height: number
  capturedAt: string
}

export interface AndroidEvidenceItem extends AndroidScreenshotView {
  label: string
}

export interface WorkbenchDevicePayload {
  deviceId?: string
  emulatorSerial?: string
}

export interface AndroidJavaCandidate {
  path: string
  home: string
  version: string
  major: number
  compatible: boolean
  source: string
}

export interface AndroidToolchainView {
  platform: string
  arch: string
  java: { available: boolean; version: string; major: number; path: string; home: string; compatible: boolean; source: string }
  javaCandidates: AndroidJavaCandidate[]
  sdk: { root: string; exists: boolean; managed: boolean; source: string; cmdlineTools: string | null; sdkmanager: string | null; avdmanager: string | null; adb: string | null; emulator: string | null; platformTools: string | null }
  scrcpy: { available: boolean; path: string | null }
  disk: { freeBytes: number; path: string }
  licensesAcceptedAt: string | null
  hints: string[]
}

export interface AndroidJobStageView {
  key: string
  label: string
  status: string
}

export interface AndroidJobView {
  id: string
  status: string
  stage: string
  percent: number
  message: string
  logs: string[]
  stages: AndroidJobStageView[]
  error: string | null
}

export interface AndroidSystemImageView {
  id: string
  apiLevel: number
  tag: string
  abi: string
  displayName: string
  installed: boolean
  installPath: string | null
  sizeBytes: number | null
  installedAt: string | null
  usedByAvds: string[]
}

export interface AndroidImagesCatalogView {
  sdkRoot: string
  sdkReady: boolean
  platform: string
  arch: string
  abi: string
  disk: { freeBytes: number | null; path: string }
  installed: AndroidSystemImageView[]
  available: AndroidSystemImageView[]
  hints: string[]
  fetchedAt: string
}

export interface AndroidImageJobView {
  id: string
  kind: string
  status: string
  imageId: string
  stage: string
  percent: number
  message: string
  logs: string[]
  error: string | null
}

export interface AndroidAvdView {
  name: string
  path: string
  imageId: string | null
  target: string | null
  abi: string | null
  deviceProfile: string | null
  ramMb: number | null
  diskGb: number | null
  source: 'plugin' | 'android-studio'
  running: boolean
  createdAt: string | null
  isDefault?: boolean
}

export interface AndroidAvdsCatalogView {
  sdkReady: boolean
  avdHome: string
  avds: AndroidAvdView[]
  hints: string[]
  fetchedAt: string
  defaultAvd: string | null
  projectId: string | null
}

export interface AndroidDeviceProfileView {
  id: string
  label: string
}

export interface AndroidSessionView {
  name: string
  serial: string | null
  port: number | null
  pid: number | null
  state: 'booting' | 'online' | 'offline' | 'orphan'
  booted: boolean
  logPath: string | null
  startedAt: string | null
  elapsedMs: number | null
  warning: string | null
}

export interface AndroidSessionJobView {
  id: string
  kind: 'avd-start' | 'avd-stop'
  status: string
  avdName: string
  stage: string
  percent: number
  message: string
  logs: string[]
  error: string | null
  serial: string | null
  port: number | null
  logPath: string | null
  result: { serial: string; port: number } | null
}

export interface AndroidAppInstallResultView {
  installed: boolean
  serial: string
  apkPath: string
  source: 'local' | 'url' | 'upload'
  packageName: string | null
  versionName: string | null
  versionCode: string | null
  durationMs: number
  sizeBytes: number | null
  logs: string[]
}

export interface AndroidAppJobView {
  id: string
  kind: 'app-install'
  status: string
  serial: string
  url: string
  stage: string
  percent: number
  message: string
  logs: string[]
  error: string | null
  result: AndroidAppInstallResultView | null
}

export interface AppiumInstallJobView {
  status: 'idle' | 'installing' | 'ready' | 'error'
  stage: string
  message: string
  logs: string[]
  error: string | null
  startedAt: string | null
  finishedAt: string | null
}

export interface AppiumStatusView {
  installed: boolean
  installPath: string | null
  managedDir: string
  uiautomator2Installed: boolean
  serverRunning: boolean
  serverUrl: string
  managedPid: number | null
  installJob: AppiumInstallJobView
}

/** 行内校验失败时把焦点移到第一个出错的输入框（原生 HTML5 校验已按红线禁用）。 */
export function focusField(id: string): void {
  if (typeof document === 'undefined') return
  const element = document.getElementById(id)
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) element.focus()
}
