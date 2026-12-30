import type { AndroidSessionView, DeviceItem } from './types.js'

export interface WorkbenchSelection {
  selectedDevice: DeviceItem | null
  selectedEmulator: AndroidSessionView | null
  selected: DeviceItem | null
  screenSerial: string | null
}

/**
 * #256：设备工作台的单选状态派生。
 * 显式选择设备或模拟器序列号时始终优先；未手选时优先选择带序列号、可直接投屏的在线 Android 设备
 * 或运行中模拟器（避免无序列号的历史登记设备抢占默认选中，导致画面区显示不可用）。
 */
export function resolveWorkbenchSelection(
  devices: DeviceItem[],
  sessions: AndroidSessionView[],
  selectedId: string | null,
  selectedSerial: string | null,
): WorkbenchSelection {
  if (selectedSerial !== null) {
    const selectedEmulator = sessions.find((item) => item.serial === selectedSerial) ?? null
    return {
      selectedDevice: null,
      selectedEmulator,
      selected: null,
      screenSerial: selectedEmulator?.serial ?? null,
    }
  }
  if (selectedId !== null) {
    const explicitDevice = devices.find((item) => item.id === selectedId) ?? null
    if (explicitDevice) {
      return {
        selectedDevice: explicitDevice,
        selectedEmulator: null,
        selected: explicitDevice,
        screenSerial: explicitDevice.platform === 'android' && explicitDevice.serial ? explicitDevice.serial : null,
      }
    }
  }
  const onlineWithSerial =
    devices.find((item) => item.status === 'online' && item.platform === 'android' && Boolean(item.serial?.trim())) ??
    null
  const fallbackEmulator = onlineWithSerial
    ? null
    : (sessions.find((item) => Boolean(item.serial) && item.state === 'online') ??
      sessions.find((item) => Boolean(item.serial)) ??
      null)
  const selectedDevice =
    onlineWithSerial ?? (fallbackEmulator ? null : (devices.find((item) => item.status === 'online') ?? null))
  const selectedEmulator = selectedDevice ? null : fallbackEmulator
  const selected = selectedEmulator !== null ? null : selectedDevice
  const screenSerial =
    selectedEmulator?.serial ?? (selected?.platform === 'android' && selected.serial ? selected.serial : null)
  return { selectedDevice, selectedEmulator, selected, screenSerial }
}
