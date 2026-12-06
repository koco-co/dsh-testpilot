/**
 * dsh-testpilot APP 设备工作台（设备选择、画面实时轮询、交互操作与截图留证）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { createAndroidPhoneComponents } from './phone-frame.js'
import {
  DEVICE_STATE_CLASS,
  DEVICE_STATUS_LABEL,
  type AndroidEvidenceItem,
  type AndroidScreenFrameView,
  type AndroidScreenView,
  type AndroidScreenshotView,
  type AndroidSessionView,
  type DeviceDetectResult,
  type DeviceItem,
  type WorkbenchDevicePayload,
} from './types.js'

export function createAppWorkbenchSection(kit: ClientKit) {
  const { AndroidPhoneBezel } = createAndroidPhoneComponents(kit)
  const {
    h,
    useState,
    useEffect,
    useCallback,
    call,
    useLoad,
    usePageAction,
    requestPageAction,
    navigateWorkbench,
    startTestModeAiTask,
    qaConfirm,
    nowText,
    formatMs,
    Badge,
    QaButton,
    QaSeg,
    QaSelect,
    QaModal,
    QaInfoTip,
    QaNavButton,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    Field,
    StatCard,
    RunCancelButton,
  } = kit

  /**
   * 设备工作台（#34 / #36 v1，#111 / #43 扩展）：
   * 提供已登记设备与运行中模拟器的选择、设备信息、登记状态同步；
   * #43 起在「人工操作」中经 adb 截图轮询展示设备画面，支持点击、滑动、文本输入、按键与截图留证。
   */
  function AppDeviceWorkbenchPage(): JSX.Element {
    const list = useLoad<{ items: DeviceItem[] }>(() => call('/qa/api/devices'), [])
    const devices = list.data?.items ?? []
    const sessions = useLoad<{ sessions: AndroidSessionView[] }>(() => call('/qa/api/android/sessions'), [])
    const sessionItems = sessions.data?.sessions ?? []
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [selectedSerial, setSelectedSerial] = useState<string | null>(null)
    const [tab, setTab] = useState<'manual' | 'target' | 'evidence'>('manual')
    const [detect, setDetect] = useState<DeviceDetectResult | null>(null)
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    // #43：adb 画面轮询、输入与截图证据。
    const [screen, setScreen] = useState<AndroidScreenView | null>(null)
    const [screenError, setScreenError] = useState<string | null>(null)
    const [actionBusy, setActionBusy] = useState(false)
    const [inputText, setInputText] = useState('')
    const [evidence, setEvidence] = useState<AndroidEvidenceItem[]>([])
    const [drag, setDrag] = useState<{ startX: number; startY: number; pointerId: number } | null>(null)

    // 设备管理页点「在工作台使用」后跳转到这里，并携带 deviceId 选中对应设备；模拟器则携带 emulatorSerial。
    usePageAction<WorkbenchDevicePayload>('select-device', (payload) => {
      if (payload?.emulatorSerial) {
        setSelectedSerial(payload.emulatorSerial)
        setSelectedId(null)
        setNotice(null)
      } else if (payload?.deviceId) {
        setSelectedId(payload.deviceId)
        setSelectedSerial(null)
        setNotice(null)
      }
    })

    const sessionLabel = (session: AndroidSessionView): string => session.state === 'online' ? '已连接' : session.state === 'orphan' ? '孤儿进程' : session.state === 'offline' ? '已离线' : '等待开机'
    const selectedEmulator = selectedSerial === null ? null : sessionItems.find((item) => item.serial === selectedSerial) ?? null
    const selected = selectedEmulator !== null ? null : devices.find((item) => item.id === selectedId) ?? devices.find((item) => item.status === 'online') ?? devices[0] ?? null
    const selectedStatusLabel = selected ? DEVICE_STATUS_LABEL[selected.status] ?? selected.status : selectedEmulator ? '模拟器 · ' + sessionLabel(selectedEmulator) : '未选择'
    const detected = detect?.devices ?? []
    const onlineCount = devices.filter((item) => item.status === 'online').length
    // 画面序列号：优先运行中的模拟器，其次已登记且平台为 Android 的设备；iOS 与无序列号设备不提供画面。
    const screenSerial = selectedEmulator?.serial ?? (selected?.platform === 'android' && selected.serial ? selected.serial : null)
    const screenSourceLabel = screen?.source === 'emulator' ? '模拟器' : screen?.source === 'physical' ? '真机' : null

    // 画面轮询（#43）：仅在「人工操作」且选中序列号时运行，离开标签页即停止；设备不可用时展示中文原因并自动重试。
    useEffect(() => {
      if (tab !== 'manual' || screenSerial === null) {
        setScreen(null)
        setScreenError(null)
        return
      }
      let cancelled = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const tick = async (): Promise<void> => {
        if (cancelled) return
        try {
          const data = (await call('/qa/api/android/screen?serial=' + encodeURIComponent(screenSerial))) as { screen: AndroidScreenView }
          if (!cancelled) {
            setScreen(data.screen)
            setScreenError(null)
          }
        } catch (cause) {
          if (!cancelled) setScreenError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          if (!cancelled) timer = setTimeout(() => { void tick() }, 1500)
        }
      }
      void tick()
      return () => {
        cancelled = true
        if (timer !== null) clearTimeout(timer)
      }
    }, [tab, screenSerial])

    const runDetect = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        setDetect((await call('/qa/api/devices/detect')) as DeviceDetectResult)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const changeStatus = async (status: 'online' | 'offline'): Promise<void> => {
      if (!selected) return
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        await call('/qa/api/devices/' + selected.id, { method: 'PATCH', body: JSON.stringify({ status }) })
        setNotice(
          status === 'online'
            ? `已将「${selected.name}」的登记状态同步为在线；选中后「人工操作」会按该序列号经 adb 尝试取画面。`
            : `已将「${selected.name}」的登记状态同步为离线。`,
        )
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const tabButton = (id: 'manual' | 'target' | 'evidence', label: string): JSX.Element =>
      h(
        'button',
        { key: id, type: 'button', role: 'tab', 'aria-selected': tab === id, className: `qa-tab${tab === id ? ' qa-tab-active' : ''}`, onClick: () => setTab(id) },
        label,
      )

    /** 把运行中的模拟器（或 adb 检测结果）登记为平台设备资产，便于后续长期复用。 */
    const registerEmulator = async (name: string, serial: string, note: string): Promise<void> => {
      if (!serial) return
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        await call('/qa/api/devices', { method: 'POST', body: JSON.stringify({ name, platform: 'android', serial, note }) })
        setNotice(`已将模拟器「${name}」登记为平台设备资产。`)
        list.reload()
        sessions.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const statusPanel = selectedEmulator
      ? selectedEmulator.state === 'online'
        ? h('div', { className: 'qa-success' }, '模拟器已在线，adb 已连接；可在「人工操作」中查看实时画面、点击、滑动、输入文本与截屏留证。')
        : h(
            'div',
            { className: 'qa-alert-bar' },
            h(
              'div',
              { className: 'qa-alert-main' },
              h(
                'span',
                { className: 'qa-alert-text' },
                selectedEmulator.state === 'orphan'
                  ? '模拟器进程存活但 adb 无记录，属于孤儿进程；可回到「环境与模拟 → 模拟器运行会话」强制结束，或重新启动模拟器。'
                  : '模拟器正在启动，等待系统开机完成（sys.boot_completed=1）后会自动变为「已连接」。',
              ),
            ),
          )
      : selected
      ? selected.status === 'online'
        ? h('div', { className: 'qa-success' }, '设备登记为在线；「人工操作」会按该序列号经 adb 取画面，若设备实际未连接会给出具体原因。')
        : h(
            'div',
            { className: 'qa-alert-bar' },
            h(
              'div',
              { className: 'qa-alert-main' },
              h(
                'span',
                { className: 'qa-alert-text' },
                selected.status === 'unauthorized'
                  ? `设备当前状态为「${selectedStatusLabel}」：手机尚未授权 USB 调试。请在设备上允许调试，回到「设备管理」重新检测后再使用工作台。`
                  : `设备当前状态为「${selectedStatusLabel}」。「人工操作」只会按序列号尝试 adb 画面，不会伪造设备状态或证据；可点击「连接设备」同步登记状态后重试。`,
              ),
            ),
          )
      : null

    const infoPanel = selectedEmulator
      ? h(
          'div',
          { className: 'qa-panel' },
          h(
            'div',
            { className: 'qa-panel-head' },
            h('h3', null, '模拟器信息'),
            h('span', { className: 'qa-badge ' + (selectedEmulator.state === 'online' ? 'qa-badge-confirmed' : selectedEmulator.state === 'orphan' ? 'qa-badge-failed' : 'qa-badge-running') }, sessionLabel(selectedEmulator)),
          ),
          h(
            'div',
            { style: { padding: '12px 16px' } },
            h('div', { className: 'qa-kv' }, h('span', null, '虚拟设备'), h('span', null, selectedEmulator.name)),
            h('div', { className: 'qa-kv' }, h('span', null, '序列号'), h('code', { className: 'qa-mono' }, selectedEmulator.serial ?? '—')),
            h('div', { className: 'qa-kv' }, h('span', null, '来源'), h('span', null, '模拟器（临时设备，未计入设备资产）')),
            h('div', { className: 'qa-kv' }, h('span', null, '状态'), h('span', { className: 'qa-hint' }, sessionLabel(selectedEmulator) + (selectedEmulator.warning ? ' · ' + selectedEmulator.warning : ''))),
            h('div', { className: 'qa-kv' }, h('span', null, '运行时长'), h('span', { className: 'qa-hint' }, Math.max(0, Math.round((selectedEmulator.elapsedMs ?? 0) / 1000)) + ' 秒')),
            h('div', { className: 'qa-kv' }, h('span', null, '启动日志'), h('code', { className: 'qa-mono qa-ellipsis', title: selectedEmulator.logPath }, selectedEmulator.logPath || '—')),
            h(
              'div',
              { className: 'qa-row', style: { justifyContent: 'flex-end', paddingTop: 8 } },
              devices.some((item) => item.serial && item.serial === selectedEmulator.serial)
                ? h('span', { className: 'qa-hint' }, '该模拟器序列号已登记为平台设备资产。')
                : h(QaButton, { size: 'sm', disabled: busy || !selectedEmulator.serial, onClick: () => { void registerEmulator(selectedEmulator.name, selectedEmulator.serial ?? '', '本机模拟器 · ' + sessionLabel(selectedEmulator)) } }, busy ? '登记中…' : '登记为资产'),
            ),
          ),
        )
      : selected
      ? h(
          'div',
          { className: 'qa-panel' },
          h(
            'div',
            { className: 'qa-panel-head' },
            h('h3', null, '设备信息'),
            h('span', { className: 'qa-badge ' + (DEVICE_STATE_CLASS[selected.status] ?? 'qa-badge-draft') }, selectedStatusLabel),
          ),
          h(
            'div',
            { style: { padding: '12px 16px' } },
            h('div', { className: 'qa-kv' }, h('span', null, '设备名称'), h('span', null, selected.name)),
            h('div', { className: 'qa-kv' }, h('span', null, '设备编号'), h('span', { className: 'qa-mono' }, selected.id)),
            h('div', { className: 'qa-kv' }, h('span', null, '平台'), h('span', null, selected.platform === 'ios' ? 'iOS' : 'Android')),
            h('div', { className: 'qa-kv' }, h('span', null, '序列号'), h('code', { className: 'qa-mono' }, selected.serial || '—')),
            h('div', { className: 'qa-kv' }, h('span', null, '来源'), h('span', null, selected.source === 'adb' ? 'adb 探测' : '手动登记')),
            selected.note ? h('div', { className: 'qa-kv' }, h('span', null, '备注'), h('span', { className: 'qa-hint' }, selected.note)) : null,
            h('div', { className: 'qa-kv' }, h('span', null, '更新时间'), h('span', { className: 'qa-hint' }, nowText(selected.meta.updatedAt))),
            h(
              'div',
              { className: 'qa-kv' },
              h('span', null, 'adb 识别'),
              h(
                'span',
                { className: 'qa-hint' },
                detect
                  ? detected.some((device) => device.serial && device.serial === selected.serial)
                    ? '已识别到相同的设备序列号'
                    : '当前未识别到该序列号，请确认设备已连接并开启 USB 调试'
                  : '尚未检测，可点上方「检测 adb 环境」',
              ),
            ),
          ),
        )
      : null

    const detectPanel = detect
      ? h(
          'div',
          { className: 'qa-panel' },
          h(
            'div',
            { className: 'qa-panel-head' },
            h('h3', null, 'adb 环境检查'),
            h('span', { className: 'qa-hint' }, detect.adb.available ? 'adb：' + (detect.adb.path ?? '已找到') : '未找到 adb'),
          ),
          h(
            'p',
            { className: 'qa-hint', style: { padding: '0 16px' } },
            detect.adb.available
              ? detected.length === 0
                ? '已找到 adb，但当前没有已连接且授权调试的设备。连接设备、开启 USB 调试或先启动本机模拟器后可再次检测。'
                : `检测到 ${detected.length} 台设备${detected.some((device) => device.source === 'emulator') ? '（含本机模拟器）' : ''}；设备管理页可把识别到的设备登记为平台资产。`
              : detect.hint ?? '未检测到本机 adb，请到「环境与模拟」点「安装运行环境」完成一键安装。',
          ),
          detect.error ? h('p', { className: 'qa-error', style: { padding: '0 24px' } }, detect.error) : null,
          detected.length === 0
            ? null
            : h(
                'div',
                { className: 'qa-grid', style: { padding: '12px 16px' } },
                detected.map((device) =>
                  h(
                    'div',
                    { key: device.serial, className: 'qa-card qa-stack' },
                    h(
                      'div',
                      { className: 'qa-row', style: { justifyContent: 'space-between', gap: 6 } },
                      h('strong', null, device.model || device.serial),
                      h('div', { className: 'qa-row', style: { gap: 6 } },
                        h('span', { className: 'qa-badge ' + (device.source === 'emulator' ? 'qa-badge-running' : 'qa-badge-draft') }, device.source === 'emulator' ? '模拟器' : '真机'),
                        h('span', { className: 'qa-badge ' + (DEVICE_STATE_CLASS[device.state] ?? 'qa-badge-draft') }, device.state),
                      ),
                    ),
                    h('div', { className: 'qa-kv' }, h('span', null, '序列号'), h('code', { className: 'qa-mono' }, device.serial)),
                    h('div', { className: 'qa-kv' }, h('span', null, '系统'), h('span', null, device.os || '—')),
                    devices.some((item) => item.serial && item.serial === device.serial)
                      ? h('div', { className: 'qa-hint' }, '该序列号已登记为平台设备资产。')
                      : device.source === 'emulator'
                        ? h('div', { className: 'qa-row', style: { justifyContent: 'space-between', gap: 6 } },
                            h('span', { className: 'qa-hint' }, '来自本机模拟器，属临时设备。'),
                            h(QaButton, { size: 'sm', disabled: busy, onClick: () => { void registerEmulator(device.model || device.serial, device.serial, '本机模拟器 · ' + (device.os || 'Android')) } }, '登记为资产'),
                          )
                        : null,
                  ),
                ),
              ),
        )
      : null

    /** #43：把浏览器画面坐标换算为设备原始分辨率坐标。 */
    const mapClientPoint = (clientX: number, clientY: number, rect: DOMRect, frame: AndroidScreenFrameView): { x: number; y: number } => {
      const ratioX = rect.width > 0 ? Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1) : 0
      const ratioY = rect.height > 0 ? Math.min(Math.max((clientY - rect.top) / rect.height, 0), 1) : 0
      return { x: Math.round(ratioX * frame.width), y: Math.round(ratioY * frame.height) }
    }

    /** #43：落盘一张设备截图并加入逐步证据，返回失败原因（成功为 null）。 */
    const captureEvidence = async (label: string): Promise<string | null> => {
      if (!screenSerial) return '未选择设备'
      try {
        const data = (await call('/qa/api/android/screenshot', { method: 'POST', body: JSON.stringify({ serial: screenSerial }) })) as { screenshot: AndroidScreenshotView }
        setEvidence((items) => [{ ...data.screenshot, label }, ...items].slice(0, 30))
        return null
      } catch (cause) {
        return cause instanceof Error ? cause.message : String(cause)
      }
    }

    const sendInput = async (payload: Record<string, unknown>, label: string): Promise<boolean> => {
      if (!screenSerial) {
        setError('请先选择运行中的模拟器或在线设备。')
        return false
      }
      setActionBusy(true)
      setError(null)
      setNotice(null)
      try {
        await call('/qa/api/android/input', { method: 'POST', body: JSON.stringify({ serial: screenSerial, ...payload }) })
        const evidenceError = await captureEvidence(label)
        setNotice(label + '已下发。' + (evidenceError ? '留证截图失败：' + evidenceError : '已自动保存证据截图。'))
        return true
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
        return false
      } finally {
        setActionBusy(false)
      }
    }

    const takeScreenshot = async (): Promise<void> => {
      if (!screenSerial) {
        setError('请先选择运行中的模拟器或在线设备。')
        return
      }
      setActionBusy(true)
      setError(null)
      setNotice(null)
      try {
        const evidenceError = await captureEvidence('手动截屏')
        setNotice(evidenceError ? '截图失败：' + evidenceError : '已保存设备截图，可在「逐步证据」查看路径与时间。')
      } finally {
        setActionBusy(false)
      }
    }

    const sendText = async (): Promise<void> => {
      if (!inputText.trim()) {
        setError('请输入要发送到设备的文本。')
        return
      }
      const text = inputText
      if (await sendInput({ action: 'text', text }, '输入文本「' + text.slice(0, 20) + '」')) setInputText('')
    }

    const onScreenPointerDown = (event: React.PointerEvent<HTMLImageElement>): void => {
      if (actionBusy || !screen || screen.available !== true) return
      event.currentTarget.setPointerCapture(event.pointerId)
      setDrag({ startX: event.clientX, startY: event.clientY, pointerId: event.pointerId })
    }

    const onScreenPointerUp = (event: React.PointerEvent<HTMLImageElement>): void => {
      const start = drag
      setDrag(null)
      const frame = screen
      if (!start || start.pointerId !== event.pointerId || !frame || frame.available !== true || actionBusy) return
      const rect = event.currentTarget.getBoundingClientRect()
      const end = mapClientPoint(event.clientX, event.clientY, rect, frame)
      const distance = Math.hypot(event.clientX - start.startX, event.clientY - start.startY)
      if (distance < 8) {
        void sendInput({ action: 'tap', x: end.x, y: end.y }, '点击设备画面（' + end.x + ', ' + end.y + '）')
        return
      }
      const origin = mapClientPoint(start.startX, start.startY, rect, frame)
      void sendInput({ action: 'swipe', x1: origin.x, y1: origin.y, x2: end.x, y2: end.y, durationMs: 300 }, '滑动设备画面（' + origin.x + ', ' + origin.y + ' → ' + end.x + ', ' + end.y + '）')
    }

    const screenMeta = screen === null
      ? null
      : screen.available === true
        ? screen.width + ' × ' + screen.height + ' · ' + (screenSourceLabel ?? '设备') + ' · 画面时间 ' + nowText(screen.capturedAt)
        : '画面不可用 · ' + screen.reason

    const manualTab = screenSerial === null
      ? h(Empty, {
          text: '当前设备没有可用的画面序列号',
          hint: '请选择运行中的模拟器或已登记且平台为 Android 的在线设备；iOS 设备暂不支持 adb 投屏。',
          action: h(QaNavButton, { moduleId: 'app', pageId: 'env-simulator', variant: 'primary' }, '去环境与模拟'),
        })
      : screen === null
        ? h(Empty, { text: '正在连接设备画面…', hint: screenError ?? '首次获取画面可能需要 1–2 秒；设备离线时会给出具体原因并自动重试。' })
        : screen.available === false
          ? h(
              'div',
              { className: 'qa-stack' },
              h(
                'div',
                { className: 'qa-alert-bar' },
                h('div', { className: 'qa-alert-main' }, h('span', { className: 'qa-alert-text' }, screen.reason)),
              ),
              h('p', { className: 'qa-hint' }, '画面每 1.5 秒自动重试；也可点击上方「刷新设备」重新加载模拟器会话。'),
            )
          : h(
              'div',
              { className: 'qa-stack' },
              h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 } },
                h('span', { className: 'qa-hint' }, screenMeta),
                h('span', { className: 'qa-badge ' + (screen.source === 'emulator' ? 'qa-badge-running' : 'qa-badge-draft') }, screenSourceLabel ?? '设备'),
              ),
              h(AndroidPhoneBezel, {
                frame: screen,
                compact: false,
                interactive: true,
                onPointerDown: onScreenPointerDown,
                onPointerUp: onScreenPointerUp,
                onPointerCancel: () => setDrag(null),
              }),
              h('p', { className: 'qa-hint' }, '在画面上单击 = 点击，按住拖动 = 滑动；坐标按设备原始分辨率换算。每次操作后会自动落盘一张截图到「逐步证据」。'),
              h(
                'div',
                { className: 'qa-row', style: { flexWrap: 'wrap', gap: 8 } },
                h('input', {
                  value: inputText,
                  placeholder: '输入 ASCII 文本，回车发送（中文需设备安装 ADBKeyboard）',
                  style: { flex: '1 1 260px' },
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setInputText(event.target.value),
                  onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) void sendText()
                  },
                }),
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendText() } }, '发送文本'),
              ),
              h(
                'div',
                { className: 'qa-row', style: { flexWrap: 'wrap', gap: 8 } },
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendInput({ action: 'key', key: 'back' }, '按键「设备返回键」') } }, '设备返回键'),
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendInput({ action: 'key', key: 'home' }, '按键「设备主页键」') } }, '设备主页键'),
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendInput({ action: 'key', key: 'recents' }, '按键「最近任务」') } }, '最近任务'),
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendInput({ action: 'key', key: 'enter' }, '按键「回车」') } }, '回车'),
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendInput({ action: 'key', key: 'delete' }, '按键「退格」') } }, '退格'),
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void takeScreenshot() } }, actionBusy ? '处理中…' : '截屏留证'),
              ),
              h(
                'div',
                { className: 'qa-row', style: { flexWrap: 'wrap', gap: 8 } },
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendInput({ action: 'key', key: 'volume_up' }, '按键「音量 +」') } }, '音量 +'),
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendInput({ action: 'key', key: 'volume_down' }, '按键「音量 -」') } }, '音量 -'),
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendInput({ action: 'key', key: 'power' }, '按键「电源」') } }, '电源'),
                h(QaButton, { size: 'sm', disabled: actionBusy, onClick: () => { void sendInput({ action: 'rotate' }, '切换「横竖屏」') } }, '旋转屏幕'),
              ),
            )

    const evidenceTab = evidence.length === 0
      ? h(Empty, { text: '暂无逐步证据', hint: '在「人工操作」中点击、滑动、输入或截屏后，系统会自动保存设备截图并在此展示路径与时间。' })
      : h(
          'div',
          { className: 'qa-stack' },
          evidence.map((item) => h(
            'div',
            { key: item.path, className: 'qa-card qa-stack' },
            h(
              'div',
              { className: 'qa-row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 } },
              h('strong', null, item.label),
              h(
                'div',
                { className: 'qa-row', style: { gap: 6 } },
                h('span', { className: 'qa-badge ' + (item.source === 'emulator' ? 'qa-badge-running' : 'qa-badge-draft') }, item.source === 'emulator' ? '模拟器' : '真机'),
                h('span', { className: 'qa-hint' }, item.width + ' × ' + item.height + ' · ' + nowText(item.capturedAt)),
              ),
            ),
            h('div', { className: 'qa-hint' }, '序列号 ' + item.serial),
            h('code', { className: 'qa-mono', style: { wordBreak: 'break-all' } }, item.path),
          )),
          h('p', { className: 'qa-hint' }, '证据截图保存在本机插件数据目录，可在宿主文件系统中直接查看；仅记录操作与画面，不包含设备内应用数据。'),
        )

    const operationPanel = h(
      'div',
      { className: 'qa-panel' },
      h(
        'div',
        { className: 'qa-panel-head' },
        h('h3', null, '操作区域'),
        h('span', { className: 'qa-hint' }, '实验性 · adb 截图轮询预览（约 1.5 秒一帧）'),
      ),
      h(
        'div',
        { style: { padding: '12px 16px 0' } },
        h(
          'div',
          { className: 'qa-tabs', role: 'tablist' },
          tabButton('manual', '人工操作'),
          tabButton('target', '目标执行'),
          tabButton('evidence', '逐步证据'),
        ),
      ),
      h(
        'div',
        { style: { padding: '12px 16px' } },
        tab === 'manual'
          ? manualTab
          : tab === 'target'
            ? h(Empty, {
                text: '目标执行尚未接入',
                hint: '后续版本将支持按控件或文本定位并执行点击与输入；当前可先维护设备与脚本资产。',
              })
            : evidenceTab,
      ),
    )

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: error ?? list.error }),
      notice ? h('div', { className: 'qa-success' }, notice) : null,
      h(PageHead, {
        title: '设备工作台',
        subtitle: '选择已登记设备或运行中的模拟器查看状态；「人工操作」提供 adb 截图轮询的设备画面、点击/滑动/文本输入与截图留证。',
        actions: h(
          'div',
          { className: 'qa-table-actions' },
          h(QaButton, { variant: 'primary', onClick: () => { list.reload(); sessions.reload() } }, '刷新设备'),
          h(QaButton, { onClick: () => { void runDetect() }, disabled: busy }, busy ? '检测中…' : '检测 adb 环境'),
          h(QaNavButton, { moduleId: 'app', pageId: 'devices' }, '← 返回设备管理'),
        ),
      }),
      list.loading && sessions.loading
        ? h(Empty, { text: '正在加载设备与模拟器…' })
        : devices.length === 0 && sessionItems.length === 0
          ? h(Empty, {
              text: '还没有可用设备',
              hint: '先到「环境与模拟」启动一台 Android 模拟器，或到设备管理检测 adb、手动登记设备，再回到工作台选择使用。',
              action: h(QaNavButton, { moduleId: 'app', pageId: 'env-simulator', variant: 'primary' }, '去环境与模拟'),
            })
          : h(
              'div',
              { className: 'qa-stack' },
              h(
                'div',
                { className: 'qa-panel' },
                h(
                  'div',
                  { className: 'qa-panel-head' },
                  h('h3', null, '工作台设备'),
                  h('span', { className: 'qa-hint' }, `${devices.length} 台已登记 · ${sessionItems.length} 台模拟器运行中`),
                ),
                h(
                  'div',
                  { className: 'qa-row', style: { padding: '12px 16px', alignItems: 'center' } },
                  h('span', { className: 'qa-hint' }, '选择设备'),
                  h(
                    QaSelect,
                    {
                      value: selectedEmulator !== null ? 'emu:' + (selectedEmulator.serial ?? '') : 'device:' + (selected?.id ?? ''),
                      'aria-label': '选择工作台设备',
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                        const next = event.target.value
                        if (next.startsWith('emu:')) {
                          setSelectedSerial(next.slice(4))
                          setSelectedId(null)
                        } else {
                          setSelectedId(next.startsWith('device:') ? next.slice(7) : next)
                          setSelectedSerial(null)
                        }
                        setNotice(null)
                        setError(null)
                      },
                    },
                    devices.map((item) =>
                      h('option', { key: 'device:' + item.id, value: 'device:' + item.id }, `${item.name}（已登记 · ${DEVICE_STATUS_LABEL[item.status] ?? item.status}）`),
                    ),
                    sessionItems.map((item) =>
                      h('option', { key: 'emu:' + item.name, value: 'emu:' + (item.serial ?? ''), disabled: !item.serial }, `模拟器 · ${item.name}（${sessionLabel(item)}）`),
                    ),
                  ),
                  h(
                    QaButton,
                    { size: 'sm', disabled: busy || selectedEmulator !== null || !selected || selected.status === 'online', onClick: () => { void changeStatus('online') } },
                    '连接设备',
                  ),
                  h(
                    QaButton,
                    { size: 'sm', variant: 'danger', disabled: busy || selectedEmulator !== null || !selected || selected.status === 'offline', onClick: () => { void changeStatus('offline') } },
                    '断开设备',
                  ),
                ),
                h(
                  'p',
                  { className: 'qa-hint', style: { padding: '0 16px 14px' } },
                  '运行中的模拟器会以「模拟器 · 名称」出现在选择器中，属临时设备，可直接使用或「登记为资产」长期复用；选中模拟器或在线设备后，「人工操作」会经插件自管 adb 轮询设备画面（约 1.5 秒一帧），支持点击、滑动、文本与按键，并在每次操作后自动截图留证。「连接设备 / 断开设备」只同步已登记设备的平台状态。',
                ),
              ),
              infoPanel,
              statusPanel,
              detectPanel,
              operationPanel,
            ),
    )
  }

  return { AppDeviceWorkbenchPage }
}
