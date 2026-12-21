import type { AndroidSessionView, DeviceItem } from './types.js'

export interface WorkbenchSelection {
  selectedDevice: DeviceItem | null
  selectedEmulator: AndroidSessionView | null
  selected: DeviceItem | null
  screenSerial: string | null
}

/**
 * #256：设备工作台的单选状态派生。
 * 进入工作台时只要检测到运行中的模拟器，就直接把它作为当前选择（并给出画面序列号），
 * 不要求用户重新打开下拉再选一次；显式选择设备或模拟器序列号时始终优先。
 */
export function resolveWorkbenchSelection(
  devices: DeviceItem[],
  sessions: AndroidSessionView[],
  selectedId: string | null,
  selectedSerial: string | null,
): WorkbenchSelection {
  const selectedDevice =
    selectedSerial !== null
      ? null
      : devices.find((item) => item.id === selectedId) ?? devices.find((item) => item.status === 'online') ?? null
  const fallbackEmulator =
    selectedSerial === null && !selectedDevice
      ? sessions.find((item) => Boolean(item.serial) && item.state === 'online') ?? sessions.find((item) => Boolean(item.serial)) ?? null
      : null
  const selectedEmulator =
    selectedSerial === null ? fallbackEmulator : sessions.find((item) => item.serial === selectedSerial) ?? null
  const selected = selectedEmulator !== null ? null : selectedDevice
  const screenSerial = selectedEmulator?.serial ?? (selected?.platform === 'android' && selected.serial ? selected.serial : null)
  return { selectedDevice, selectedEmulator, selected, screenSerial }
}
