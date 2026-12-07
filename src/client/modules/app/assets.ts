/**
 * dsh-testpilot APP 自动化资产管理（设备管理、自动化脚本、公共流程、串行套件）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { createAndroidPhoneComponents } from './phone-frame.js'
import {
  DEVICE_STATE_CLASS,
  DEVICE_STATUS_LABEL,
  focusField,
  type AndroidSessionView,
  type AppFlowItem,
  type AppScriptItem,
  type DetectedDevice,
  type DeviceDetectResult,
  type DeviceItem,
  type SuiteItem,
} from './types.js'

export function createAppAssetsSection(kit: ClientKit) {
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
    getCachedToken,
    activeWorkspaceId,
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

  const { AndroidDeviceLivePreview } = createAndroidPhoneComponents(kit)

  function DevicesPage(): JSX.Element {
    const list = useLoad<{ items: DeviceItem[] }>(() => call('/qa/api/devices'), [])
    const sessions = useLoad<{ sessions: AndroidSessionView[] } | null>(() => call('/qa/api/android/sessions').catch(() => null), [])
    const [name, setName] = useState('')
    const [platform, setPlatform] = useState('android')
    const [serial, setSerial] = useState('')
    const [status, setStatus] = useState('')
    const [note, setNote] = useState('')
    const [showForm, setShowForm] = useState(false)
    const [detect, setDetect] = useState<DeviceDetectResult | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const items = list.data?.items ?? []
    const sessionItems = (sessions.data?.sessions ?? []).filter((session) => session.serial !== null && !items.some((item) => item.serial === session.serial))
    const available = items.filter((item) => item.status === 'online').length
    const occupied = items.filter((item) => item.status === 'busy').length
    const pending = items.filter((item) => item.status === 'unauthorized').length
    const detected = detect?.devices ?? []
    const detectedEmulatorCount = detected.filter((device) => device.source === 'emulator').length

    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setError(null)
      setNotice(null)
      if (!name.trim()) {
        setNameError('请填写设备名称')
        focusField('qa-device-name')
        return
      }
      setBusy(true)
      try {
        await call('/qa/api/devices', { method: 'POST', body: JSON.stringify({ name, platform, serial, note, status: status || undefined }) })
        setNotice(`设备「${name.trim()}」已登记。`)
        setNameError('')
        setName('')
        setSerial('')
        setStatus('')
        setNote('')
        setShowForm(false)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    /** 打开登记弹窗时清空上一次的行内校验错误，避免旧提示回显。 */
    const openForm = (): void => {
      setNameError('')
      setShowForm(true)
    }

    const runDetect = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        setDetect((await call('/qa/api/devices/detect')) as typeof detect)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const patchStatus = async (id: string, status: string): Promise<void> => {
      setBusy(true)
      setNotice(null)
      try {
        await call('/qa/api/devices/' + id, { method: 'PATCH', body: JSON.stringify({ status }) })
        const target = items.find((item) => item.id === id)
        setNotice(`已将「${target?.name ?? id}」标记为「${DEVICE_STATUS_LABEL[status] ?? status}」。`)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    /** 删除设备：#35 走全局自定义确认弹窗，禁止浏览器原生 confirm，且只能由弹窗内按钮关闭。 */
    const remove = async (item: DeviceItem): Promise<void> => {
      const confirmed = await qaConfirm(
        `确定删除设备「${item.name}」？删除后该设备会从已登记清单移除，需要重新登记并配置；已有脚本与套件不会被删除。`,
        { title: '删除设备', confirmLabel: '删除设备', danger: true },
      )
      if (!confirmed) return
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        await call('/qa/api/devices/' + item.id, { method: 'DELETE' })
        setNotice(`设备「${item.name}」已删除，设备列表已刷新。`)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const adopt = (device: DetectedDevice): void => {
      setName(device.model || device.serial)
      setPlatform('android')
      setSerial(device.serial)
      setStatus(device.state === 'device' ? 'online' : device.state === 'unauthorized' ? 'unauthorized' : 'offline')
      setNote((device.source === 'emulator' ? '本机模拟器 · ' : '') + (device.os ? device.os + (device.resolution ? ' · ' + device.resolution : '') : ''))
      openForm()
    }

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: error ?? list.error }),
      notice ? h('div', { className: 'qa-success' }, notice) : null,
      h(
        'div',
        { className: 'qa-row', style: { alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 } },
        h('div', { className: 'qa-hint' }, '当前支持安卓设备登记与 adb 环境探测（含本机模拟器，来源自动标注）；真机投屏与自动执行处于实验阶段。'),
        h(
          'div',
          { className: 'qa-row', style: { gap: 8 } },
          h(QaButton, { onClick: runDetect, disabled: busy }, busy ? '检查中…' : '检查执行环境'),
          h(QaButton, { onClick: () => { list.reload(); sessions.reload() } }, '刷新设备'),
          h(QaButton, { variant: 'primary', onClick: openForm }, '登记设备'),
        ),
      ),
      h(
        'div',
        { className: 'qa-kpis' },
        h(StatCard, { label: '可用设备', value: available, hint: '状态为在线的已登记设备' }),
        h(StatCard, { label: '占用中', value: occupied, hint: '正在被任务占用' }),
        h(StatCard, { label: '待授权', value: pending, hint: 'adb 检测到但未授权调试' }),
      ),
      detect
        ? h(
            'div',
            { className: 'qa-panel' },
            h('div', { className: 'qa-panel-head' },
              h('h3', null, '执行环境检查'),
              h('span', { className: 'qa-hint' }, detect.adb.available ? 'adb：' + (detect.adb.path ?? '已找到') : '未找到 adb'),
            ),
            h('p', { className: 'qa-hint', style: { padding: '0 16px' } }, detect.adb.available
              ? (detected.length === 0 ? '已找到 adb，但没有已连接且授权调试的设备。连接设备、开启 USB 调试或启动本机模拟器后可再次检查。' : '检测到 ' + detected.length + ' 台设备' + (detectedEmulatorCount > 0 ? '，其中 ' + detectedEmulatorCount + ' 台来自本机模拟器' : '') + '；点「登记为资产」可把设备写入平台。')
              : (detect.hint ?? '未检测到本机 adb，请到「环境与模拟」点「安装运行环境」完成一键安装。')),
            detect.error ? h('p', { className: 'qa-error', style: { padding: '0 16px' } }, detect.error) : null,
            detected.length === 0
              ? null
              : h('div', { className: 'qa-grid', style: { padding: '12px 16px' } }, detected.map((device) => h('div', { key: device.serial, className: 'qa-card qa-device-preview-card' },
                  h(AndroidDeviceLivePreview, {
                    serial: device.serial,
                    online: device.state === 'device',
                    compact: true,
                    placeholderText: device.state === 'device' ? '连接画面中…' : '设备 ' + device.state,
                  }),
                  h('div', { className: 'qa-device-preview-info' },
                    h('div', { className: 'qa-row', style: { justifyContent: 'space-between', gap: 6 } },
                      h('strong', null, device.model || device.serial),
                      h('div', { className: 'qa-row', style: { gap: 6 } },
                        h('span', { className: 'qa-badge ' + (device.source === 'emulator' ? 'qa-badge-running' : 'qa-badge-draft') }, device.source === 'emulator' ? '模拟器' : '真机'),
                        h('span', { className: 'qa-badge ' + (DEVICE_STATE_CLASS[device.state] ?? 'qa-badge-draft') }, device.state),
                      ),
                    ),
                    h('div', { className: 'qa-kv' }, h('span', null, '序列号'), h('code', { className: 'qa-mono' }, device.serial)),
                    h('div', { className: 'qa-kv' }, h('span', null, '系统'), h('span', null, device.os || '—')),
                    h('div', { className: 'qa-kv' }, h('span', null, '分辨率'), h('span', null, device.resolution || '—')),
                    h('div', { className: 'qa-kv' }, h('span', null, '前台应用'), h('span', { className: 'qa-ellipsis', title: device.activeTask }, device.activeTask || '—')),
                    device.source === 'emulator' ? h('div', { className: 'qa-hint' }, '来自本机模拟器，属临时设备；登记为资产后可长期在选择器中使用。') : null,
                    h('div', { className: 'qa-row', style: { gap: 8, flexWrap: 'wrap' } },
                      h(QaButton, { size: 'sm', onClick: () => adopt(device) }, '登记为资产'),
                      device.state === 'device'
                        ? h(QaButton, { size: 'sm', variant: 'primary', onClick: () => requestPageAction('app', 'device-workbench', 'select-device', { emulatorSerial: device.serial }) }, '在工作台使用')
                        : null,
                    ),
                  ),
                ))),
          )
        : null,
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '已登记设备'), h('span', { className: 'qa-hint' }, items.length + ' 台')),
        list.loading
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, { text: '还没有登记设备。点「检查执行环境」检测 adb，或手动「登记设备」。' })
            : h('div', { className: 'qa-grid', style: { padding: '12px 16px' } }, items.map((item) => h('div', { key: item.id, className: 'qa-card qa-device-preview-card' },
                h(AndroidDeviceLivePreview, {
                  serial: item.platform === 'android' ? (item.serial || null) : null,
                  online: item.platform === 'android' && item.status === 'online' && Boolean(item.serial),
                  compact: true,
                  placeholderText: item.platform === 'ios' ? 'iOS 暂不支持' : item.status !== 'online' ? '设备离线' : '无序列号',
                }),
                h('div', { className: 'qa-device-preview-info' },
                  h('div', { className: 'qa-row', style: { justifyContent: 'space-between' } },
                    h('strong', null, item.name),
                    h('span', { className: 'qa-badge ' + (DEVICE_STATE_CLASS[item.status] ?? 'qa-badge-draft') }, DEVICE_STATUS_LABEL[item.status] ?? item.status),
                  ),
                  h('div', { className: 'qa-kv' }, h('span', null, '编号'), h('span', { className: 'qa-mono' }, item.id)),
                  h('div', { className: 'qa-kv' }, h('span', null, '平台'), h('span', null, item.platform === 'ios' ? 'iOS' : 'Android')),
                  h('div', { className: 'qa-kv' }, h('span', null, '序列号'), h('code', { className: 'qa-mono' }, item.serial || '—')),
                  h('div', { className: 'qa-kv' }, h('span', null, '来源'), h('span', null, item.source === 'adb' ? 'adb 探测' : '手动登记')),
                  item.note ? h('div', { className: 'qa-hint' }, item.note) : null,
                  h('div', { className: 'qa-row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 } },
                    h(QaSelect, { className: 'qa-select', value: item.status, 'aria-label': '设置 ' + item.id + ' 状态', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => patchStatus(item.id, event.target.value) },
                      Object.keys(DEVICE_STATUS_LABEL).map((status) => h('option', { key: status, value: status }, DEVICE_STATUS_LABEL[status])),
                    ),
                    h(QaButton, { size: 'sm', variant: 'primary', onClick: () => requestPageAction('app', 'device-workbench', 'select-device', { deviceId: item.id }) }, '在工作台使用'),
                  ),
                  h('div', { className: 'qa-row', style: { justifyContent: 'space-between' } },
                    h('span', { className: 'qa-hint' }, '更新 ' + nowText(item.meta.updatedAt)),
                    h(QaButton, { size: 'sm', variant: 'danger', disabled: busy, onClick: () => { void remove(item) } }, '删除'),
                  ),
                ),
              ))),
      ),
      sessionItems.length === 0
        ? null
        : h(
            'div',
            { className: 'qa-panel' },
            h('div', { className: 'qa-panel-head' }, h('h3', null, '运行中的模拟器'), h('span', { className: 'qa-hint' }, sessionItems.length + ' 台（平台内嵌显示）')),
            h('div', { className: 'qa-grid', style: { padding: '12px 16px' } }, sessionItems.map((session) => h('div', { key: 'session:' + session.name, className: 'qa-card qa-device-preview-card' },
              h(AndroidDeviceLivePreview, {
                serial: session.serial,
                online: session.state === 'online' && Boolean(session.serial),
                compact: true,
                placeholderText: session.state === 'booting' ? '正在开机…' : '等待画面',
              }),
              h('div', { className: 'qa-device-preview-info' },
                h('div', { className: 'qa-row', style: { justifyContent: 'space-between', gap: 6 } },
                  h('strong', null, session.name),
                  h('span', { className: 'qa-badge ' + (session.state === 'online' ? 'qa-badge-running' : 'qa-badge-draft') }, session.state === 'online' ? '在线' : session.state === 'booting' ? '启动中' : session.state),
                ),
                h('div', { className: 'qa-kv' }, h('span', null, '类型'), h('span', null, 'Android 模拟器（无窗口）')),
                h('div', { className: 'qa-kv' }, h('span', null, '序列号'), h('code', { className: 'qa-mono' }, session.serial ?? '—')),
                h('div', { className: 'qa-row', style: { gap: 8, marginTop: 4 } },
                  h(QaButton, { size: 'sm', variant: 'primary', disabled: !session.serial, onClick: () => requestPageAction('app', 'device-workbench', 'select-device', { emulatorSerial: session.serial ?? '' }) }, '在工作台使用'),
                ),
              ),
            ))),
          ),
      showForm
        ? h(QaModal, {
            title: '登记设备',
            description: '登记设备后可统一管理状态；真机投屏与自动执行目前处于实验阶段。',
            onClose: () => { setNameError(''); setShowForm(false) },
            footer: h('div', { className: 'qa-row', style: { justifyContent: 'flex-end' } },
              h(QaButton, { onClick: () => setShowForm(false) }, '取消'),
              h(QaButton, { variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('qa-device-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : '登记设备'),
            ),
          },
          h('form', { id: 'qa-device-form', className: 'qa-form', noValidate: true, onSubmit: submit },
            h('label', null, '设备名称',
              h('input', {
                id: 'qa-device-name',
                className: nameError ? 'qa-input-err' : undefined,
                value: name,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); if (nameError) setNameError('') },
                placeholder: '例如：Pixel 7 模拟器',
              }),
              nameError ? h('div', { className: 'qa-field-err' }, nameError) : null,
            ),
            h('label', null, '平台', h(QaSelect, { value: platform, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setPlatform(event.target.value) }, h('option', { value: 'android' }, 'Android'), h('option', { value: 'ios' }, 'iOS'))),
            h('label', null, '序列号/地址', h('input', { value: serial, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSerial(event.target.value), placeholder: '可选，例如 emulator-5554' })),
            h('label', null, '备注', h('input', { value: note, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setNote(event.target.value), placeholder: '可选' })),
          ),
        )
        : null,
    )
  }
  function AppScriptsPage(): JSX.Element {
    const list = useLoad<{ items: AppScriptItem[] }>(() => call('/qa/api/appscripts'), [])
    const devices = useLoad<{ items: DeviceItem[] }>(() => call('/qa/api/devices'), [])
    const [formOpen, setFormOpen] = useState(false)
    const [editing, setEditing] = useState<string | null>(null)
    const [viewing, setViewing] = useState<AppScriptItem | null>(null)
    const [runningTarget, setRunningTarget] = useState<AppScriptItem | null>(null)
    const [runDeviceId, setRunDeviceId] = useState('')
    const [runAppiumUrl, setRunAppiumUrl] = useState('http://127.0.0.1:4723')
    const [runBusy, setRunBusy] = useState(false)
    const [runResult, setRunResult] = useState<{
      id: string
      status: string
      error: string | null
      artifacts: string[]
      steps: Array<{ name: string; status: string; ms: number; error: string | null }>
    } | null>(null)
    const [name, setName] = useState('')
    const [platform, setPlatform] = useState('android')
    const [description, setDescription] = useState('')
    const [source, setSource] = useState('')
    const [sourceCaseId, setSourceCaseId] = useState('')
    const cases = useLoad<{ items: Array<{ id: string; title: string; appScriptId?: string | null }> }>(() => call('/qa/api/cases'), [])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const items = list.data?.items ?? []

    const reset = (): void => {
      setEditing(null)
      setName('')
      setPlatform('android')
      setDescription('')
      setSource('')
      setSourceCaseId('')
      setNameError('')
    }

    const openCreate = (): void => {
      reset()
      setError(null)
      setFormOpen(true)
    }

    const openRunModal = (item: AppScriptItem): void => {
      const online = (devices.data?.items ?? []).find((d) => d.status === 'online' && d.serial)
      setRunDeviceId(online?.serial ?? '')
      setError(null)
      setRunningTarget(item)
    }

    const executeScript = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!runningTarget) return
      setRunBusy(true)
      setError(null)
      try {
        const res = (await call(`/qa/api/appscripts/${runningTarget.id}/run`, {
          method: 'POST',
          body: JSON.stringify({
            deviceId: runDeviceId.trim() || undefined,
            appiumUrl: runAppiumUrl.trim() || 'http://127.0.0.1:4723',
          }),
        })) as { run: NonNullable<typeof runResult> }
        setRunningTarget(null)
        setRunResult(res.run)
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setRunBusy(false)
      }
    }

    const startEdit = (item: AppScriptItem): void => {
      setEditing(item.id)
      setName(item.name)
      setPlatform(item.platform)
      setDescription(item.description)
      setSource(item.source)
      setSourceCaseId(item.sourceCaseId ?? '')
      setError(null)
      setNameError('')
      setFormOpen(true)
    }

    const save = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setError(null)
      if (!name.trim()) {
        setNameError('请填写用例名称')
        focusField('qa-appscript-name')
        return
      }
      setBusy(true)
      try {
        if (editing) {
          await call(`/qa/api/appscripts/${editing}`, { method: 'PATCH', body: JSON.stringify({ name, platform, description, source, sourceCaseId: sourceCaseId || null }) })
        } else {
          await call('/qa/api/appscripts', { method: 'POST', body: JSON.stringify({ name, platform, description, source, sourceCaseId: sourceCaseId || null }) })
        }
        reset()
        setFormOpen(false)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: AppScriptItem): Promise<void> => {
      if (!(await qaConfirm(`删除 APP 脚本「${item.name}」？`, { title: '删除 APP 脚本' }))) return
      try {
        await call(`/qa/api/appscripts/${item.id}`, { method: 'DELETE' })
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    }

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'qa-row', style: { justifyContent: 'space-between' } },
        h('p', { className: 'qa-hint' }, '支持登记与编辑移动端脚本资产；真机自动执行目前处于实验阶段。'),
        h(
          'div',
          { className: 'qa-table-actions' },
          h(QaButton, { onClick: () => list.reload() }, '刷新'),
          h(QaButton, { variant: 'primary', onClick: openCreate }, '新建脚本'),
        ),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '自动化用例'), h('span', { className: 'qa-hint' }, `${items.length} 个脚本`)),
        items.length === 0
          ? h(Empty, {
              text: '还没有 APP 自动化用例',
              hint: '把 Appium / WebdriverIO 脚本登记为资产，后续真机执行接入后可直接复用。',
              action: h(QaButton, { onClick: openCreate }, '新建脚本'),
            })
          : h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '名称'), h('th', null, '平台'), h('th', null, '来源用例'), h('th', null, '说明'), h('th', null, '字符数'), h('th', null, '更新时间'), h('th', null, '操作'))),
              h(
                'tbody',
                null,
                items.map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', { className: 'qa-mono' }, item.id),
                    h('td', { className: 'qa-ellipsis', title: item.name }, item.name),
                    h('td', null, h('span', { className: 'qa-badge qa-badge-draft' }, item.platform === 'ios' ? 'iOS' : 'Android')),
                    h(
                      'td',
                      { className: 'qa-mono' },
                      item.sourceCaseId
                        ? h(QaButton, { size: 'sm', onClick: () => navigateWorkbench('testsuite', 'cases') }, item.sourceCaseId)
                        : h('span', { className: 'qa-hint' }, '—'),
                    ),
                    h('td', { className: 'qa-hint' }, item.description || '—'),
                    h('td', { className: 'qa-mono' }, String(item.source.length)),
                    h('td', { className: 'qa-hint' }, nowText(item.meta.updatedAt)),
                    h(
                      'td',
                      null,
                      h(
                        'div',
                        { className: 'qa-table-actions' },
                        h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => setViewing(item) }, '查看脚本'),
                        h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => startEdit(item) }, '编辑'),
                        h('button', { type: 'button', className: 'qa-btn qa-btn-sm qa-btn-primary', disabled: !item.source.trim(), title: item.source.trim() ? '通过 Appium 执行该 APP 脚本' : '脚本内容为空，请先编辑', onClick: () => openRunModal(item) }, '执行（实验性）'),
                        h('button', { type: 'button', className: 'qa-btn qa-btn-sm qa-btn-danger', onClick: () => { void remove(item) } }, '删除'),
                      ),
                    ),
                  ),
                ),
              ),
            ),
      ),
      formOpen
        ? h(
            QaModal,
            {
              title: editing ? `编辑 ${editing}` : '新建 APP 自动化用例',
              description: '用于沉淀和管理移动端脚本资产；真机自动执行处于实验阶段。',
              wide: true,
              onClose: () => setFormOpen(false),
              footer: h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'flex-end', width: '100%', gap: 8 } },
                h('button', { type: 'button', className: 'qa-btn', onClick: () => setFormOpen(false) }, '取消'),
                h('button', { type: 'button', className: 'qa-btn qa-btn-primary', disabled: busy, onClick: () => { const form = document.getElementById('qa-appscript-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : editing ? '保存修改' : '创建脚本'),
              ),
            },
            h(
              'form',
              { id: 'qa-appscript-form', className: 'qa-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void save(event) } },
              h('label', null, '名称',
                h('input', {
                  id: 'qa-appscript-name',
                  className: nameError ? 'qa-input-err' : undefined,
                  value: name,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); if (nameError) setNameError('') },
                  placeholder: '例如 登录流程冒烟',
                }),
                nameError ? h('div', { className: 'qa-field-err' }, nameError) : null,
              ),
              h('label', null, '平台', h(QaSelect, { value: platform, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setPlatform(event.target.value) }, h('option', { value: 'android' }, 'Android'), h('option', { value: 'ios' }, 'iOS'))),
              h('label', null, '关联来源功能用例（可选）',
                h(QaSelect, { value: sourceCaseId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSourceCaseId(event.target.value) },
                  h('option', { value: '' }, '不关联'),
                  (cases.data?.items ?? []).filter((item) => !item.appScriptId || item.id === sourceCaseId).map((item) => h('option', { key: item.id, value: item.id }, `${item.id} · ${item.title}`)),
                ),
              ),
              h('label', null, '说明（可选）', h('input', { value: description, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value), placeholder: '这个脚本覆盖什么场景' })),
              h('label', null, '脚本内容（TypeScript，需导出默认执行函数）',
                h('textarea', {
                  value: source,
                  rows: 12,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setSource(event.target.value),
                  placeholder: '// 沙箱提供 driver/deviceId/variables/step/assert/log，不支持顶层 await\n// 可用：driver.$("~login").click()、setValue()、getText()、isDisplayed()、waitForDisplayed()、back()、activateApp(appId)、terminateApp(appId)、takeScreenshot()\nexport default async function ({ driver, step, assert }) {\n  await step("打开登录页", () => driver.activateApp("com.example.app"))\n  await step("输入账号", () => driver.$("~username").setValue("demo"))\n  await step("点击登录", () => driver.$("~login").click())\n  assert.ok(await driver.$("~home").isDisplayed(), "登录后应进入首页")\n}',
                }),
                h('span', { className: 'qa-hint' }, '函数必须通过 export default 导出；不支持 require 与顶层 await；Appium 所需 driver 方法由沙箱注入。'),
              ),
            ),
          )
        : null,
      viewing
        ? h(
            Drawer,
            { title: `${viewing.id} · ${viewing.name}`, subtitle: `${viewing.platform === 'ios' ? 'iOS' : 'Android'} · ${viewing.source.length} 字符${viewing.sourceCaseId ? ` · 来源用例 ${viewing.sourceCaseId}` : ''}`, wide: true, onClose: () => setViewing(null) },
            h(DrawerSection, { title: '脚本内容' }, h('pre', { className: 'qa-mono', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: 'var(--dsw-alias-bg-layer-1,#fafafa)', border: '0.5px solid var(--dsw-alias-border-l2,#dedede)', borderRadius: 12, padding: 12, maxHeight: 520, overflow: 'auto', margin: 0 } }, viewing.source || '（空脚本）')),
            h('div', { className: 'qa-row' }, h(QaButton, { onClick: () => { void navigator.clipboard?.writeText(viewing.source) } }, '复制脚本'), h(QaButton, { variant: 'primary', onClick: () => { startEdit(viewing); setViewing(null) } }, '编辑')),
          )
        : null,
      runningTarget
        ? h(
            QaModal,
            {
              title: `执行 ${runningTarget.id} · ${runningTarget.name}`,
              description: '通过本机或远程 Appium 服务连接设备执行脚本（需先在「环境与模拟」启动 Appium）。',
              onClose: () => { if (!runBusy) setRunningTarget(null) },
            },
            h(
              'form',
              { className: 'qa-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void executeScript(event) } },
              error ? h(ErrorBanner, { error }) : null,
              h(
                'label',
                null,
                '目标设备序列号（可选，留空自动选用在线设备）',
                h('input', {
                  value: runDeviceId,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setRunDeviceId(event.target.value),
                  placeholder: '例如 emulator-5554',
                }),
              ),
              h(
                'label',
                null,
                'Appium 服务地址',
                h('input', {
                  value: runAppiumUrl,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setRunAppiumUrl(event.target.value),
                  placeholder: 'http://127.0.0.1:4723',
                }),
              ),
              h(
                'div',
                { className: 'qa-form-actions' },
                h(QaButton, { disabled: runBusy, onClick: () => setRunningTarget(null) }, '取消'),
                h('button', { type: 'submit', className: 'qa-btn qa-btn-primary', disabled: runBusy }, runBusy ? '执行中…' : '开始执行'),
              ),
            ),
          )
        : null,
      runResult
        ? h(
            Drawer,
            { title: `执行结果 · ${runResult.id}`, subtitle: `状态：${runResult.status}`, wide: true, onClose: () => setRunResult(null) },
            runResult.error ? h(ErrorBanner, { error: runResult.error }) : null,
            h(
              DrawerSection,
              { title: `步骤明细（${runResult.steps.length}）` },
              runResult.steps.length === 0
                ? h('p', { className: 'qa-hint' }, '无步骤记录。')
                : h(
                    'div',
                    { className: 'qa-stack' },
                    runResult.steps.map((s, idx) =>
                      h('div', { key: idx, className: 'qa-kv' }, h('span', null, `${idx + 1}. ${s.name}`), h('span', { className: 'qa-hint' }, `${s.status} · ${formatMs(s.ms)}${s.error ? ` · ${s.error}` : ''}`)),
                    ),
                  ),
            ),
            runResult.artifacts.length > 0
              ? h(
                  DrawerSection,
                  { title: '截图证据' },
                  h(
                    'div',
                    { className: 'qa-stack' },
                    runResult.artifacts.map((file) =>
                      h('img', { key: file, src: `/qa/api/artifacts/${encodeURIComponent(runResult.id)}/${encodeURIComponent(file)}?token=${encodeURIComponent(getCachedToken() ?? '')}&workspaceId=${encodeURIComponent(activeWorkspaceId())}`, alt: file, style: { maxWidth: '100%', borderRadius: 8, border: '0.5px solid var(--dsw-alias-border-l2,#dedede)' } }),
                    ),
                  ),
                )
              : null,
          )
        : null,
    )
  }

  function AppFlowsPage(): JSX.Element {
    const list = useLoad<{ items: AppFlowItem[] }>(() => call('/qa/api/appflows'), [])
    const [formOpen, setFormOpen] = useState(false)
    const [editing, setEditing] = useState<string | null>(null)
    const [viewing, setViewing] = useState<AppFlowItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [content, setContent] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const items = list.data?.items ?? []
    const totalChars = items.reduce((sum, item) => sum + item.content.length, 0)

    const reset = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setContent('')
      setNameError('')
    }

    const openCreate = (): void => {
      reset()
      setError(null)
      setFormOpen(true)
    }

    const startEdit = (item: AppFlowItem): void => {
      setEditing(item.id)
      setName(item.name)
      setDescription(item.description)
      setContent(item.content)
      setError(null)
      setNameError('')
      setFormOpen(true)
    }

    const save = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setError(null)
      if (!name.trim()) {
        setNameError('请填写流程名称')
        focusField('qa-appflow-name')
        return
      }
      setBusy(true)
      try {
        const body = JSON.stringify({ name, description, content })
        if (editing) await call('/qa/api/appflows/' + editing, { method: 'PATCH', body })
        else await call('/qa/api/appflows', { method: 'POST', body })
        reset()
        setFormOpen(false)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: AppFlowItem): Promise<void> => {
      if (!(await qaConfirm(`删除 APP 公共流程「${item.name}」？`, { title: '删除公共流程' }))) return
      try {
        await call('/qa/api/appflows/' + item.id, { method: 'DELETE' })
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    }

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(PageHead, {
        title: '公共流程',
        subtitle: '统一沉淀可复用的 APP 步骤片段；用例与套件引用、真机执行待 Appium 接入后开放。',
        actions: h(
          'div',
          { className: 'qa-table-actions' },
          h(QaButton, { onClick: () => list.reload() }, '刷新'),
          h(QaButton, { variant: 'primary', onClick: openCreate }, '新建公共流程'),
        ),
      }),
      h(
        'div',
        { className: 'qa-kpis' },
        h(StatCard, { label: '公共流程', value: String(items.length), hint: '可复用的步骤片段' }),
        h(StatCard, { label: '内容字符', value: String(totalChars), hint: '全部流程的步骤说明字符数' }),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '公共流程'), h('span', { className: 'qa-hint' }, `${items.length} 个流程`)),
        list.loading
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, {
                text: '还没有 APP 公共流程',
                hint: '把登录、加购、下单等可复用的步骤片段登记为公共流程。',
                action: h(QaButton, { variant: 'primary', onClick: openCreate }, '新建公共流程'),
              })
            : h(
                'table',
                { className: 'qa-table' },
                h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '名称'), h('th', null, '说明'), h('th', null, '字符数'), h('th', null, '更新时间'), h('th', null, '操作'))),
                h(
                  'tbody',
                  null,
                  items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', { className: 'qa-mono' }, item.id),
                      h('td', { className: 'qa-ellipsis', title: item.name }, item.name),
                      h('td', { className: 'qa-hint' }, item.description || '—'),
                      h('td', { className: 'qa-mono' }, String(item.content.length)),
                      h('td', { className: 'qa-hint' }, nowText(item.meta.updatedAt)),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'qa-table-actions' },
                          h(QaButton, { size: 'sm', onClick: () => setViewing(item) }, '查看'),
                          h(QaButton, { size: 'sm', onClick: () => startEdit(item) }, '编辑'),
                          h(QaButton, { size: 'sm', variant: 'danger', onClick: () => { void remove(item) } }, '删除'),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
      ),
      formOpen
        ? h(
            QaModal,
            {
              title: editing ? `编辑 ${editing}` : '新建 APP 公共流程',
              description: '用于沉淀可复用的移动端步骤片段；真机执行目前处于实验阶段。',
              onClose: () => setFormOpen(false),
            },
            h(
              'form',
              { id: 'qa-appflow-form', className: 'qa-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void save(event) } },
              h('label', null, '名称',
                h('input', {
                  id: 'qa-appflow-name',
                  className: nameError ? 'qa-input-err' : undefined,
                  value: name,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); if (nameError) setNameError('') },
                  placeholder: '例如：登录并进入首页',
                }),
                nameError ? h('div', { className: 'qa-field-err' }, nameError) : null,
              ),
              h('label', null, '说明（可选）', h('input', { value: description, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value), placeholder: '这个流程覆盖什么操作' })),
              h('label', null, '步骤内容', h('textarea', { value: content, rows: 10, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value), placeholder: '1. 打开 App\n2. 输入账号密码\n3. 点击登录\n4. 断言进入首页' })),
              h(
                'div',
                { className: 'qa-form-actions' },
                h(QaButton, { onClick: () => setFormOpen(false) }, '取消'),
                h(QaButton, { variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('qa-appflow-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : editing ? '保存修改' : '创建流程'),
              ),
            ),
          )
        : null,
      viewing
        ? h(
            Drawer,
            { title: `${viewing.id} · ${viewing.name}`, subtitle: viewing.description || '公共流程步骤片段', wide: true, onClose: () => setViewing(null) },
            h(DrawerSection, { title: '步骤内容' }, h('pre', { className: 'qa-mono', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: 'var(--dsw-alias-bg-layer-1,#fafafa)', border: '0.5px solid var(--dsw-alias-border-l2,#dedede)', borderRadius: 12, padding: 12, maxHeight: 520, overflow: 'auto', margin: 0 } }, viewing.content || '（空流程）')),
            h('div', { className: 'qa-row' }, h(QaButton, { onClick: () => { void navigator.clipboard?.writeText(viewing.content) } }, '复制内容'), h(QaButton, { variant: 'primary', onClick: () => { startEdit(viewing); setViewing(null) } }, '编辑')),
          )
        : null,
    )
  }

  /** APP 串行套件（v1.14）：编排多个 APP 脚本资产；执行依赖 Appium（v2 禁用并说明）。 */
  function AppSuitesPage(): JSX.Element {
    const suites = useLoad<{ items: SuiteItem[] }>(() => call('/qa/api/suites?kind=app'), [])
    const scripts = useLoad<{ items: AppScriptItem[] }>(() => call('/qa/api/appscripts'), [])
    const devices = useLoad<{ items: DeviceItem[] }>(() => call('/qa/api/devices'), [])
    const [formOpen, setFormOpen] = useState(false)
    const [editing, setEditing] = useState<string | null>(null)
    const [viewing, setViewing] = useState<SuiteItem | null>(null)
    const [runningSuite, setRunningSuite] = useState<SuiteItem | null>(null)
    const [suiteDeviceId, setSuiteDeviceId] = useState('')
    const [suiteAppiumUrl, setSuiteAppiumUrl] = useState('http://127.0.0.1:4723')
    const [suiteRunBusy, setSuiteRunBusy] = useState(false)
    const [suiteResults, setSuiteResults] = useState<{ suite: SuiteItem; results: Array<{ scriptId: string; runId: string; status: string; error: string | null }> } | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [selected, setSelected] = useState<string[]>([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const items = suites.data?.items ?? []
    const scriptItems = scripts.data?.items ?? []
    const referenced = new Set<string>()
    for (const suite of items) for (const scriptId of suite.appScriptIds) referenced.add(scriptId)

    const reset = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setSelected([])
      setNameError('')
    }

    const openCreate = (): void => {
      reset()
      setError(null)
      setFormOpen(true)
    }

    const openRunSuite = (item: SuiteItem): void => {
      const online = (devices.data?.items ?? []).find((d) => d.status === 'online' && d.serial)
      setSuiteDeviceId(online?.serial ?? '')
      setError(null)
      setRunningSuite(item)
    }

    const executeSuite = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!runningSuite) return
      setSuiteRunBusy(true)
      setError(null)
      try {
        const res = (await call(`/qa/api/suites/${runningSuite.id}/run`, {
          method: 'POST',
          body: JSON.stringify({
            deviceId: suiteDeviceId.trim() || undefined,
            appiumUrl: suiteAppiumUrl.trim() || 'http://127.0.0.1:4723',
          }),
        })) as NonNullable<typeof suiteResults>
        setRunningSuite(null)
        setSuiteResults(res)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setSuiteRunBusy(false)
      }
    }

    const retryFailedScript = async (scriptId: string): Promise<void> => {
      if (!suiteResults) return
      setSuiteRunBusy(true)
      try {
        const res = (await call(`/qa/api/appscripts/${scriptId}/run`, {
          method: 'POST',
          body: JSON.stringify({
            deviceId: suiteDeviceId.trim() || undefined,
            appiumUrl: suiteAppiumUrl.trim() || 'http://127.0.0.1:4723',
          }),
        })) as { run: { id: string; status: string; error: string | null } }
        setSuiteResults({
          ...suiteResults,
          results: suiteResults.results.map((r) => (r.scriptId === scriptId ? { scriptId, runId: res.run.id, status: res.run.status, error: res.run.error } : r)),
        })
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setSuiteRunBusy(false)
      }
    }

    const startEdit = (item: SuiteItem): void => {
      setEditing(item.id)
      setName(item.name)
      setDescription(item.description)
      setSelected([...item.appScriptIds])
      setError(null)
      setNameError('')
      setFormOpen(true)
    }

    const toggle = (scriptId: string): void => {
      setSelected((current) => (current.includes(scriptId) ? current.filter((id) => id !== scriptId) : [...current, scriptId]))
    }

    const save = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setError(null)
      if (!name.trim()) {
        setNameError('请填写套件名称')
        focusField('qa-appsuite-name')
        return
      }
      setBusy(true)
      try {
        const body = JSON.stringify({ name, description, kind: 'app', appScriptIds: selected })
        if (editing) await call('/qa/api/suites/' + editing, { method: 'PATCH', body })
        else await call('/qa/api/suites', { method: 'POST', body })
        reset()
        setFormOpen(false)
        suites.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: SuiteItem): Promise<void> => {
      if (!(await qaConfirm(`删除串行套件「${item.name}」？`, { title: '删除 APP 串行套件' }))) return
      setBusy(true)
      setError(null)
      try {
        await call(`/qa/api/suites/${item.id}`, { method: 'DELETE' })
        suites.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: suites.error ?? error }),
      h(PageHead, {
        title: '串行套件',
        subtitle: '按顺序编排 APP 脚本资产；真机执行依赖 Appium 与设备，当前只做资产编排。',
        actions: h(
          'div',
          { className: 'qa-table-actions' },
          h(QaButton, { onClick: () => suites.reload() }, '刷新'),
          h(QaButton, { variant: 'primary', onClick: openCreate }, '新建套件'),
        ),
      }),
      h(
        'div',
        { className: 'qa-kpis' },
        h(StatCard, { label: '串行套件', value: String(items.length), hint: 'APP 脚本编排批次' }),
        h(StatCard, { label: '脚本引用', value: String(items.reduce((sum, item) => sum + item.appScriptIds.length, 0)), hint: '套件内脚本引用总数' }),
        h(StatCard, { label: '已纳入脚本', value: String(referenced.size), hint: '至少被一个套件引用的脚本数' }),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '套件'), h('span', { className: 'qa-hint' }, `${items.length} 个套件 · 自动执行需接入 Appium`)),
        suites.loading
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, {
                text: '还没有 APP 串行套件',
                hint: '把多个 APP 自动化用例编排成一个串行批次。',
                action: h(QaButton, { variant: 'primary', onClick: openCreate }, '新建套件'),
              })
            : h(
                'table',
                { className: 'qa-table' },
                h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '名称'), h('th', null, '脚本数'), h('th', null, '脚本'), h('th', null, '更新时间'), h('th', null, '操作'))),
                h(
                  'tbody',
                  null,
                  items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', { className: 'qa-mono' }, item.id),
                      h('td', { className: 'qa-ellipsis', title: item.name }, item.name),
                      h('td', { className: 'qa-mono' }, String(item.appScriptIds.length)),
                      h('td', { className: 'qa-hint qa-ellipsis' }, item.appScriptIds.join('、') || '—'),
                      h('td', { className: 'qa-hint' }, nowText(item.updatedAt)),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'qa-table-actions' },
                          h(QaButton, { size: 'sm', onClick: () => setViewing(item) }, '查看'),
                          h(QaButton, { size: 'sm', onClick: () => startEdit(item) }, '编辑'),
                          h(QaButton, { size: 'sm', variant: 'danger', disabled: busy, onClick: () => { void remove(item) } }, '删除'),
                          h(QaButton, {
                            size: 'sm',
                            variant: 'primary',
                            disabled: item.appScriptIds.length === 0,
                            title: item.appScriptIds.length === 0 ? '该套件还没有 APP 脚本' : '串行执行套件中的 APP 脚本',
                            onClick: () => openRunSuite(item),
                          }, '执行（实验性）'),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
      ),
      formOpen
        ? h(
            QaModal,
            {
              title: editing ? `编辑 ${editing}` : '新建 APP 串行套件',
              description: '选择要串行执行的脚本，当前用于编排与管理套件；自动执行将在接入 Appium 后开放。',
              onClose: () => setFormOpen(false),
            },
            h(
              'form',
              { id: 'qa-appsuite-form', className: 'qa-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void save(event) } },
              h('label', null, '名称',
                h('input', {
                  id: 'qa-appsuite-name',
                  className: nameError ? 'qa-input-err' : undefined,
                  value: name,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); if (nameError) setNameError('') },
                  placeholder: '例如：登录到下单单据回归',
                }),
                nameError ? h('div', { className: 'qa-field-err' }, nameError) : null,
              ),
              h('label', null, '说明（可选）', h('input', { value: description, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value), placeholder: '这个套件覆盖什么回归场景' })),
              h(
                'div',
                { className: 'qa-stack' },
                h('span', { className: 'qa-hint' }, `选择脚本（已选 ${selected.length} 个）`),
                scriptItems.length === 0
                  ? h('p', { className: 'qa-hint' }, '还没有 APP 脚本，先到「自动化用例」登记。')
                  : scriptItems.map((script) =>
                      h(
                        'label',
                        { key: script.id, className: 'qa-row', style: { gap: 8 } },
                        h('input', { type: 'checkbox', checked: selected.includes(script.id), onChange: () => toggle(script.id) }),
                        h('span', null, `${script.id} · ${script.name}`),
                      ),
                    ),
              ),
              h(
                'div',
                { className: 'qa-form-actions' },
                h(QaButton, { onClick: () => setFormOpen(false) }, '取消'),
                h(QaButton, { variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('qa-appsuite-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : editing ? '保存修改' : '创建套件'),
              ),
            ),
          )
        : null,
      viewing
        ? h(
            Drawer,
            { title: `${viewing.id} · ${viewing.name}`, subtitle: `${viewing.appScriptIds.length} 个脚本 · 自动执行需接入 Appium`, onClose: () => setViewing(null) },
            h(DrawerSection, { title: '脚本顺序' },
              viewing.appScriptIds.length === 0
                ? h('p', { className: 'qa-hint' }, '这个套件还没有脚本。')
                : h('div', { className: 'qa-stack' }, viewing.appScriptIds.map((scriptId, index) => {
                    const script = scriptItems.find((item) => item.id === scriptId)
                    return h('div', { key: scriptId, className: 'qa-kv' }, h('span', null, `${index + 1}. ${scriptId}`), h('span', { className: 'qa-hint' }, script ? script.name : '脚本已删除'))
                  })),
            ),
            h('p', { className: 'qa-hint' }, '真机串行执行需要 Appium 与在线设备，当前版本只保存编排；执行入口在执行能力接入后开放。'),
            h('div', { className: 'qa-row' }, h(QaNavButton, { moduleId: 'app', pageId: 'regressions' }, '查看回归批次'), h(QaButton, { variant: 'primary', onClick: () => { startEdit(viewing); setViewing(null) } }, '编辑')),
          )
        : null,
      runningSuite
        ? h(
            QaModal,
            {
              title: `串行执行 ${runningSuite.id} · ${runningSuite.name}`,
              description: `将按顺序执行 ${runningSuite.appScriptIds.length} 个 APP 脚本（需先启动 Appium 与在线设备）。`,
              onClose: () => { if (!suiteRunBusy) setRunningSuite(null) },
            },
            h(
              'form',
              { className: 'qa-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void executeSuite(event) } },
              error ? h(ErrorBanner, { error }) : null,
              h('label', null, '目标设备序列号（可选）', h('input', { value: suiteDeviceId, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSuiteDeviceId(e.target.value), placeholder: '例如 emulator-5554' })),
              h('label', null, 'Appium 服务地址', h('input', { value: suiteAppiumUrl, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSuiteAppiumUrl(e.target.value), placeholder: 'http://127.0.0.1:4723' })),
              h('div', { className: 'qa-form-actions' }, h(QaButton, { disabled: suiteRunBusy, onClick: () => setRunningSuite(null) }, '取消'), h('button', { type: 'submit', className: 'qa-btn qa-btn-primary', disabled: suiteRunBusy }, suiteRunBusy ? '串行执行中…' : '开始执行')),
            ),
          )
        : null,
      suiteResults
        ? h(
            Drawer,
            { title: `套件执行结果 · ${suiteResults.suite.id}`, subtitle: `共 ${suiteResults.results.length} 个脚本`, wide: true, onClose: () => setSuiteResults(null) },
            h(
              DrawerSection,
              { title: '逐脚本结果' },
              h(
                'div',
                { className: 'qa-stack' },
                suiteResults.results.map((r, idx) =>
                  h(
                    'div',
                    { key: r.scriptId, className: 'qa-kv' },
                    h('span', null, `${idx + 1}. ${r.scriptId} · ${r.runId}`),
                    h(
                      'div',
                      { className: 'qa-row', style: { gap: 8, alignItems: 'center' } },
                      h('span', { className: 'qa-badge ' + (r.status === 'passed' ? 'qa-badge-confirmed' : 'qa-badge-draft') }, r.status),
                      r.status !== 'passed'
                        ? h(QaButton, { size: 'sm', disabled: suiteRunBusy, onClick: () => { void retryFailedScript(r.scriptId) } }, '重试')
                        : null,
                    ),
                  ),
                ),
              ),
            ),
          )
        : null,
    )
  }

  return { DevicesPage, AppScriptsPage, AppFlowsPage, AppSuitesPage }
}
