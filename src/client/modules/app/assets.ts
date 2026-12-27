/**
 * dsh-testpilot APP 自动化资产管理（设备管理、自动化脚本、公共流程、串行套件）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { appProfileOptionLabel, type AppProfileItem } from './profiles.js'
import { copyText } from '../../ui/clipboard.js'
import { buildScriptSyncAiTask } from '../../prompts.js'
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
import { toErrorMessage } from '../../../shared/utils.js'
import { latestAppSuiteRuns, type AppSuiteBatchLike, type AppSuiteRunLike } from './suite-run-status.js'

export function createAppAssetsSection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    useAutoRefresh,
    isRunActive,
    usePageMemory,
    requestPageAction,
    navigateWorkbench,
    startTestModeAiTask,
    confirmDialog,
    nowText,
    formatMs,
    getCachedToken,
    activeWorkspaceId,
    Button,
    Badge,
    RowActions,
    TableFrame,
    Select,
    Modal,
    PageHead,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    StatCard,
    EntityRef,
    FilterBar,
    Pager,
    usePaged,
    runStatusLabel,
  } = kit

  const { AndroidDeviceLivePreview } = createAndroidPhoneComponents(kit)

  function DevicesPage(): JSX.Element {
    const list = useLoad<{ items: DeviceItem[] }>(() => call('/tp/api/devices'), [])
    const sessions = useLoad<{ sessions: AndroidSessionView[] } | null>(() => call('/tp/api/android/sessions').catch(() => null), [])
    const [name, setName] = useState('')
    const [platform, setPlatform] = useState('android')
    const [serial, setSerial] = useState('')
    const [status, setStatus] = useState('')
    const [note, setNote] = useState('')
    const [showForm, setShowForm] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [query, setQuery] = usePageMemory('app-devices:query', '')
    const [statusFilter, setStatusFilter] = usePageMemory('app-devices:status', '')
    const [detect, setDetect] = useState<DeviceDetectResult | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const items = list.data?.items ?? []
    const kw = query.trim().toLowerCase()
    const filteredItems = items.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false
      if (kw && !`${item.id} ${item.name} ${item.serial ?? ''} ${item.note ?? ''}`.toLowerCase().includes(kw)) return false
      return true
    })
    const pagedItems = usePaged(filteredItems, 12)
    const sessionItems = (sessions.data?.sessions ?? []).filter((session) => session.serial !== null && !items.some((item) => item.serial === session.serial))
    const available = items.filter((item) => item.status === 'online' && Boolean(item.serial?.trim())).length
    const missingSerialOnline = items.filter((item) => item.status === 'online' && !item.serial?.trim()).length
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
        focusField('tp-device-name')
        return
      }
      setBusy(true)
      try {
        if (editingId) {
          await call(`/tp/api/devices/${encodeURIComponent(editingId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: name.trim(), platform, serial, note, status: status || undefined }),
          })
          setNotice(`设备「${name.trim()}」已更新。`)
        } else {
          await call('/tp/api/devices', { method: 'POST', body: JSON.stringify({ name, platform, serial, note, status: status || undefined }) })
          setNotice(`设备「${name.trim()}」已登记。`)
        }
        setEditingId(null)
        setNameError('')
        setName('')
        setSerial('')
        setStatus('')
        setNote('')
        setShowForm(false)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    /** 打开登记弹窗时清空上一次的行内校验错误，避免旧提示回显。 */
    const openForm = (): void => {
      setEditingId(null)
      setNameError('')
      setShowForm(true)
    }

    const openEdit = (item: DeviceItem): void => {
      setEditingId(item.id)
      setName(item.name)
      setPlatform(item.platform)
      setSerial(item.serial ?? '')
      setStatus(item.status)
      setNote(item.note ?? '')
      setNameError('')
      setError(null)
      setShowForm(true)
    }

    const runDetect = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        setDetect((await call('/tp/api/devices/detect')) as typeof detect)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const patchStatus = async (id: string, status: string): Promise<void> => {
      setBusy(true)
      setNotice(null)
      try {
        await call('/tp/api/devices/' + id, { method: 'PATCH', body: JSON.stringify({ status }) })
        const target = items.find((item) => item.id === id)
        setNotice(`已将「${target?.name ?? id}」标记为「${DEVICE_STATUS_LABEL[status] ?? status}」。`)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    /** 删除设备：#35 走全局自定义确认弹窗，禁止浏览器原生 confirm，且只能由弹窗内按钮关闭。 */
    const remove = async (item: DeviceItem): Promise<void> => {
      const confirmed = await confirmDialog(
        `确认删除设备「${item.name}」？删除后该设备会从已登记清单移除，需要重新登记并配置；已有脚本与套件不会被删除。`,
        { title: '删除设备', confirmLabel: '删除设备', danger: true },
      )
      if (!confirmed) return
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        await call('/tp/api/devices/' + item.id, { method: 'DELETE' })
        setNotice(`设备「${item.name}」已删除，设备列表已刷新。`)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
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
      { className: 'tp-stack' },
      h(ErrorBanner, { error: error ?? list.error }),
      notice ? h('div', { className: 'tp-success' }, notice) : null,
      h(
        'div',
        { className: 'tp-row', style: { alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 } },
        h('div', { className: 'tp-hint' }, '当前支持安卓设备登记与 adb 环境探测（含本机模拟器，来源自动标注）；真机投屏与自动执行处于实验阶段。'),
        h(
          'div',
          { className: 'tp-row', style: { gap: 8 } },
          h(Button, { onClick: runDetect, disabled: busy }, busy ? '检查中…' : '检查执行环境'),
          h(Button, { onClick: () => { list.reload(); sessions.reload() } }, '刷新设备'),
          h(Button, { variant: 'primary', onClick: openForm }, '登记设备'),
        ),
      ),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, {
          label: '可用设备',
          value: available,
          hint: missingSerialOnline > 0 ? `另有 ${missingSerialOnline} 台已标在线但缺少序列号` : '按登记在线且有序列号统计，执行需 adb 实测在线',
        }),
        h(StatCard, { label: '占用中', value: occupied }),
        h(StatCard, { label: '待授权', value: pending }),
      ),
      detect
        ? h(
            'div',
            { className: 'tp-panel' },
            h('div', { className: 'tp-panel-head' },
              h('h3', null, '执行环境检查'),
              h('span', { className: 'tp-hint' }, detect.adb.available ? 'adb：' + (detect.adb.path ?? '已找到') : '未找到 adb'),
            ),
            h('p', { className: 'tp-hint', style: { padding: '0 16px' } }, detect.adb.available
              ? (detected.length === 0 ? '已找到 adb，但没有已连接且授权调试的设备。连接设备、开启 USB 调试或启动本机模拟器后可再次检查。' : '检测到 ' + detected.length + ' 台设备' + (detectedEmulatorCount > 0 ? '，其中 ' + detectedEmulatorCount + ' 台来自本机模拟器' : '') + '；点「登记为资产」可把设备写入平台。')
              : (detect.hint ?? '未检测到本机 adb，请到「环境与模拟」点「安装运行环境」完成一键安装。')),
            detect.error ? h('p', { className: 'tp-error', style: { padding: '0 16px' } }, detect.error) : null,
            detected.length === 0
              ? null
              : h('div', { className: 'tp-device-grid', style: { padding: '12px 16px' } }, detected.map((device) => h('div', { key: device.serial, className: 'tp-card tp-device-preview-card' },
                  h(AndroidDeviceLivePreview, {
                    serial: device.serial,
                    online: device.state === 'device',
                    compact: true,
                    placeholderText: device.state === 'device' ? '连接画面中…' : '设备 ' + device.state,
                  }),
                  h('div', { className: 'tp-device-preview-info' },
                    h('div', { className: 'tp-row', style: { justifyContent: 'space-between', gap: 6 } },
                      h('strong', null, device.model || device.serial),
                      h('div', { className: 'tp-row', style: { gap: 6 } },
                        h('span', { className: 'tp-badge ' + (device.source === 'emulator' ? 'tp-badge-running' : 'tp-badge-draft') }, device.source === 'emulator' ? '模拟器' : '真机'),
                        h('span', { className: 'tp-badge ' + (DEVICE_STATE_CLASS[device.state] ?? 'tp-badge-draft') }, device.state),
                      ),
                    ),
                    h('div', { className: 'tp-kv' }, h('span', null, '序列号'), h('code', { className: 'tp-mono' }, device.serial)),
                    h('div', { className: 'tp-kv' }, h('span', null, '系统'), h('span', null, device.os || '—')),
                    h('div', { className: 'tp-kv' }, h('span', null, '分辨率'), h('span', null, device.resolution || '—')),
                    h('div', { className: 'tp-kv' }, h('span', null, '前台应用'), h('span', { className: 'tp-ellipsis', title: device.activeTask }, device.activeTask || '—')),
                    device.source === 'emulator' ? h('div', { className: 'tp-hint' }, '来自本机模拟器，属临时设备；登记为资产后可长期在选择器中使用。') : null,
                    h('div', { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
                      h(Button, { size: 'sm', onClick: () => adopt(device) }, '登记为资产'),
                      device.state === 'device'
                        ? h(Button, { size: 'sm', onClick: () => requestPageAction('app', 'device-workbench', 'select-device', { emulatorSerial: device.serial }) }, '在工作台使用')
                        : null,
                    ),
                  ),
                ))),
          )
        : null,
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '已登记设备'), h('span', { className: 'tp-hint' }, `${filteredItems.length}${filteredItems.length !== items.length ? `/${items.length}` : ''} 台`)),
        h(
          FilterBar,
          { activeCount: [query, statusFilter].filter(Boolean).length, onReset: () => { setQuery(''); setStatusFilter('') } },
          h('input', {
            className: 'tp-input',
            style: { flex: '1 1 220px', maxWidth: 320 },
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索设备名称、编号、序列号或备注…',
            'aria-label': '搜索已登记设备',
          }),
          h(
            Select,
            { className: 'tp-select', value: statusFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value), 'aria-label': '按设备状态筛选' },
            h('option', { value: '' }, '全部状态'),
            Object.keys(DEVICE_STATUS_LABEL).map((s) => h('option', { key: s, value: s }, DEVICE_STATUS_LABEL[s])),
          ),
        ),
        list.loading
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, { text: '暂无已登记设备', hint: '点击「检查执行环境」自动探测 adb，或手动「登记设备」。' })
            : filteredItems.length === 0
              ? h(Empty, { text: '暂无匹配的已登记设备', hint: '请调整搜索词或平台筛选。' })
              : h('div', { className: 'tp-device-grid', style: { padding: '12px 16px' } }, pagedItems.items.map((item) => h('div', { key: item.id, className: 'tp-card tp-device-preview-card' },
                  h(AndroidDeviceLivePreview, {
                    serial: item.platform === 'android' ? (item.serial || null) : null,
                    online: item.platform === 'android' && item.status === 'online' && Boolean(item.serial),
                    compact: true,
                    placeholderText: item.platform === 'ios' ? 'iOS 暂不支持' : item.status !== 'online' ? '设备离线' : '无序列号',
                  }),
                  h('div', { className: 'tp-device-preview-info' },
                    h('div', { className: 'tp-row', style: { justifyContent: 'space-between' } },
                      h('strong', null, item.name),
                      h('span', { className: 'tp-badge ' + (DEVICE_STATE_CLASS[item.status] ?? 'tp-badge-draft') }, DEVICE_STATUS_LABEL[item.status] ?? item.status),
                    ),
                    h('div', { className: 'tp-kv' }, h('span', null, '编号'), h('span', { className: 'tp-mono' }, item.id)),
                    h('div', { className: 'tp-kv' }, h('span', null, '平台'), h('span', null, item.platform === 'ios' ? 'iOS' : 'Android')),
                    h('div', { className: 'tp-kv' }, h('span', null, '序列号'), h('code', { className: 'tp-mono' }, item.serial || '—')),
                    h('div', { className: 'tp-kv' }, h('span', null, '来源'), h('span', null, item.source === 'adb' ? 'adb 探测' : '手动登记')),
                    item.note ? h('div', { className: 'tp-hint' }, item.note) : null,
                    h('div', { className: 'tp-row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 } },
                      h(Select, { className: 'tp-select', value: item.status, 'aria-label': '设置 ' + item.id + ' 状态', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => patchStatus(item.id, event.target.value) },
                        Object.keys(DEVICE_STATUS_LABEL).map((s) => h('option', { key: s, value: s }, DEVICE_STATUS_LABEL[s])),
                      ),
                      h(Button, { size: 'sm', onClick: () => requestPageAction('app', 'device-workbench', 'select-device', { deviceId: item.id }) }, '在工作台使用'),
                    ),
                    h('div', { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                      h('span', { className: 'tp-hint' }, '更新 ' + nowText(item.meta.updatedAt)),
                      h(RowActions, {
                        direct: [{ label: '编辑', onClick: () => openEdit(item) }],
                        overflow: [{ label: '删除', danger: true, disabled: busy, onClick: () => { void remove(item) } }],
                      }),
                    ),
                  ),
                ))),
        h(Pager, { page: pagedItems.page, total: filteredItems.length, onPage: pagedItems.setPage }),
      ),
      sessionItems.length === 0
        ? null
        : h(
            'div',
            { className: 'tp-panel' },
            h('div', { className: 'tp-panel-head' }, h('h3', null, '运行中的模拟器'), h('span', { className: 'tp-hint' }, sessionItems.length + ' 台（平台内嵌显示）')),
            h('div', { className: 'tp-device-grid', style: { padding: '12px 16px' } }, sessionItems.map((session) => h('div', { key: 'session:' + session.name, className: 'tp-card tp-device-preview-card' },
              h(AndroidDeviceLivePreview, {
                serial: session.serial,
                online: session.state === 'online' && Boolean(session.serial),
                compact: true,
                placeholderText: session.state === 'booting' ? '正在开机…' : '等待画面',
              }),
              h('div', { className: 'tp-device-preview-info' },
                h('div', { className: 'tp-row', style: { justifyContent: 'space-between', gap: 6 } },
                  h('strong', null, session.name),
                  h('span', { className: 'tp-badge ' + (session.state === 'online' ? 'tp-badge-running' : 'tp-badge-draft') }, session.state === 'online' ? '在线' : session.state === 'booting' ? '启动中' : session.state),
                ),
                h('div', { className: 'tp-kv' }, h('span', null, '类型'), h('span', null, 'Android 模拟器（无窗口）')),
                h('div', { className: 'tp-kv' }, h('span', null, '序列号'), h('code', { className: 'tp-mono' }, session.serial ?? '—')),
                h('div', { className: 'tp-row', style: { gap: 8, marginTop: 4 } },
                  h(Button, { size: 'sm', disabled: !session.serial, onClick: () => requestPageAction('app', 'device-workbench', 'select-device', { emulatorSerial: session.serial ?? '' }) }, '在工作台使用'),
                ),
              ),
            ))),
          ),
      showForm
        ? h(Drawer, {
            title: editingId ? `编辑设备 ${editingId}` : '登记设备',
            subtitle: editingId ? '更新已登记设备的名称、序列号、状态或备注。' : '登记设备后可统一管理状态；真机投屏与自动执行目前处于实验阶段。',
            onClose: () => { setEditingId(null); setNameError(''); setShowForm(false) },
            footer: h(
              'div',
              { className: 'tp-drawer-foot-split' },
              h('span', { className: 'tp-hint' }, editingId ? `设备编号：${editingId}` : '手动登记为平台资产'),
              h(
                'div',
                { className: 'tp-drawer-foot-group' },
                h(Button, { onClick: () => { setEditingId(null); setShowForm(false) } }, '取消'),
                h(Button, { variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('tp-device-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : editingId ? '保存修改' : '登记设备'),
              ),
            ),
          },
          h('form', { id: 'tp-device-form', className: 'tp-form', noValidate: true, onSubmit: submit },
            h('label', null, '设备名称',
              h('input', {
                id: 'tp-device-name',
                className: nameError ? 'tp-input-err' : undefined,
                value: name,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); if (nameError) setNameError('') },
                placeholder: '例如：Pixel 7 模拟器',
              }),
              nameError ? h('div', { className: 'tp-field-err' }, nameError) : null,
            ),
            h('label', null, '平台', h(Select, { value: 'android', disabled: true }, h('option', { value: 'android' }, 'Android（当前仅支持 Android）'))),
            h('label', null, '序列号/地址', h('input', { value: serial, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSerial(event.target.value), placeholder: '可选，例如 emulator-5554' })),
            h('label', null, '备注', h('input', { value: note, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setNote(event.target.value), placeholder: '可选' })),
          ),
        )
        : null,
    )
  }
  function AppScriptsPage(): JSX.Element {
    const list = useLoad<{ items: AppScriptItem[] }>(() => call('/tp/api/appscripts'), [])
    const devices = useLoad<{ items: DeviceItem[] }>(() => call('/tp/api/devices'), [])
    const appProfiles = useLoad<{ items: AppProfileItem[] }>(() => call('/tp/api/app/profiles'), [])
    const [formOpen, setFormOpen] = useState(false)
    const [editing, setEditing] = useState<string | null>(null)
    const [viewing, setViewing] = useState<AppScriptItem | null>(null)
    const [runningTarget, setRunningTarget] = useState<AppScriptItem | null>(null)
    const [runDeviceId, setRunDeviceId] = useState('')
    const [runAppiumUrl, setRunAppiumUrl] = useState('http://127.0.0.1:4723')
    const [runAppProfileId, setRunAppProfileId] = useState('')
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
    const cases = useLoad<{ items: Array<{ id: string; title: string; appScriptId?: string | null }> }>(() => call('/tp/api/cases'), [])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const [query, setQuery] = usePageMemory('app-scripts:query', '')
    const items = list.data?.items ?? []
    const caseById = new Map((cases.data?.items ?? []).map((c) => [c.id, c.title]))
    const kw = query.trim().toLowerCase()
    const filteredItems = items.filter((item) => !kw || `${item.id} ${item.name} ${item.description ?? ''} ${item.sourceCaseId ?? ''}`.toLowerCase().includes(kw))
    const pagedItems = usePaged(filteredItems)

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
      const nonProd = (appProfiles.data?.items ?? []).filter((p) => p.envTag !== 'prod')
      setRunDeviceId(online?.serial ?? '')
      setRunAppProfileId(nonProd.length === 1 ? nonProd[0].id : '')
      setError(null)
      setRunningTarget(item)
      appProfiles.reload()
    }

    const executeScript = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!runningTarget) return
      setRunBusy(true)
      setError(null)
      try {
        let trialCred: { trialRun?: boolean; credentialId?: string } = {}
        if (runningTarget.status === 'draft') {
          const ok = await confirmDialog(
            `APP 脚本 ${runningTarget.id} 当前为草稿，试跑将签发一次性 L2 凭证（不计入覆盖率与用例聚合统计），是否继续？`,
            { title: '草稿试跑（L2 确认）', confirmLabel: '确认试跑' },
          )
          if (!ok) return
          const cred = (await call('/tp/api/credentials/issue', {
            method: 'POST',
            body: JSON.stringify({ kind: 'l2_onetime', action: 'draft_trial_run', targetId: runningTarget.id }),
          })) as { credential?: { id: string } }
          trialCred = { trialRun: true, credentialId: cred.credential?.id }
        }
        const res = (await call(`/tp/api/appscripts/${runningTarget.id}/run`, {
          method: 'POST',
          body: JSON.stringify({
            deviceId: runDeviceId.trim() || undefined,
            appiumUrl: runAppiumUrl.trim() || 'http://127.0.0.1:4723',
            ...(runAppProfileId ? { appProfileId: runAppProfileId } : {}),
            ...trialCred,
          }),
        })) as { run: NonNullable<typeof runResult> }
        setRunningTarget(null)
        setRunResult(res.run)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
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
        focusField('tp-appscript-name')
        return
      }
      setBusy(true)
      try {
        if (editing) {
          await call(`/tp/api/appscripts/${editing}`, { method: 'PATCH', body: JSON.stringify({ name, platform, description, source, sourceCaseId: sourceCaseId || null }) })
        } else {
          await call('/tp/api/appscripts', { method: 'POST', body: JSON.stringify({ name, platform, description, source, sourceCaseId: sourceCaseId || null }) })
        }
        reset()
        setFormOpen(false)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: AppScriptItem): Promise<void> => {
      if (!(await confirmDialog(`删除 APP 脚本「${item.name}」？`, { title: '删除 APP 脚本' }))) return
      try {
        await call(`/tp/api/appscripts/${item.id}`, { method: 'DELETE' })
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      }
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'tp-row', style: { justifyContent: 'space-between' } },
        h(
          'div',
          { className: 'tp-table-actions' },
          h(Button, { onClick: () => list.reload() }, '刷新'),
          h(Button, { variant: 'primary', onClick: openCreate }, '新建脚本'),
        ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '自动化用例'), h('span', { className: 'tp-hint' }, `${filteredItems.length}${filteredItems.length !== items.length ? `/${items.length}` : ''} 个脚本`)),
        h(
          FilterBar,
          { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
          h('input', {
            className: 'tp-input',
            style: { flex: '1 1 220px', maxWidth: 320 },
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索脚本编号、名称、说明或来源用例…',
            'aria-label': '搜索 APP 脚本',
          }),
        ),
        items.length === 0
          ? h(Empty, {
              text: '暂无 APP 自动化用例',
              hint: '将 Appium / WebdriverIO 脚本登记为资产，接入真机或模拟器后即可直接复用。',
              action: h(Button, { onClick: openCreate }, '新建脚本'),
            })
          : filteredItems.length === 0
            ? h(Empty, { text: '暂无匹配的 APP 脚本', hint: '请调整搜索词或平台筛选。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  columns: [
                    { label: '编号', width: '86px', compact: true, align: 'center' },
                    { label: '名称', narrow: 'primary' },
                    { label: '平台', width: '84px', compact: true, align: 'center' },
                    { label: '来源用例', width: '18%', optional: true },
                    { label: '说明', width: '22%', optional: true },
                    { label: '字符数', width: '72px', optional: true, compact: true, align: 'center' },
                    { label: '更新时间', width: '132px', optional: true, align: 'center' },
                    { label: '操作', width: '216px', compact: true, align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedItems.items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', { className: 'tp-mono tp-nowrap' }, item.id),
                      h('td', { className: 'tp-ellipsis', title: item.name }, item.name),
                      h('td', { className: 'tp-nowrap' },
                        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
                          h('span', { className: 'tp-badge tp-badge-draft' }, item.platform === 'ios' ? 'iOS' : 'Android'),
                          (item as AppScriptItem & { syncStatus?: string }).syncStatus &&
                          (item as AppScriptItem & { syncStatus?: string }).syncStatus !== 'synced'
                            ? h(
                                'span',
                                { className: 'tp-pill tp-pill-amber' },
                                (item as AppScriptItem & { syncStatus?: string }).syncStatus === 'pending_sync'
                                  ? '待同步'
                                  : (item as AppScriptItem & { syncStatus?: string }).syncStatus === 'upstream_deprecated'
                                    ? '上游已废弃'
                                    : '上游变更预警',
                              )
                            : null,
                        ),
                      ),
                      h(
                        'td',
                        null,
                        item.sourceCaseId
                          ? h(EntityRef, {
                              id: item.sourceCaseId,
                              name: caseById.get(item.sourceCaseId) ?? item.sourceCaseId,
                              onClick: () => navigateWorkbench('testsuite', 'cases'),
                            })
                          : h('span', { className: 'tp-hint' }, '—'),
                      ),
                      h('td', { className: 'tp-hint', title: item.description || undefined }, h('div', { className: 'tp-clamp-2' }, item.description || '—')),
                      h('td', { className: 'tp-mono tp-nowrap' }, String(item.source.length)),
                      h('td', { className: 'tp-hint tp-nowrap' }, nowText(item.meta.updatedAt)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [
                            { label: '查看脚本', onClick: () => setViewing(item) },
                            { label: '执行', disabled: !item.source.trim(), title: item.source.trim() ? '通过 Appium 执行该 APP 脚本' : '脚本内容为空，请先编辑', onClick: () => openRunModal(item) },
                          ],
                          overflow: [
                            (item as AppScriptItem & { syncStatus?: string }).syncStatus === 'pending_sync' ||
                            (item as AppScriptItem & { syncStatus?: string }).syncStatus === 'upstream_warning'
                              ? {
                                  label: 'AI 对比更新',
                                  onClick: () => {
                                    void buildScriptSyncAiTask(call, 'app', {
                                      id: item.id,
                                      name: item.name,
                                      sourceCaseId: item.sourceCaseId,
                                      syncStatus: (item as AppScriptItem & { syncStatus?: string }).syncStatus,
                                    }).then((task) => startTestModeAiTask(task))
                                  },
                                }
                              : null,
                            { label: '编辑', onClick: () => startEdit(item) },
                            { label: '删除', danger: true, onClick: () => { void remove(item) } },
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
        h(Pager, { page: pagedItems.page, total: filteredItems.length, onPage: pagedItems.setPage }),
      ),
      formOpen
        ? h(
            Modal,
            {
              title: editing ? `编辑 ${editing}` : '新建 APP 自动化用例',
              description: '用于沉淀和管理移动端脚本资产；真机自动执行处于实验阶段。',
              wide: true,
              onClose: () => setFormOpen(false),
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', width: '100%', gap: 8 } },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setFormOpen(false) }, '取消'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: busy, onClick: () => { const form = document.getElementById('tp-appscript-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : editing ? '保存修改' : '创建脚本'),
              ),
            },
            h(
              'form',
              { id: 'tp-appscript-form', className: 'tp-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void save(event) } },
              h('label', null, '名称',
                h('input', {
                  id: 'tp-appscript-name',
                  className: nameError ? 'tp-input-err' : undefined,
                  value: name,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); if (nameError) setNameError('') },
                  placeholder: '例如 登录流程冒烟',
                }),
                nameError ? h('div', { className: 'tp-field-err' }, nameError) : null,
              ),
              h('label', null, '平台', h(Select, { value: 'android', disabled: true }, h('option', { value: 'android' }, 'Android（当前仅支持 Android）'))),
              h('label', null, '关联来源功能用例（可选）',
                h(Select, { value: sourceCaseId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSourceCaseId(event.target.value) },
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
                h('span', { className: 'tp-hint' }, '函数必须通过 export default 导出；不支持 require 与顶层 await；Appium 所需 driver 方法由沙箱注入。'),
              ),
            ),
          )
        : null,
      viewing
        ? h(
            Drawer,
            {
              title: `${viewing.id} · ${viewing.name}`,
              subtitle: `${viewing.platform === 'ios' ? 'iOS' : 'Android'} · ${viewing.source.length} 字符${viewing.sourceCaseId ? ` · 来源用例 ${viewing.sourceCaseId}` : ''}`,
              wide: true,
              backdropDismiss: true,
              onClose: () => setViewing(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint tp-mono' }, viewing.id),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(Button, { onClick: () => setViewing(null) }, '关闭'),
                  h(Button, { onClick: () => { void copyText(viewing.source) } }, '复制脚本'),
                  h(Button, { variant: 'primary', onClick: () => { startEdit(viewing); setViewing(null) } }, '编辑'),
                ),
              ),
            },
            h(DrawerSection, { title: '脚本内容' }, h('pre', { className: 'tp-mono', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: 'var(--tp-bg-layer-1)', border: '0.5px solid var(--tp-border-2)', borderRadius: 12, padding: 12, maxHeight: 520, overflow: 'auto', margin: 0 } }, viewing.source || '（空脚本）')),
          )
        : null,
      runningTarget
        ? h(
            Modal,
            {
              title: `执行 ${runningTarget.id} · ${runningTarget.name}`,
              description: '通过本机或远程 Appium 服务连接设备执行脚本（需先在「环境与模拟」启动 Appium）。',
              onClose: () => { if (!runBusy) setRunningTarget(null) },
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', width: '100%', gap: 8 } },
                h(Button, { disabled: runBusy, onClick: () => setRunningTarget(null) }, '取消'),
                h('button', { type: 'submit', form: 'tp-appscript-run-form', className: 'tp-btn tp-btn-primary', disabled: runBusy }, runBusy ? '执行中…' : runningTarget.status === 'draft' ? '试跑（L2 确认）' : '开始执行'),
              ),
            },
            h(
              'form',
              { id: 'tp-appscript-run-form', className: 'tp-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void executeScript(event) } },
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
                '被测应用档案（dev/test 非生产校验）',
                h(
                  Select,
                  {
                    value: runAppProfileId,
                    'aria-label': '选择被测应用档案',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setRunAppProfileId(event.target.value),
                  },
                  h('option', { value: '' }, (appProfiles.data?.items ?? []).length > 0 ? '自动匹配（仅唯一档案时可用）' : '暂无已登记应用档案'),
                  (appProfiles.data?.items ?? []).map((p) => h('option', { key: p.id, value: p.id }, appProfileOptionLabel(p))),
                ),
              ),
              (appProfiles.data?.items ?? []).length === 0
                ? h('p', { className: 'tp-hint', style: { margin: 0 } }, '尚未登记被测应用档案，请先前往「环境与模拟 → 被测应用档案」新建 dev/test 档案后再执行。')
                : null,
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
            ),
          )
        : null,
      runResult
        ? h(
            Drawer,
            { title: `执行结果 · ${runResult.id}`, subtitle: `状态：${runResult.status}`, wide: true, backdropDismiss: true, onClose: () => setRunResult(null) },
            runResult.error ? h(ErrorBanner, { error: runResult.error }) : null,
            h(
              DrawerSection,
              { title: `步骤明细（${runResult.steps.length}）` },
              runResult.steps.length === 0
                ? h('p', { className: 'tp-hint' }, '无步骤记录。')
                : h(
                    'div',
                    { className: 'tp-stack' },
                    runResult.steps.map((s, idx) =>
                      h('div', { key: idx, className: 'tp-kv' }, h('span', null, `${idx + 1}. ${s.name}`), h('span', { className: 'tp-hint' }, `${s.status} · ${formatMs(s.ms)}${s.error ? ` · ${s.error}` : ''}`)),
                    ),
                  ),
            ),
            runResult.artifacts.length > 0
              ? h(
                  DrawerSection,
                  { title: '截图证据' },
                  h(
                    'div',
                    { className: 'tp-stack' },
                    runResult.artifacts.map((file) =>
                      h('img', { key: file, src: `/tp/api/artifacts/${encodeURIComponent(runResult.id)}/${encodeURIComponent(file)}?token=${encodeURIComponent(getCachedToken() ?? '')}&workspaceId=${encodeURIComponent(activeWorkspaceId() ?? '')}`, alt: file, style: { maxWidth: '100%', borderRadius: 8, border: '0.5px solid var(--tp-border-2)' } }),
                    ),
                  ),
                )
              : null,
          )
        : null,
    )
  }

  function AppFlowsPage(): JSX.Element {
    const list = useLoad<{ items: AppFlowItem[] }>(() => call('/tp/api/appflows'), [])
    const [formOpen, setFormOpen] = useState(false)
    const [editing, setEditing] = useState<string | null>(null)
    const [viewing, setViewing] = useState<AppFlowItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [content, setContent] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const [query, setQuery] = usePageMemory('app-flows:query', '')
    const items = list.data?.items ?? []
    const kw = query.trim().toLowerCase()
    const filteredItems = items.filter((item) => !kw || `${item.id} ${item.name} ${item.description ?? ''}`.toLowerCase().includes(kw))
    const pagedItems = usePaged(filteredItems)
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
        focusField('tp-appflow-name')
        return
      }
      setBusy(true)
      try {
        const body = JSON.stringify({ name, description, content })
        if (editing) await call('/tp/api/appflows/' + editing, { method: 'PATCH', body })
        else await call('/tp/api/appflows', { method: 'POST', body })
        reset()
        setFormOpen(false)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: AppFlowItem): Promise<void> => {
      if (!(await confirmDialog(`删除 APP 公共流程「${item.name}」？`, { title: '删除公共流程' }))) return
      try {
        await call('/tp/api/appflows/' + item.id, { method: 'DELETE' })
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      }
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(PageHead, {
        moduleId: 'app',
        title: '公共流程',
        subtitle: '统一沉淀可复用的 APP 步骤片段，供用例与串行套件引用。',
        actions: h(
          'div',
          { className: 'tp-table-actions' },
          h(Button, { onClick: () => list.reload() }, '刷新'),
          h(Button, { variant: 'primary', onClick: openCreate }, '新建公共流程'),
        ),
      }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '公共流程', value: String(items.length) }),
        h(StatCard, { label: '内容字符', value: String(totalChars) }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '公共流程列表'), h('span', { className: 'tp-hint' }, `${filteredItems.length}${filteredItems.length !== items.length ? `/${items.length}` : ''} 个流程`)),
        h(
          FilterBar,
          { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
          h('input', {
            className: 'tp-input',
            style: { flex: '1 1 220px', maxWidth: 320 },
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索公共流程编号、名称或说明…',
            'aria-label': '搜索 APP 公共流程',
          }),
        ),
        list.loading
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, {
                text: '暂无 APP 公共流程',
                hint: '将登录、加购、下单等可复用步骤沉淀为公共流程。',
                action: h(Button, { onClick: openCreate }, '新建公共流程'),
              })
            : filteredItems.length === 0
              ? h(Empty, { text: '暂无匹配的 APP 公共流程', hint: '请调整搜索词或筛选条件。' })
              : h(
                  'table',
                  { className: 'tp-table' },
                  h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '名称'), h('th', null, '说明'), h('th', null, '字符数'), h('th', null, '更新时间'), h('th', null, '操作'))),
                  h(
                    'tbody',
                    null,
                    pagedItems.items.map((item) =>
                      h(
                        'tr',
                        { key: item.id },
                        h('td', { className: 'tp-mono' }, item.id),
                        h('td', { className: 'tp-ellipsis', title: item.name }, h('button', { type: 'button', className: 'tp-row-title-btn', onClick: () => setViewing(item) }, item.name)),
                        h('td', { className: 'tp-hint' }, item.description || '—'),
                        h('td', { className: 'tp-mono' }, String(item.content.length)),
                        h('td', { className: 'tp-hint' }, nowText(item.meta.updatedAt)),
                        h(
                          'td',
                          { className: 'tp-table-actions' },
                          h(RowActions, {
                            direct: [
                              { label: '查看', onClick: () => setViewing(item) },
                              { label: '编辑', onClick: () => startEdit(item) },
                            ],
                            overflow: [{ label: '删除', danger: true, onClick: () => { void remove(item) } }],
                          }),
                        ),
                      ),
                    ),
                  ),
                ),
        h(Pager, { page: pagedItems.page, total: filteredItems.length, onPage: pagedItems.setPage }),
      ),
      formOpen
        ? h(
            Modal,
            {
              title: editing ? `编辑 ${editing}` : '新建 APP 公共流程',
              description: '用于沉淀可复用的移动端步骤片段，供用例与串行套件引用。',
              onClose: () => setFormOpen(false),
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', width: '100%', gap: 8 } },
                h(Button, { onClick: () => setFormOpen(false) }, '取消'),
                h(Button, { variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('tp-appflow-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : editing ? '保存修改' : '创建流程'),
              ),
            },
            h(
              'form',
              { id: 'tp-appflow-form', className: 'tp-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void save(event) } },
              h('label', null, '名称',
                h('input', {
                  id: 'tp-appflow-name',
                  className: nameError ? 'tp-input-err' : undefined,
                  value: name,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); if (nameError) setNameError('') },
                  placeholder: '例如：登录并进入首页',
                }),
                nameError ? h('div', { className: 'tp-field-err' }, nameError) : null,
              ),
              h('label', null, '说明（可选）', h('input', { value: description, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value), placeholder: '这个流程覆盖什么操作' })),
              h('label', null, '步骤内容', h('textarea', { value: content, rows: 10, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value), placeholder: '1. 打开 App\n2. 输入账号密码\n3. 点击登录\n4. 断言进入首页' })),
            ),
          )
        : null,
      viewing
        ? h(
            Drawer,
            {
              title: `${viewing.id} · ${viewing.name}`,
              subtitle: viewing.description || '公共流程步骤片段',
              wide: true,
              backdropDismiss: true,
              onClose: () => setViewing(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint tp-mono' }, viewing.id),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(Button, { onClick: () => setViewing(null) }, '关闭'),
                  h(Button, { onClick: () => { void copyText(viewing.content) } }, '复制内容'),
                  h(Button, { variant: 'primary', onClick: () => { startEdit(viewing); setViewing(null) } }, '编辑'),
                ),
              ),
            },
            h(DrawerSection, { title: '步骤内容' }, h('pre', { className: 'tp-mono', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: 'var(--tp-bg-layer-1)', border: '0.5px solid var(--tp-border-2)', borderRadius: 12, padding: 12, maxHeight: 520, overflow: 'auto', margin: 0 } }, viewing.content || '（空流程）')),
          )
        : null,
    )
  }

  /** APP 串行套件（v1.14）：编排多个 APP 脚本资产，并展示最近一次真实运行状态。 */
  function AppSuitesPage(): JSX.Element {
    const suites = useLoad<{ items: SuiteItem[] }>(() => call('/tp/api/suites?kind=app'), [])
    const scripts = useLoad<{ items: AppScriptItem[] }>(() => call('/tp/api/appscripts'), [])
    const devices = useLoad<{ items: DeviceItem[] }>(() => call('/tp/api/devices'), [])
    const appProfiles = useLoad<{ items: AppProfileItem[] }>(() => call('/tp/api/app/profiles'), [])
    const runs = useLoad<{ items: AppSuiteRunLike[] }>(() => call('/tp/api/runs?kind=app&limit=100'), [])
    const batchRuns = useLoad<{ items: AppSuiteBatchLike[] }>(() => call('/tp/api/batch-runs'), [])
    const [formOpen, setFormOpen] = useState(false)
    const [editing, setEditing] = useState<string | null>(null)
    const [viewing, setViewing] = useState<SuiteItem | null>(null)
    const [runningSuite, setRunningSuite] = useState<SuiteItem | null>(null)
    const [suiteDeviceId, setSuiteDeviceId] = useState('')
    const [suiteAppiumUrl, setSuiteAppiumUrl] = useState('http://127.0.0.1:4723')
    const [suiteAppProfileId, setSuiteAppProfileId] = useState('')
    const [suiteRunBusy, setSuiteRunBusy] = useState(false)
    const [suiteResults, setSuiteResults] = useState<{ suite: SuiteItem; results: Array<{ scriptId: string; runId: string; status: string; error: string | null }> } | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [selected, setSelected] = useState<string[]>([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const [scriptsError, setScriptsError] = useState('')
    const [query, setQuery] = usePageMemory('app-suites:query', '')
    const items = suites.data?.items ?? []
    const scriptItems = scripts.data?.items ?? []
    const scriptById = new Map(scriptItems.map((s) => [s.id, s.name]))
    const latestBySuite = latestAppSuiteRuns(items, runs.data?.items ?? [], batchRuns.data?.items ?? [])
    const kw = query.trim().toLowerCase()
    const filteredItems = items.filter((item) => !kw || `${item.id} ${item.name} ${item.description ?? ''}`.toLowerCase().includes(kw))
    const pagedItems = usePaged(filteredItems)
    const referenced = new Set<string>()
    for (const suite of items) for (const scriptId of suite.appScriptIds) referenced.add(scriptId)
    useAutoRefresh(
      (runs.data?.items ?? []).some((run) => isRunActive(run.status)) || (batchRuns.data?.items ?? []).some((batch) => isRunActive(batch.status)),
      () => { runs.reload(); batchRuns.reload() },
      3000,
    )

    const reset = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setSelected([])
      setNameError('')
      setScriptsError('')
    }

    const openCreate = (): void => {
      reset()
      setError(null)
      setFormOpen(true)
    }

    const openRunSuite = (item: SuiteItem): void => {
      const online = (devices.data?.items ?? []).find((d) => d.status === 'online' && d.serial)
      const nonProd = (appProfiles.data?.items ?? []).filter((p) => p.envTag !== 'prod')
      setSuiteDeviceId(online?.serial ?? '')
      setSuiteAppProfileId(nonProd.length === 1 ? nonProd[0].id : '')
      setError(null)
      setRunningSuite(item)
      appProfiles.reload()
    }

    const executeSuite = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!runningSuite) return
      setSuiteRunBusy(true)
      setError(null)
      try {
        const res = (await call(`/tp/api/suites/${runningSuite.id}/run`, {
          method: 'POST',
          body: JSON.stringify({
            deviceId: suiteDeviceId.trim() || undefined,
            appiumUrl: suiteAppiumUrl.trim() || 'http://127.0.0.1:4723',
            ...(suiteAppProfileId ? { appProfileId: suiteAppProfileId } : {}),
          }),
        })) as NonNullable<typeof suiteResults>
        setRunningSuite(null)
        setSuiteResults(res)
        runs.reload()
        batchRuns.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setSuiteRunBusy(false)
      }
    }

    const retryFailedScript = async (scriptId: string): Promise<void> => {
      if (!suiteResults) return
      setSuiteRunBusy(true)
      try {
        const res = (await call(`/tp/api/appscripts/${scriptId}/run`, {
          method: 'POST',
          body: JSON.stringify({
            deviceId: suiteDeviceId.trim() || undefined,
            appiumUrl: suiteAppiumUrl.trim() || 'http://127.0.0.1:4723',
            ...(suiteAppProfileId ? { appProfileId: suiteAppProfileId } : {}),
          }),
        })) as { run: { id: string; status: string; error: string | null } }
        setSuiteResults({
          ...suiteResults,
          results: suiteResults.results.map((r) => (r.scriptId === scriptId ? { scriptId, runId: res.run.id, status: res.run.status, error: res.run.error } : r)),
        })
        runs.reload()
        batchRuns.reload()
      } catch (err) {
        setError(toErrorMessage(err))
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
      setScriptsError('')
      setFormOpen(true)
    }

    const toggle = (scriptId: string): void => {
      setSelected((current) => {
        const next = current.includes(scriptId) ? current.filter((id) => id !== scriptId) : [...current, scriptId]
        if (next.length > 0 && scriptsError) setScriptsError('')
        return next
      })
    }

    const save = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setError(null)
      let hasErr = false
      if (!name.trim()) {
        setNameError('请填写套件名称')
        focusField('tp-appsuite-name')
        hasErr = true
      } else {
        setNameError('')
      }
      if (selected.length === 0) {
        setScriptsError('请至少选择一个 APP 脚本')
        hasErr = true
      } else {
        setScriptsError('')
      }
      if (hasErr) return
      setBusy(true)
      try {
        const body = JSON.stringify({ name, description, kind: 'app', appScriptIds: selected })
        if (editing) await call('/tp/api/suites/' + editing, { method: 'PATCH', body })
        else await call('/tp/api/suites', { method: 'POST', body })
        reset()
        setFormOpen(false)
        suites.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: SuiteItem): Promise<void> => {
      if (!(await confirmDialog(`删除串行套件「${item.name}」？`, { title: '删除 APP 串行套件' }))) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/suites/${item.id}`, { method: 'DELETE' })
        suites.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: suites.error ?? runs.error ?? batchRuns.error ?? error }),
      h(PageHead, {
        moduleId: 'app',
        title: '串行套件',
        subtitle: '按顺序编排多个 APP 脚本并支持通过 Appium 顺序执行。',
        actions: h(
          'div',
          { className: 'tp-table-actions' },
          h(Button, { onClick: () => { suites.reload(); runs.reload(); batchRuns.reload() } }, '刷新'),
          h(Button, { variant: 'primary', onClick: openCreate }, '新建套件'),
        ),
      }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '串行套件', value: String(items.length) }),
        h(StatCard, { label: '脚本引用', value: String(items.reduce((sum, item) => sum + item.appScriptIds.length, 0)) }),
        h(StatCard, { label: '已纳入脚本', value: String(referenced.size) }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '套件'), h('span', { className: 'tp-hint' }, `${filteredItems.length}${filteredItems.length !== items.length ? `/${items.length}` : ''} 个套件`)),
        h(
          FilterBar,
          { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
          h('input', {
            className: 'tp-input',
            style: { flex: '1 1 220px', maxWidth: 320 },
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索套件编号、名称或说明…',
            'aria-label': '搜索 APP 串行套件',
          }),
        ),
        suites.loading
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, {
                text: '暂无 APP 串行套件',
                hint: '将多个 APP 自动化用例编排为串行执行批次。',
                action: h(Button, { variant: 'default', onClick: openCreate }, '新建套件'),
              })
            : filteredItems.length === 0
              ? h(Empty, { text: '暂无匹配的 APP 串行套件', hint: '请调整搜索词或筛选条件。' })
              : h(
                  'table',
                  { className: 'tp-table' },
                  h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '名称'), h('th', null, '脚本数'), h('th', null, '脚本'), h('th', null, '状态'), h('th', null, '更新时间'), h('th', null, '操作'))),
                  h(
                    'tbody',
                    null,
                    pagedItems.items.map((item) => {
                      const latest = latestBySuite.get(item.id)
                      return h(
                        'tr',
                        { key: item.id },
                        h('td', { className: 'tp-mono' }, item.id),
                        h('td', { className: 'tp-ellipsis', title: item.name }, h('button', { type: 'button', className: 'tp-row-title-btn', onClick: () => setViewing(item) }, item.name)),
                        h('td', { className: 'tp-mono' }, String(item.appScriptIds.length)),
                        h(
                          'td',
                          null,
                          item.appScriptIds.length === 0
                            ? '—'
                            : h(
                                'div',
                                { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap' } },
                                item.appScriptIds.slice(0, 3).map((sid) =>
                                  h(EntityRef, { key: sid, id: sid, name: scriptById.get(sid) ?? sid }),
                                ),
                                item.appScriptIds.length > 3 ? h('span', { className: 'tp-hint' }, `等 ${item.appScriptIds.length} 个`) : null,
                              ),
                        ),
                        h(
                          'td',
                          { title: latest ? `${latest.id} · ${nowText(latest.at)}` : '尚无 APP 运行记录' },
                          latest ? h(Badge, { status: latest.status }) : h('span', { className: 'tp-hint' }, '未执行'),
                        ),
                        h('td', { className: 'tp-hint' }, nowText(item.updatedAt)),
                        h(
                          'td',
                          { className: 'tp-table-actions' },
                          h(RowActions, {
                            direct: [
                              { label: '执行', disabled: item.appScriptIds.length === 0, title: item.appScriptIds.length === 0 ? '该套件还没有 APP 脚本' : '串行执行套件中的 APP 脚本', onClick: () => openRunSuite(item) },
                              { label: '查看', onClick: () => setViewing(item) },
                            ],
                            overflow: [
                              { label: '编辑', onClick: () => startEdit(item) },
                              { label: '删除', danger: true, disabled: busy, onClick: () => { void remove(item) } },
                            ],
                          }),
                        ),
                      )
                    }),
                  ),
                ),
        h(Pager, { page: pagedItems.page, total: filteredItems.length, onPage: pagedItems.setPage }),
      ),
      formOpen
        ? h(
            Modal,
            {
              title: editing ? `编辑 ${editing}` : '新建 APP 串行套件',
              description: '选择要串行执行的脚本；保存后可执行整套并查看最近一次运行状态。',
              onClose: () => setFormOpen(false),
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', width: '100%', gap: 8 } },
                h(Button, { onClick: () => setFormOpen(false) }, '取消'),
                h(Button, { variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('tp-appsuite-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : editing ? '保存修改' : '创建套件'),
              ),
            },
            h(
              'form',
              { id: 'tp-appsuite-form', className: 'tp-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void save(event) } },
              h('label', null, '名称',
                h('input', {
                  id: 'tp-appsuite-name',
                  className: nameError ? 'tp-input-err' : undefined,
                  value: name,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); if (nameError) setNameError('') },
                  placeholder: '例如：登录到下单单据回归',
                }),
                nameError ? h('div', { className: 'tp-field-err' }, nameError) : null,
              ),
              h('label', null, '说明（可选）', h('input', { value: description, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value), placeholder: '这个套件覆盖什么回归场景' })),
              h(
                'div',
                { className: 'tp-stack' },
                h('span', { className: 'tp-hint' }, `选择脚本（已选 ${selected.length} 个）`),
                scriptItems.length === 0
                  ? h('p', { className: 'tp-hint' }, '还没有 APP 脚本，先到「自动化用例」登记。')
                  : scriptItems.map((script) =>
                      h(
                        'label',
                        { key: script.id, className: 'tp-row', style: { gap: 8 } },
                        h('input', { type: 'checkbox', checked: selected.includes(script.id), onChange: () => toggle(script.id) }),
                        h('span', null, `${script.id} · ${script.name}`),
                      ),
                    ),
                scriptsError ? h('div', { className: 'tp-field-err' }, scriptsError) : null,
              ),
            ),
          )
        : null,
      viewing
        ? h(
            Drawer,
            {
              title: `${viewing.id} · ${viewing.name}`,
              subtitle: `${viewing.appScriptIds.length} 个脚本 · ${latestBySuite.get(viewing.id) ? `最近运行：${runStatusLabel(latestBySuite.get(viewing.id)!.status)}` : '尚无运行记录'}`,
              backdropDismiss: true,
              onClose: () => setViewing(null),
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', width: '100%', gap: 8 } },
                h(Button, { onClick: () => setViewing(null) }, '关闭'),
                h(Button, { variant: 'primary', onClick: () => { startEdit(viewing); setViewing(null) } }, '编辑'),
              ),
            },
            h(DrawerSection, { title: '脚本顺序' },
              viewing.appScriptIds.length === 0
                ? h('p', { className: 'tp-hint' }, '这个套件还没有脚本。')
                : h('div', { className: 'tp-stack' }, viewing.appScriptIds.map((scriptId, index) => {
                    const script = scriptItems.find((item) => item.id === scriptId)
                    return h('div', { key: scriptId, className: 'tp-kv' }, h('span', null, `${index + 1}. ${scriptId}`), h('span', { className: 'tp-hint' }, script ? script.name : '脚本已删除'))
                  })),
            ),
            h('p', { className: 'tp-hint' }, '执行套件需先启动 Appium 并准备在线设备；可从列表的「执行」发起，结果会回写最近状态与逐脚本明细。'),
          )
        : null,
      runningSuite
        ? h(
            Modal,
            {
              title: `串行执行 ${runningSuite.id} · ${runningSuite.name}`,
              description: `将按顺序执行 ${runningSuite.appScriptIds.length} 个 APP 脚本（需先启动 Appium 与在线设备）。`,
              onClose: () => { if (!suiteRunBusy) setRunningSuite(null) },
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', width: '100%', gap: 8 } },
                h(Button, { disabled: suiteRunBusy, onClick: () => setRunningSuite(null) }, '取消'),
                h('button', { type: 'submit', form: 'tp-appsuite-run-form', className: 'tp-btn tp-btn-primary', disabled: suiteRunBusy }, suiteRunBusy ? '串行执行中…' : '开始执行'),
              ),
            },
            h(
              'form',
              { id: 'tp-appsuite-run-form', className: 'tp-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void executeSuite(event) } },
              error ? h(ErrorBanner, { error }) : null,
              h('label', null, '目标设备序列号（可选）', h('input', { value: suiteDeviceId, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSuiteDeviceId(e.target.value), placeholder: '例如 emulator-5554' })),
              h(
                'label',
                null,
                '被测应用档案（dev/test 非生产校验）',
                h(
                  Select,
                  {
                    value: suiteAppProfileId,
                    'aria-label': '选择套件被测应用档案',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSuiteAppProfileId(event.target.value),
                  },
                  h('option', { value: '' }, (appProfiles.data?.items ?? []).length > 0 ? '自动匹配（仅唯一档案时可用）' : '暂无已登记应用档案'),
                  (appProfiles.data?.items ?? []).map((p) => h('option', { key: p.id, value: p.id }, appProfileOptionLabel(p))),
                ),
              ),
              (appProfiles.data?.items ?? []).length === 0
                ? h('p', { className: 'tp-hint', style: { margin: 0 } }, '尚未登记被测应用档案，请先前往「环境与模拟 → 被测应用档案」新建 dev/test 档案后再执行。')
                : null,
              h('label', null, 'Appium 服务地址', h('input', { value: suiteAppiumUrl, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSuiteAppiumUrl(e.target.value), placeholder: 'http://127.0.0.1:4723' })),
            ),
          )
        : null,
      suiteResults
        ? h(
            Drawer,
            { title: `套件执行结果 · ${suiteResults.suite.id}`, subtitle: `共 ${suiteResults.results.length} 个脚本`, wide: true, backdropDismiss: true, onClose: () => setSuiteResults(null) },
            h(
              DrawerSection,
              { title: '逐脚本结果' },
              h(
                'div',
                { className: 'tp-stack' },
                suiteResults.results.map((r, idx) =>
                  h(
                    'div',
                    { key: r.scriptId, className: 'tp-kv' },
                    h('span', null, `${idx + 1}. ${r.scriptId} · ${r.runId}`),
                    h(
                      'div',
                      { className: 'tp-row', style: { gap: 8, alignItems: 'center' } },
                      h('span', { className: 'tp-badge ' + (r.status === 'passed' ? 'tp-badge-confirmed' : 'tp-badge-draft') }, r.status),
                      r.status !== 'passed'
                        ? h(Button, { size: 'sm', disabled: suiteRunBusy, onClick: () => { void retryFailedScript(r.scriptId) } }, '重试')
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
