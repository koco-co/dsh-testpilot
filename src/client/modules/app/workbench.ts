/**
 * dsh-testpilot APP 设备工作台（设备选择、画面实时轮询、交互操作与截图留证）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { createAndroidPhoneComponents } from './phone-frame.js'
import { buildRecordedAppScriptSource, createRecordedStep, type RecordedAppStep } from './recording.js'
import { resolveWorkbenchSelection } from './workbench-selection.js'
import {
  DEVICE_STATE_CLASS,
  DEVICE_STATUS_LABEL,
  focusField,
  type AndroidEvidenceItem,
  type AndroidScreenView,
  type AndroidScreenshotView,
  type AndroidSessionView,
  type DeviceDetectResult,
  type DeviceItem,
  type WorkbenchDevicePayload,
} from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

export function createAppWorkbenchSection(kit: ClientKit) {
  const { AndroidPhoneBezel } = createAndroidPhoneComponents(kit)
  const {
    h,
    React,
    useState,
    useEffect,
    call,
    fetchRaw,
    useLoad,
    usePageAction,
    navigateWorkbench,
    nowText,
    Button,
    Seg,
    Select,
    Modal,
    NavButton,
    PageHead,
    ErrorBanner,
    Empty,
  } = kit

  /**
   * 设备工作台（#34 / #36 v1，#111 / #43 扩展）：
   * 提供已登记设备与运行中模拟器的选择、设备信息、登记状态同步；
   * #43 起在「人工操作」中经 adb 截图轮询展示设备画面，支持点击、滑动、文本输入、按键与截图留证。
   */
  function AppDeviceWorkbenchPage(): JSX.Element {
    const list = useLoad<{ items: DeviceItem[] }>(() => call('/tp/api/devices'), [])
    const devices = list.data?.items ?? []
    const sessions = useLoad<{ sessions: AndroidSessionView[] }>(() => call('/tp/api/android/sessions'), [])
    const sessionItems = sessions.data?.sessions ?? []
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [selectedSerial, setSelectedSerial] = useState<string | null>(null)
    const [tab, setTab] = useState<'manual' | 'target' | 'evidence'>('manual')
    const [detect, setDetect] = useState<DeviceDetectResult | null>(null)
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    // #43 / #150：scrcpy 高帧率流 + adb 轮询降级、输入与截图证据。
    const streamCapLoad = useLoad<{ available: boolean; reason: string | null }>(
      () =>
        call('/tp/api/android/stream/status').catch(() => ({
          available: false,
          reason: '无法探测投屏流能力，已使用 adb 轮询模式。',
        })),
      [],
    )
    const streamCap = streamCapLoad.data
    const [streamMode, setStreamMode] = useState<'auto' | 'adb'>('auto')
    const [streamFallbackReason, setStreamFallbackReason] = useState<string | null>(null)
    const [streamSize, setStreamSize] = useState<{ width: number; height: number } | null>(null)
    const [streamFps, setStreamFps] = useState(0)
    const [streamReady, setStreamReady] = useState(false)
    const streamCanvasRef = React.useRef<HTMLCanvasElement | null>(null)
    const [screen, setScreen] = useState<AndroidScreenView | null>(null)
    const [screenError, setScreenError] = useState<string | null>(null)
    const [actionBusy, setActionBusy] = useState(false)
    const [inputText, setInputText] = useState('')
    const [evidence, setEvidence] = useState<AndroidEvidenceItem[]>([])
    const [drag, setDrag] = useState<{ startX: number; startY: number; pointerId: number } | null>(null)
    // #186：录制人工操作序列并导出为 APP 自动化用例。
    const [recording, setRecording] = useState(false)
    const [recordedSteps, setRecordedSteps] = useState<RecordedAppStep[]>([])
    const [exportOpen, setExportOpen] = useState(false)
    const [exportName, setExportName] = useState('')
    const [exportDesc, setExportDesc] = useState('')
    const [exportNameError, setExportNameError] = useState('')
    const [exportBusy, setExportBusy] = useState(false)
    const [exportClearAfter, setExportClearAfter] = useState(true)
    const [uiTreeBusy, setUiTreeBusy] = useState(false)
    const [uiTreeNodes, setUiTreeNodes] = useState<
      Array<{
        class?: string
        resourceId?: string
        text?: string
        contentDesc?: string
        bounds?: string
        clickable?: boolean
        depth?: number
      }>
    >([])
    const [uiTreeCapturedAt, setUiTreeCapturedAt] = useState<string | null>(null)
    const [uiTreeSource, setUiTreeSource] = useState<string | null>(null)
    const [uiTreeWarning, setUiTreeWarning] = useState<string | null>(null)

    const captureUiTree = async (): Promise<void> => {
      if (!selected) {
        setError('请先选择一个已登记设备后再抓取控件树')
        return
      }
      setUiTreeBusy(true)
      setError(null)
      try {
        const res = await call(`/tp/api/app/devices/${encodeURIComponent(selected.id)}/ui-tree`)
        setUiTreeNodes(Array.isArray(res.nodes) ? res.nodes : [])
        setUiTreeCapturedAt(typeof res.capturedAt === 'string' ? res.capturedAt : null)
        setUiTreeSource(typeof res.source === 'string' ? res.source : null)
        setUiTreeWarning(typeof res.warning === 'string' ? res.warning : null)
        if (res.source === 'adb') {
          setNotice(
            `已通过 adb 实时抓取设备 ${selected.name} 控件树（${Array.isArray(res.nodes) ? res.nodes.length : 0} 个节点）`,
          )
        } else {
          setNotice(null)
          setUiTreeWarning(
            res.warning ??
              `设备 ${selected.name} 当前未通过 adb 实时连接，以下仅为离线占位节点，不可作为真实定位器使用`,
          )
        }
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setUiTreeBusy(false)
      }
    }

    const semanticLocatorOf = (node: {
      class?: string
      resourceId?: string
      text?: string
      contentDesc?: string
    }): string => {
      if (node.contentDesc?.trim()) return `~${node.contentDesc.trim()}`
      if (node.resourceId?.trim()) return `id=${node.resourceId.trim()}`
      if (node.text?.trim()) return `android=new UiSelector().text("${node.text.trim()}")`
      return node.class ?? 'android.view.View'
    }
    const [exportedScript, setExportedScript] = useState<{ id: string; name: string } | null>(null)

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

    const sessionLabel = (session: AndroidSessionView): string =>
      session.state === 'online'
        ? '已连接'
        : session.state === 'orphan'
          ? '孤儿进程'
          : session.state === 'offline'
            ? '已离线'
            : '等待开机'
    const { selectedEmulator, selected, screenSerial } = resolveWorkbenchSelection(
      devices,
      sessionItems,
      selectedId,
      selectedSerial,
    )
    const selectedStatusLabel = selected
      ? (DEVICE_STATUS_LABEL[selected.status] ?? selected.status)
      : selectedEmulator
        ? '模拟器 · ' + sessionLabel(selectedEmulator)
        : '未选择'
    const detected = detect?.devices ?? []
    const screenSourceLabel =
      screen?.source === 'emulator'
        ? '模拟器'
        : screen?.source === 'physical'
          ? '真机'
          : screenSerial?.startsWith('emulator-')
            ? '模拟器'
            : screenSerial
              ? '真机'
              : null
    const serialDetectedOnline =
      screenSerial !== null &&
      (selectedEmulator
        ? selectedEmulator.state === 'online'
        : sessionItems.some((s) => s.serial === screenSerial && s.state === 'online') ||
          Boolean(detect && detected.some((d) => d.serial === screenSerial && d.state === 'device')))
    const useScrcpyStream =
      tab === 'manual' &&
      screenSerial !== null &&
      serialDetectedOnline &&
      streamMode === 'auto' &&
      Boolean(streamCap?.available) &&
      streamFallbackReason === null &&
      typeof fetchRaw === 'function' &&
      typeof VideoDecoder !== 'undefined'

    useEffect(() => {
      setStreamFallbackReason(null)
    }, [screenSerial])

    // #150：scrcpy H.264 SSE 流读取 + WebCodecs VideoDecoder 硬件解码，失败或超时自动降级为 adb 轮询。
    useEffect(() => {
      if (
        !useScrcpyStream ||
        screenSerial === null ||
        typeof fetchRaw !== 'function' ||
        typeof VideoDecoder === 'undefined'
      ) {
        setStreamReady(false)
        setStreamFps(0)
        return
      }
      const controller = new AbortController()
      let cancelled = false
      let gotFirstFrame = false
      let frameCount = 0
      let hasKeyframe = false
      let configBytes: Uint8Array | null = null
      let decoder: VideoDecoder | null = null

      const firstFrameTimer = setTimeout(() => {
        if (!cancelled && !gotFirstFrame) {
          controller.abort()
          setStreamFallbackReason('scrcpy 首帧连接超时，已自动降级为 adb 轮询。')
        }
      }, 6_000)
      const fpsTimer = setInterval(() => {
        if (!cancelled) {
          setStreamFps(frameCount)
          frameCount = 0
        }
      }, 1000)

      const decodeBase64 = (b64: string): Uint8Array => {
        const bin = atob(b64)
        const out = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
        return out
      }

      const startStream = async (): Promise<void> => {
        try {
          const support = await VideoDecoder.isConfigSupported({ codec: 'avc1.42001f' })
          if (!support.supported) {
            if (!cancelled) setStreamFallbackReason('当前浏览器不支持 H.264 硬件解码，已自动降级为 adb 轮询。')
            return
          }
          decoder = new VideoDecoder({
            output: (frame) => {
              const canvas = streamCanvasRef.current
              if (canvas && !cancelled) {
                const w = frame.displayWidth || frame.codedWidth
                const hVal = frame.displayHeight || frame.codedHeight
                if (canvas.width !== w || canvas.height !== hVal) {
                  canvas.width = w
                  canvas.height = hVal
                }
                const ctx = canvas.getContext('2d')
                if (ctx) ctx.drawImage(frame, 0, 0, w, hVal)
              }
              frame.close()
              if (!gotFirstFrame) {
                gotFirstFrame = true
                clearTimeout(firstFrameTimer)
                if (!cancelled) setStreamReady(true)
              }
              frameCount += 1
            },
            error: () => {
              if (!cancelled) setStreamFallbackReason('scrcpy 视频解码异常，已自动降级为 adb 轮询。')
            },
          })
          decoder.configure({ codec: 'avc1.42001f', optimizeForLatency: true })

          const res = await fetchRaw('/tp/api/android/stream?serial=' + encodeURIComponent(screenSerial), {
            signal: controller.signal,
          })
          if (!res.ok || !res.body) {
            const payload = await res.json().catch(() => ({}) as { error?: string })
            if (!cancelled)
              setStreamFallbackReason(payload.error ?? `高帧率流不可用（HTTP ${res.status}），已自动降级为 adb 轮询。`)
            return
          }
          const w = Number(res.headers.get('x-tp-device-width') ?? '')
          const hVal = Number(res.headers.get('x-tp-device-height') ?? '')
          if (Number.isFinite(w) && w > 0 && Number.isFinite(hVal) && hVal > 0 && !cancelled) {
            setStreamSize({ width: w, height: hVal })
          }
          const reader = res.body.getReader()
          const textDecoder = new TextDecoder()
          let textBuf = ''
          let timestampUs = 0
          while (!cancelled) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value || value.length === 0) continue
            textBuf += textDecoder.decode(value, { stream: true })
            let sep = textBuf.indexOf('\n\n')
            while (sep !== -1) {
              const block = textBuf.slice(0, sep)
              textBuf = textBuf.slice(sep + 2)
              for (const line of block.split('\n')) {
                if (!line.startsWith('data: ')) continue
                const rawLine = line.slice(6).trim()
                const colon = rawLine.indexOf(':')
                if (colon <= 0) continue
                const kind = rawLine.slice(0, colon)
                const bytes = decodeBase64(rawLine.slice(colon + 1))
                if (kind === 'c') {
                  configBytes = bytes
                  continue
                }
                if (kind === 'k') {
                  let chunkBytes = bytes
                  if (configBytes) {
                    const merged = new Uint8Array(configBytes.length + bytes.length)
                    merged.set(configBytes, 0)
                    merged.set(bytes, configBytes.length)
                    chunkBytes = merged
                    configBytes = null
                  }
                  hasKeyframe = true
                  decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: timestampUs, data: chunkBytes }))
                  timestampUs += 66_000
                  continue
                }
                if (kind === 'd' && hasKeyframe) {
                  decoder.decode(new EncodedVideoChunk({ type: 'delta', timestamp: timestampUs, data: bytes }))
                  timestampUs += 66_000
                }
              }
              sep = textBuf.indexOf('\n\n')
            }
          }
          if (!cancelled) setStreamFallbackReason('高帧率投屏流已结束，已自动降级为 adb 轮询。')
        } catch (cause) {
          if (!cancelled && !(cause instanceof DOMException && cause.name === 'AbortError')) {
            setStreamFallbackReason('高帧率投屏连接异常，已自动降级为 adb 轮询。')
          }
        }
      }

      void startStream()
      return () => {
        cancelled = true
        clearTimeout(firstFrameTimer)
        clearInterval(fpsTimer)
        controller.abort()
        try {
          if (decoder && decoder.state !== 'closed') decoder.close()
        } catch {
          // 解码器可能已提前关闭，卸载阶段忽略重复关闭异常
        }
        setStreamReady(false)
      }
    }, [useScrcpyStream, screenSerial])

    // 画面轮询（#43）：仅在非 scrcpy 流模式下运行，离开标签页即停止；设备离线/409 时退避至 8s 避免高频刷爆 409。
    useEffect(() => {
      if (tab !== 'manual' || screenSerial === null || useScrcpyStream) {
        if (!useScrcpyStream) {
          setScreen(null)
          setScreenError(null)
        }
        return
      }
      if (selected && selected.status !== 'online' && !serialDetectedOnline) {
        setScreen(null)
        setScreenError(
          `设备「${selected.name}」登记为离线，已暂停画面轮询；请先在「环境与模拟」启动模拟器或连接真机后将状态同步为在线。`,
        )
        return
      }
      let cancelled = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const tick = async (): Promise<void> => {
        if (cancelled) return
        let nextDelay = 1500
        try {
          const data = (await call('/tp/api/android/screen?serial=' + encodeURIComponent(screenSerial))) as {
            screen: AndroidScreenView
          }
          if (!cancelled) {
            setScreen(data.screen)
            setScreenError(null)
          }
        } catch (cause) {
          const status = (cause as { status?: number } | null)?.status
          if (status === 409 || status === 404) nextDelay = 8000
          if (!cancelled) setScreenError(toErrorMessage(cause))
        } finally {
          if (!cancelled)
            timer = setTimeout(() => {
              void tick()
            }, nextDelay)
        }
      }
      void tick()
      return () => {
        cancelled = true
        if (timer !== null) clearTimeout(timer)
      }
    }, [tab, screenSerial, useScrcpyStream, serialDetectedOnline, selected?.status, selected?.name])

    const runDetect = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        setDetect((await call('/tp/api/devices/detect')) as DeviceDetectResult)
      } catch (cause) {
        setError(toErrorMessage(cause))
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
        await call('/tp/api/devices/' + selected.id, { method: 'PATCH', body: JSON.stringify({ status }) })
        setNotice(
          status === 'online'
            ? `已将「${selected.name}」的登记状态同步为在线；选中后「人工操作」会按该序列号经 adb 尝试取画面。`
            : `已将「${selected.name}」的登记状态同步为离线。`,
        )
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const tabButton = (id: 'manual' | 'target' | 'evidence', label: string): JSX.Element =>
      h(
        'button',
        {
          key: id,
          type: 'button',
          role: 'tab',
          'aria-selected': tab === id,
          className: `tp-tab${tab === id ? ' tp-tab-active' : ''}`,
          onClick: () => setTab(id),
        },
        label,
      )

    /** 把运行中的模拟器（或 adb 检测结果）登记为平台设备资产，便于后续长期复用。 */
    const registerEmulator = async (name: string, serial: string, note: string): Promise<void> => {
      if (!serial) return
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        await call('/tp/api/devices', {
          method: 'POST',
          body: JSON.stringify({ name, platform: 'android', serial, note }),
        })
        setNotice(`已将模拟器「${name}」登记为平台设备资产。`)
        list.reload()
        sessions.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const statusPanel = selectedEmulator
      ? selectedEmulator.state === 'online'
        ? h(
            'div',
            { className: 'tp-success' },
            '模拟器已在线，adb 已连接；可在「人工操作」中查看实时画面、点击、滑动、输入文本与截屏留证。',
          )
        : h(
            'div',
            { className: 'tp-alert-bar' },
            h(
              'div',
              { className: 'tp-alert-main' },
              h(
                'span',
                { className: 'tp-alert-text' },
                selectedEmulator.state === 'orphan'
                  ? '模拟器进程存活但 adb 无记录，属于孤儿进程；可回到「环境与模拟 → 模拟器运行会话」强制结束，或重新启动模拟器。'
                  : '模拟器正在启动，等待系统开机完成（sys.boot_completed=1）后会自动变为「已连接」。',
              ),
            ),
          )
      : selected
        ? selected.status === 'online'
          ? h(
              'div',
              { className: 'tp-success' },
              '设备登记为在线；「人工操作」会按该序列号经 adb 取画面，若设备实际未连接会给出具体原因。',
            )
          : h(
              'div',
              { className: 'tp-alert-bar' },
              h(
                'div',
                { className: 'tp-alert-main' },
                h(
                  'span',
                  { className: 'tp-alert-text' },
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
          { className: 'tp-panel' },
          h(
            'div',
            { className: 'tp-panel-head' },
            h('h3', null, '模拟器信息'),
            h(
              'span',
              {
                className:
                  'tp-badge ' +
                  (selectedEmulator.state === 'online'
                    ? 'tp-badge-confirmed'
                    : selectedEmulator.state === 'orphan'
                      ? 'tp-badge-failed'
                      : 'tp-badge-running'),
              },
              sessionLabel(selectedEmulator),
            ),
          ),
          h(
            'div',
            { className: 'tp-px-4 tp-py-3' },
            h('div', { className: 'tp-kv' }, h('span', null, '虚拟设备'), h('span', null, selectedEmulator.name)),
            h(
              'div',
              { className: 'tp-kv' },
              h('span', null, '序列号'),
              h('code', { className: 'tp-mono' }, selectedEmulator.serial ?? '—'),
            ),
            h(
              'div',
              { className: 'tp-kv' },
              h('span', null, '来源'),
              h('span', null, '模拟器（临时设备，未计入设备资产）'),
            ),
            h(
              'div',
              { className: 'tp-kv' },
              h('span', null, '状态'),
              h(
                'span',
                { className: 'tp-hint' },
                sessionLabel(selectedEmulator) + (selectedEmulator.warning ? ' · ' + selectedEmulator.warning : ''),
              ),
            ),
            h(
              'div',
              { className: 'tp-kv' },
              h('span', null, '运行时长'),
              h(
                'span',
                { className: 'tp-hint' },
                Math.max(0, Math.round((selectedEmulator.elapsedMs ?? 0) / 1000)) + ' 秒',
              ),
            ),
            h(
              'div',
              { className: 'tp-kv' },
              h('span', null, '启动日志'),
              h(
                'code',
                { className: 'tp-mono tp-ellipsis', title: selectedEmulator.logPath },
                selectedEmulator.logPath || '—',
              ),
            ),
            h(
              'div',
              { className: 'tp-row tp-flex-end tp-pt-2' },
              devices.some((item) => item.serial && item.serial === selectedEmulator.serial)
                ? h('span', { className: 'tp-hint' }, '该模拟器序列号已登记为平台设备资产。')
                : h(
                    Button,
                    {
                      size: 'sm',
                      disabled: busy || !selectedEmulator.serial,
                      onClick: () => {
                        void registerEmulator(
                          selectedEmulator.name,
                          selectedEmulator.serial ?? '',
                          '本机模拟器 · ' + sessionLabel(selectedEmulator),
                        )
                      },
                    },
                    busy ? '登记中…' : '登记为资产',
                  ),
            ),
          ),
        )
      : selected
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, '设备信息'),
              h(
                'span',
                { className: 'tp-badge ' + (DEVICE_STATE_CLASS[selected.status] ?? 'tp-badge-draft') },
                selectedStatusLabel,
              ),
            ),
            h(
              'div',
              { className: 'tp-px-4 tp-py-3' },
              h('div', { className: 'tp-kv' }, h('span', null, '设备名称'), h('span', null, selected.name)),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '设备编号'),
                h('span', { className: 'tp-mono' }, selected.id),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '平台'),
                h('span', null, selected.platform === 'ios' ? 'iOS' : 'Android'),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '序列号'),
                h('code', { className: 'tp-mono' }, selected.serial || '—'),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '来源'),
                h('span', null, selected.source === 'adb' ? 'adb 探测' : '手动登记'),
              ),
              selected.note
                ? h(
                    'div',
                    { className: 'tp-kv' },
                    h('span', null, '备注'),
                    h('span', { className: 'tp-hint' }, selected.note),
                  )
                : null,
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '更新时间'),
                h('span', { className: 'tp-hint' }, nowText(selected.meta.updatedAt)),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, 'adb 识别'),
                h(
                  'span',
                  { className: 'tp-hint' },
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
          { className: 'tp-panel' },
          h(
            'div',
            { className: 'tp-panel-head' },
            h('h3', null, 'adb 环境检查'),
            h(
              'span',
              { className: 'tp-hint' },
              detect.adb.available ? 'adb：' + (detect.adb.path ?? '已找到') : '未找到 adb',
            ),
          ),
          h(
            'p',
            { className: 'tp-hint tp-px-4 tp-py-3' },
            detect.adb.available
              ? detected.length === 0
                ? '已找到 adb，但当前没有已连接且授权调试的设备。连接设备、开启 USB 调试或先启动本机模拟器后可再次检测。'
                : `检测到 ${detected.length} 台设备${detected.some((device) => device.source === 'emulator') ? '（含本机模拟器）' : ''}；设备管理页可把识别到的设备登记为平台资产。`
              : (detect.hint ?? '未检测到本机 adb，请到「环境与模拟」点「安装运行环境」完成一键安装。'),
          ),
          detect.error ? h('p', { className: 'tp-error tp-px-4' }, detect.error) : null,
          detected.length === 0
            ? null
            : h(
                'div',
                { className: 'tp-grid tp-px-4 tp-py-3' },
                detected.map((device) =>
                  h(
                    'div',
                    { key: device.serial, className: 'tp-card tp-stack' },
                    h(
                      'div',
                      { className: 'tp-row tp-flex-between tp-gap-1' },
                      h('strong', null, device.model || device.serial),
                      h(
                        'div',
                        { className: 'tp-row tp-gap-1' },
                        h(
                          'span',
                          {
                            className:
                              'tp-badge ' + (device.source === 'emulator' ? 'tp-badge-running' : 'tp-badge-draft'),
                          },
                          device.source === 'emulator' ? '模拟器' : '真机',
                        ),
                        h(
                          'span',
                          { className: 'tp-badge ' + (DEVICE_STATE_CLASS[device.state] ?? 'tp-badge-draft') },
                          device.state,
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-kv' },
                      h('span', null, '序列号'),
                      h('code', { className: 'tp-mono' }, device.serial),
                    ),
                    h('div', { className: 'tp-kv' }, h('span', null, '系统'), h('span', null, device.os || '—')),
                    devices.some((item) => item.serial && item.serial === device.serial)
                      ? h('div', { className: 'tp-hint' }, '该序列号已登记为平台设备资产。')
                      : device.source === 'emulator'
                        ? h(
                            'div',
                            { className: 'tp-row tp-flex-between tp-gap-1' },
                            h('span', { className: 'tp-hint' }, '来自本机模拟器，属临时设备。'),
                            h(
                              Button,
                              {
                                size: 'sm',
                                disabled: busy,
                                onClick: () => {
                                  void registerEmulator(
                                    device.model || device.serial,
                                    device.serial,
                                    '本机模拟器 · ' + (device.os || 'Android'),
                                  )
                                },
                              },
                              '登记为资产',
                            ),
                          )
                        : null,
                  ),
                ),
              ),
        )
      : null

    /** #43：把浏览器画面坐标换算为设备原始分辨率坐标。 */
    const mapClientPoint = (
      clientX: number,
      clientY: number,
      rect: DOMRect,
      frame: { width: number; height: number },
    ): { x: number; y: number } => {
      const ratioX = rect.width > 0 ? Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1) : 0
      const ratioY = rect.height > 0 ? Math.min(Math.max((clientY - rect.top) / rect.height, 0), 1) : 0
      return { x: Math.round(ratioX * frame.width), y: Math.round(ratioY * frame.height) }
    }

    /** #43：落盘一张设备截图并加入逐步证据，返回失败原因（成功为 null）。 */
    const captureEvidence = async (label: string): Promise<string | null> => {
      if (!screenSerial) return '未选择设备'
      try {
        const data = (await call('/tp/api/android/screenshot', {
          method: 'POST',
          body: JSON.stringify({ serial: screenSerial }),
        })) as { screenshot: AndroidScreenshotView }
        setEvidence((items) => [{ ...data.screenshot, label }, ...items].slice(0, 30))
        return null
      } catch (cause) {
        return toErrorMessage(cause)
      }
    }

    const activeFrameSize =
      screen?.available === true
        ? { width: screen.width, height: screen.height }
        : streamReady
          ? (streamSize ?? { width: 720, height: 1280 })
          : null

    const sendInput = async (payload: Record<string, unknown>, label: string): Promise<boolean> => {
      if (!screenSerial) {
        setError('请先选择运行中的模拟器或在线设备。')
        return false
      }
      setActionBusy(true)
      setError(null)
      setNotice(null)
      try {
        await call('/tp/api/android/input', {
          method: 'POST',
          body: JSON.stringify({ serial: screenSerial, ...payload }),
        })
        if (recording) {
          const step = createRecordedStep(payload, label, activeFrameSize)
          if (step) setRecordedSteps((prev) => [...prev, step])
        }
        const evidenceError = await captureEvidence(label)
        setNotice(label + '已下发。' + (evidenceError ? '留证截图失败：' + evidenceError : '已自动保存证据截图。'))
        return true
      } catch (cause) {
        setError(toErrorMessage(cause))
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

    const openExportModal = (): void => {
      const deviceTitle = selectedEmulator?.name ?? selected?.name ?? screenSerial ?? 'Android'
      setExportName(`${deviceTitle} 录制用例`)
      setExportDesc(`由设备工作台录制，共 ${recordedSteps.length} 步操作`)
      setExportNameError('')
      setExportOpen(true)
    }

    const generatedSource = buildRecordedAppScriptSource(recordedSteps, {
      serial: screenSerial,
      deviceName: selectedEmulator?.name ?? selected?.name ?? null,
    })

    const submitExport = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setError(null)
      if (!exportName.trim()) {
        setExportNameError('请填写自动化用例名称')
        focusField('tp-workbench-export-name')
        return
      }
      setExportBusy(true)
      try {
        const created = (await call('/tp/api/appscripts', {
          method: 'POST',
          body: JSON.stringify({
            name: exportName.trim(),
            platform: 'android',
            description: exportDesc.trim(),
            source: generatedSource,
          }),
        })) as { item?: { id: string; name: string }; id?: string; name?: string }
        const item = created.item ?? { id: created.id ?? '', name: exportName.trim() }
        setExportedScript({ id: item.id, name: item.name })
        setExportOpen(false)
        if (exportClearAfter) setRecordedSteps([])
        setNotice(`已导出为 APP 自动化用例「${item.name}」${item.id ? `（${item.id}）` : ''}。`)
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setExportBusy(false)
      }
    }

    const onScreenPointerDown = (event: React.PointerEvent<HTMLElement>): void => {
      if (actionBusy || activeFrameSize === null) return
      event.currentTarget.setPointerCapture(event.pointerId)
      setDrag({ startX: event.clientX, startY: event.clientY, pointerId: event.pointerId })
    }

    const onScreenPointerUp = (event: React.PointerEvent<HTMLElement>): void => {
      const start = drag
      setDrag(null)
      if (!start || start.pointerId !== event.pointerId || activeFrameSize === null || actionBusy) return
      const rect = event.currentTarget.getBoundingClientRect()
      const end = mapClientPoint(event.clientX, event.clientY, rect, activeFrameSize)
      const distance = Math.hypot(event.clientX - start.startX, event.clientY - start.startY)
      if (distance < 8) {
        void sendInput({ action: 'tap', x: end.x, y: end.y }, '点击设备画面（' + end.x + ', ' + end.y + '）')
        return
      }
      const origin = mapClientPoint(start.startX, start.startY, rect, activeFrameSize)
      void sendInput(
        { action: 'swipe', x1: origin.x, y1: origin.y, x2: end.x, y2: end.y, durationMs: 300 },
        '滑动设备画面（' + origin.x + ', ' + origin.y + ' → ' + end.x + ', ' + end.y + '）',
      )
    }

    const screenMeta = useScrcpyStream
      ? (streamSize ? streamSize.width + ' × ' + streamSize.height + ' · ' : '') +
        (screenSourceLabel ?? '设备') +
        ' · scrcpy 实时流（' +
        streamFps +
        ' fps）'
      : screen === null
        ? null
        : screen.available === true
          ? screen.width +
            ' × ' +
            screen.height +
            ' · ' +
            (screenSourceLabel ?? '设备') +
            ' · 画面时间 ' +
            nowText(screen.capturedAt)
          : '画面不可用 · ' + screen.reason

    const streamControls = h(
      'div',
      { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
      h(Seg, {
        value: streamMode,
        items: [
          { value: 'auto', label: streamCap?.available ? 'scrcpy 高帧率' : 'scrcpy（不可用）' },
          { value: 'adb', label: 'adb 标准轮询' },
        ],
        onChange: (next: string) => {
          setStreamFallbackReason(null)
          setStreamMode(next as 'auto' | 'adb')
        },
      }),
      streamFallbackReason !== null
        ? h(
            'div',
            { className: 'tp-row tp-gap-2 tp-flex-wrap' },
            h('span', { className: 'tp-hint' }, streamFallbackReason),
            h(
              Button,
              {
                size: 'sm',
                onClick: () => {
                  setStreamFallbackReason(null)
                  setStreamMode('auto')
                },
              },
              '重试 scrcpy',
            ),
          )
        : !streamCap?.available && streamCap?.reason
          ? h('span', { className: 'tp-hint' }, streamCap.reason)
          : null,
    )

    const recordingBar = h(
      'div',
      { className: 'tp-card tp-stack tp-gap-2' },
      h(
        'div',
        { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
        h(
          'div',
          { className: 'tp-row tp-gap-2 tp-flex-wrap' },
          h(
            'button',
            {
              type: 'button',
              role: 'switch',
              'aria-checked': recording,
              'aria-label': '录制为 APP 自动化脚本',
              className: 'tp-switch' + (recording ? ' tp-switch-on' : ''),
              onClick: () => setRecording((prev) => !prev),
            },
            h('span', { className: 'tp-switch-thumb' }),
          ),
          h('span', { className: 'tp-fw-500' }, '录制为 APP 自动化脚本'),
          h(
            'span',
            { className: 'tp-badge ' + (recording ? 'tp-badge-running' : 'tp-badge-draft') },
            recording ? `录制中 · ${recordedSteps.length} 步` : `已录制 ${recordedSteps.length} 步`,
          ),
        ),
        h(
          'div',
          { className: 'tp-row tp-gap-2 tp-flex-wrap' },
          recordedSteps.length > 0
            ? h(
                Button,
                { size: 'sm', variant: 'primary', disabled: actionBusy, onClick: openExportModal },
                '导出到自动化用例',
              )
            : null,
          recordedSteps.length > 0
            ? h(Button, { size: 'sm', disabled: actionBusy, onClick: () => setRecordedSteps([]) }, '清空录制')
            : null,
          exportedScript
            ? h(
                Button,
                { size: 'sm', onClick: () => navigateWorkbench('app', 'cases') },
                `前往自动化用例（${exportedScript.id || exportedScript.name}）`,
              )
            : null,
        ),
      ),
      recording && recordedSteps.length === 0
        ? h(
            'p',
            { className: 'tp-hint tp-m-0' },
            '录制已开启：在下方执行点击、滑动、输入文本、按键或旋转屏幕，操作会自动记录为脚本步骤。',
          )
        : null,
      recordedSteps.length > 0
        ? h(
            'div',
            { className: 'tp-stack tp-gap-1', style: { maxHeight: 160, overflowY: 'auto', paddingTop: 4 } },
            recordedSteps.map((step, index) =>
              h(
                'div',
                {
                  key: step.id,
                  className: 'tp-row tp-flex-between tp-gap-2',
                  style: {
                    padding: '4px 8px',
                    borderRadius: 'var(--tp-radius-md)',
                    background: 'var(--tp-bg-layer-1)',
                  },
                },
                h('span', { className: 'tp-hint tp-min-w-0 tp-break-word' }, `${index + 1}. ${step.label}`),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    'aria-label': `移除步骤 ${index + 1}`,
                    onClick: () => setRecordedSteps((prev) => prev.filter((item) => item.id !== step.id)),
                  },
                  '移除',
                ),
              ),
            ),
          )
        : null,
    )

    const screenReady = useScrcpyStream ? streamReady : screen !== null && screen.available === true

    const manualTab =
      screenSerial === null
        ? h(Empty, {
            text: '当前设备没有可用的画面序列号',
            hint: '请选择运行中的模拟器或已登记且平台为 Android 的在线设备；iOS 设备暂不支持 adb 投屏。',
            action: h(NavButton, { moduleId: 'app', pageId: 'env-simulator', variant: 'default' }, '去环境与模拟'),
          })
        : !screenReady && !useScrcpyStream && screen === null
          ? h(
              'div',
              { className: 'tp-stack' },
              streamControls,
              h(Empty, {
                text: '正在连接设备画面…',
                hint: screenError ?? '首次获取画面可能需要 1–2 秒；设备离线时会给出具体原因并自动重试。',
              }),
            )
          : !useScrcpyStream && screen !== null && screen.available === false
            ? h(
                'div',
                { className: 'tp-stack' },
                streamControls,
                h(
                  'div',
                  { className: 'tp-alert-bar' },
                  h('div', { className: 'tp-alert-main' }, h('span', { className: 'tp-alert-text' }, screen.reason)),
                ),
                h('p', { className: 'tp-hint' }, '画面每 1.5 秒自动重试；也可点击上方「刷新设备」重新加载模拟器会话。'),
              )
            : h(
                'div',
                { className: 'tp-stack' },
                streamControls,
                recordingBar,
                h(
                  'div',
                  { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
                  h('span', { className: 'tp-hint' }, screenMeta),
                  h(
                    'span',
                    {
                      className:
                        'tp-badge ' +
                        (useScrcpyStream || screen?.source === 'emulator' ? 'tp-badge-running' : 'tp-badge-draft'),
                    },
                    useScrcpyStream
                      ? streamReady
                        ? 'scrcpy · ' + streamFps + ' fps'
                        : 'scrcpy 连接中…'
                      : (screenSourceLabel ?? '设备'),
                  ),
                ),
                h(AndroidPhoneBezel, {
                  frame: useScrcpyStream ? null : screen?.available === true ? screen : null,
                  streamUrl: null,
                  useCanvas: useScrcpyStream,
                  canvasRef: streamCanvasRef,
                  compact: false,
                  interactive: true,
                  onPointerDown: onScreenPointerDown,
                  onPointerUp: onScreenPointerUp,
                  onPointerCancel: () => setDrag(null),
                }),
                h(
                  'p',
                  { className: 'tp-hint' },
                  '在画面上单击 = 点击，按住拖动 = 滑动；坐标按设备原始分辨率换算。每次操作后会自动落盘一张截图到「逐步证据」。',
                ),
                h(
                  'div',
                  { className: 'tp-row tp-flex-wrap tp-gap-2' },
                  h('input', {
                    value: inputText,
                    placeholder: '输入 ASCII 文本，回车发送（中文需设备安装 ADBKeyboard）',
                    className: 'tp-field-flex-lg',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setInputText(event.target.value),
                    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) void sendText()
                    },
                  }),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendText()
                      },
                    },
                    '发送文本',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-row tp-flex-wrap tp-gap-2' },
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendInput({ action: 'key', key: 'back' }, '按键「设备返回键」')
                      },
                    },
                    '设备返回键',
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendInput({ action: 'key', key: 'home' }, '按键「设备主页键」')
                      },
                    },
                    '设备主页键',
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendInput({ action: 'key', key: 'recents' }, '按键「最近任务」')
                      },
                    },
                    '最近任务',
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendInput({ action: 'key', key: 'enter' }, '按键「回车」')
                      },
                    },
                    '回车',
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendInput({ action: 'key', key: 'delete' }, '按键「退格」')
                      },
                    },
                    '退格',
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void takeScreenshot()
                      },
                    },
                    actionBusy ? '处理中…' : '截屏留证',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-row tp-flex-wrap tp-gap-2' },
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendInput({ action: 'key', key: 'volume_up' }, '按键「音量 +」')
                      },
                    },
                    '音量 +',
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendInput({ action: 'key', key: 'volume_down' }, '按键「音量 -」')
                      },
                    },
                    '音量 -',
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendInput({ action: 'key', key: 'power' }, '按键「电源」')
                      },
                    },
                    '电源',
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: actionBusy,
                      onClick: () => {
                        void sendInput({ action: 'rotate' }, '切换「横竖屏」')
                      },
                    },
                    '旋转屏幕',
                  ),
                ),
              )

    const evidenceTab =
      evidence.length === 0
        ? h(Empty, {
            text: '暂无逐步证据',
            hint: '在「人工操作」中点击、滑动、输入或截屏后，系统会自动保存设备截图并在此展示路径与时间。',
          })
        : h(
            'div',
            { className: 'tp-stack' },
            evidence.map((item) =>
              h(
                'div',
                { key: item.path, className: 'tp-card tp-stack' },
                h(
                  'div',
                  { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
                  h('strong', null, item.label),
                  h(
                    'div',
                    { className: 'tp-row tp-gap-1' },
                    h(
                      'span',
                      { className: 'tp-badge ' + (item.source === 'emulator' ? 'tp-badge-running' : 'tp-badge-draft') },
                      item.source === 'emulator' ? '模拟器' : '真机',
                    ),
                    h(
                      'span',
                      { className: 'tp-hint' },
                      item.width + ' × ' + item.height + ' · ' + nowText(item.capturedAt),
                    ),
                  ),
                ),
                h('div', { className: 'tp-hint' }, '序列号 ' + item.serial),
                h('code', { className: 'tp-mono tp-break-all' }, item.path),
              ),
            ),
            h(
              'p',
              { className: 'tp-hint' },
              '证据截图保存在本机插件数据目录，可在宿主文件系统中直接查看；仅记录操作与画面，不包含设备内应用数据。',
            ),
          )

    const operationPanel = h(
      'div',
      { className: 'tp-panel' },
      h(
        'div',
        { className: 'tp-panel-head' },
        h('h3', null, '操作区域'),
        h('span', { className: 'tp-hint' }, '实验性 · adb 截图轮询预览（约 1.5 秒一帧）'),
      ),
      h(
        'div',
        { className: 'tp-px-4 tp-pt-2' },
        h(
          'div',
          { className: 'tp-tabs', role: 'tablist' },
          tabButton('manual', '人工操作'),
          tabButton('evidence', '逐步证据'),
        ),
      ),
      h('div', { className: 'tp-px-4 tp-py-3' }, tab === 'manual' ? manualTab : evidenceTab),
    )

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: error ?? list.error }),
      notice ? h('div', { className: 'tp-success' }, notice) : null,
      h(PageHead, {
        moduleId: 'app',
        title: '设备工作台',
        subtitle:
          '选择已登记设备或运行中的模拟器查看状态；「人工操作」提供 adb 截图轮询的设备画面、点击/滑动/文本输入与截图留证。',
        actions: h(
          'div',
          { className: 'tp-table-actions' },
          h(
            Button,
            {
              onClick: () => {
                list.reload()
                sessions.reload()
              },
            },
            '刷新设备',
          ),
          h(
            Button,
            {
              onClick: () => {
                void runDetect()
              },
              disabled: busy,
            },
            busy ? '检测中…' : '检测 adb 环境',
          ),
          h(NavButton, { moduleId: 'app', pageId: 'devices' }, '返回设备管理'),
        ),
      }),
      list.loading && sessions.loading
        ? h(Empty, { text: '正在加载设备与模拟器…' })
        : devices.length === 0 && sessionItems.length === 0
          ? h(Empty, {
              text: '暂无可用设备',
              hint: '先在「环境与模拟」启动一台 Android 模拟器，或在「设备管理」检测 adb 并登记设备。',
              action: h(NavButton, { moduleId: 'app', pageId: 'env-simulator', variant: 'default' }, '去环境与模拟'),
            })
          : h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-panel' },
                h(
                  'div',
                  { className: 'tp-panel-head' },
                  h('h3', null, '工作台设备'),
                  h(
                    'span',
                    { className: 'tp-hint' },
                    `${devices.length} 台已登记 · ${sessionItems.length} 台模拟器运行中`,
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-row tp-px-4 tp-py-3' },
                  h('span', { className: 'tp-hint' }, '选择设备'),
                  h(
                    Select,
                    {
                      value:
                        selectedEmulator !== null
                          ? 'emu:' + (selectedEmulator.serial ?? '')
                          : 'device:' + (selected?.id ?? ''),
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
                      h(
                        'option',
                        { key: 'device:' + item.id, value: 'device:' + item.id },
                        `${item.name}（已登记 · ${DEVICE_STATUS_LABEL[item.status] ?? item.status}）`,
                      ),
                    ),
                    sessionItems.map((item) =>
                      h(
                        'option',
                        { key: 'emu:' + item.name, value: 'emu:' + (item.serial ?? ''), disabled: !item.serial },
                        `模拟器 · ${item.name}（${sessionLabel(item)}）`,
                      ),
                    ),
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: busy || selectedEmulator !== null || !selected || selected.status === 'online',
                      onClick: () => {
                        void changeStatus('online')
                      },
                    },
                    '连接设备',
                  ),
                  h(
                    Button,
                    {
                      size: 'sm',
                      variant: 'danger',
                      disabled: busy || selectedEmulator !== null || !selected || selected.status === 'offline',
                      onClick: () => {
                        void changeStatus('offline')
                      },
                    },
                    '断开设备',
                  ),
                ),
                h(
                  'p',
                  { className: 'tp-hint tp-px-4 tp-pb-2 tp-m-0' },
                  '运行中的模拟器会以「模拟器 · 名称」出现在选择器中，属临时设备，可直接使用或「登记为资产」长期复用；选中模拟器或在线设备后，「人工操作」会经插件自管 adb 轮询设备画面（约 1.5 秒一帧），支持点击、滑动、文本与按键，并在每次操作后自动截图留证。「连接设备 / 断开设备」只同步已登记设备的平台状态。',
                ),
              ),
              infoPanel,
              statusPanel,
              detectPanel,
              operationPanel,
              h(
                'div',
                { className: 'tp-panel' },
                h(
                  'div',
                  { className: 'tp-panel-head tp-flex-wrap tp-gap-2' },
                  h('h3', null, '控件树语义拾取（Android）'),
                  h(
                    Button,
                    {
                      size: 'sm',
                      variant: 'primary',
                      disabled: uiTreeBusy || !selected,
                      title: selected ? '抓取当前设备控件树并生成语义定位器' : '请先选择已登记设备',
                      onClick: () => {
                        void captureUiTree()
                      },
                    },
                    uiTreeBusy ? '抓取中…' : '抓取控件树',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-stack tp-px-4 tp-py-3 tp-gap-2' },
                  h(
                    'div',
                    { className: 'tp-hint' },
                    uiTreeCapturedAt
                      ? `最近抓取：${nowText(uiTreeCapturedAt)}（${uiTreeSource === 'adb' ? 'adb 实时 XML 解析' : '离线回退'} · 共 ${uiTreeNodes.length} 个节点；优先采用 ~accessibilityId / id= 语义定位器）`
                      : '点击「抓取控件树」通过插件自管 adb 获取当前页面 Android 控件层次结构，一键复制语义定位器用于编写或修复 APP 脚本。',
                  ),
                  uiTreeWarning ? h('div', { className: 'tp-alert-bar' }, uiTreeWarning) : null,
                  uiTreeNodes.length > 0
                    ? h(
                        'div',
                        { className: 'tp-stack tp-gap-1' },
                        ...uiTreeNodes.slice(0, 30).map((node, idx) => {
                          const locator = semanticLocatorOf(node)
                          const indentPx = Math.min(48, Math.max(0, (node.depth ?? 0) * 10))
                          return h(
                            'div',
                            {
                              key: idx,
                              className: 'tp-flex-between tp-flex-wrap tp-gap-2',
                              style: {
                                padding: '6px 10px',
                                marginLeft: indentPx,
                                border: '1px solid var(--tp-border-2)',
                                borderRadius: 'var(--tp-radius-sm)',
                              },
                            },
                            h(
                              'div',
                              { className: 'tp-min-w-0' },
                              h('div', { className: 'tp-mono tp-overflow-anywhere' }, locator),
                              h(
                                'div',
                                { className: 'tp-hint' },
                                `${node.class ?? 'View'}${node.text ? ` · 文本「${node.text}」` : ''}${node.bounds ? ` · ${node.bounds}` : ''}${node.clickable ? ' · 可点击' : ''}`,
                              ),
                            ),
                            h(
                              Button,
                              {
                                size: 'sm',
                                onClick: () => {
                                  void copyText(locator).then((ok) =>
                                    setNotice(ok ? `已复制语义定位器：${locator}` : `语义定位器：${locator}`),
                                  )
                                },
                              },
                              '复制定位器',
                            ),
                          )
                        }),
                      )
                    : null,
                ),
              ),
            ),
      exportOpen
        ? h(
            Modal,
            {
              title: '导出为 APP 自动化用例',
              description: '将工作台录制的操作序列生成 WebdriverIO / Appium 脚本并保存到「自动化用例」。',
              onClose: () => setExportOpen(false),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end tp-w-full tp-gap-2' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setExportOpen(false) }, '取消'),
                h(
                  'button',
                  {
                    type: 'submit',
                    form: 'tp-workbench-export-form',
                    className: 'tp-btn tp-btn-primary',
                    disabled: exportBusy,
                  },
                  exportBusy ? '导出中…' : '保存为自动化用例',
                ),
              ),
            },
            h(
              'form',
              {
                id: 'tp-workbench-export-form',
                className: 'tp-form',
                noValidate: true,
                onSubmit: (event: React.FormEvent) => {
                  void submitExport(event)
                },
              },
              h(
                'label',
                null,
                '用例名称',
                h('input', {
                  id: 'tp-workbench-export-name',
                  className: exportNameError ? 'tp-input-err' : undefined,
                  value: exportName,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setExportName(event.target.value)
                    if (exportNameError) setExportNameError('')
                  },
                  placeholder: '例如 首页滑动与设置打开',
                }),
                exportNameError ? h('div', { className: 'tp-field-err' }, exportNameError) : null,
              ),
              h(
                'label',
                null,
                '说明（可选）',
                h('input', {
                  value: exportDesc,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setExportDesc(event.target.value),
                  placeholder: '描述录制的业务场景',
                }),
              ),
              h(
                'label',
                null,
                `生成的脚本预览（${recordedSteps.length} 步）`,
                h(
                  'pre',
                  {
                    className: 'tp-mono tp-code-box tp-text-sm',
                    style: { maxHeight: 220 },
                  },
                  generatedSource,
                ),
              ),
              h(
                'label',
                { className: 'tp-row tp-gap-2 tp-cursor-pointer' },
                h('input', {
                  type: 'checkbox',
                  checked: exportClearAfter,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setExportClearAfter(event.target.checked),
                }),
                h('span', null, '导出后清空当前录制步骤'),
              ),
            ),
          )
        : null,
    )
  }

  return { AppDeviceWorkbenchPage }
}
