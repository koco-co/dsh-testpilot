/**
 * 测试环境视图：环境列表、结构化变量编辑与密钥凭据。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { checkNetworkTargetUrl, type AllowlistRuleInput } from '../../../shared/target-url.js'
import type { EnvItem } from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

type EnvVariableType = 'text' | 'number' | 'boolean' | 'secret'
type EnvDetailTab = 'variables' | 'accounts' | 'websocket' | 'mqtt' | 'preview'
type EnvListFilter = 'all' | 'default' | 'custom'

interface EnvVarDraft {
  key: string
  value: string
  secret: boolean
  type: EnvVariableType
  masked?: string
}

interface EnvAccountDraft {
  role: string
  username: string
  passwordVariable: string
  tokenVariable: string
  note: string
}

interface EnvWebsocketDraft {
  url: string
  subprotocol: string
  connectTimeoutMs: number
  reconnect: number
}

interface EnvMqttDraft {
  brokerUrl: string
  clientIdPrefix: string
  keepaliveSec: number
  qos: 0 | 1 | 2
  cleanSession: boolean
}

const DEFAULT_WEBSOCKET: EnvWebsocketDraft = { url: '', subprotocol: '', connectTimeoutMs: 10_000, reconnect: 3 }
const DEFAULT_MQTT: EnvMqttDraft = { brokerUrl: '', clientIdPrefix: '', keepaliveSec: 60, qos: 1, cleanSession: true }
const ENV_VARIABLE_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/

const isSecretDraft = (v: { secret?: boolean; type?: string }): boolean => Boolean(v.secret || v.type === 'secret')

const variableDraftType = (v: { secret?: boolean; type?: EnvVariableType }): EnvVariableType =>
  isSecretDraft(v) ? 'secret' : (v.type ?? 'text')

function validateProtocolUrl(raw: string, protocols: string[], message: string): string {
  const value = raw.trim()
  if (!value) return ''
  try {
    const parsed = new URL(value)
    if (!protocols.includes(parsed.protocol)) return message
  } catch {
    return message
  }
  return ''
}

export function createEnvironmentsSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    confirmDialog,
    nowText,
    Button,
    Select,
    Field,
    Modal,
    ErrorBanner,
    Empty,
    FilterBar,
    TableFrame,
    Pager,
    usePaged,
    RowActions,
    showToast,
  } = kit

  /** 测试环境（复刻视频布局）：环境列表 + 结构化详情编辑器（base_url / 变量表 / 密钥凭据 / JSON 预览）。 */
  function EnvironmentsTab(props: { scope?: 'api' | 'web' | 'perf' }): JSX.Element {
    const scope = props?.scope ?? 'api'
    const list = useLoad<{ items: EnvItem[] }>(() => call(`/tp/api/environments?scope=${scope}`), [scope])
    const securityLoad = useLoad<{ workspaceSecurity: { allowlist: AllowlistRuleInput[] } }>(
      () => call('/tp/api/security/config'),
      [],
    )
    const dbConns = useLoad<{ items: Array<{ id: string; name: string; kind: string; envTag?: string }> }>(
      () => (scope === 'api' ? call('/tp/api/db/connections') : Promise.resolve({ items: [] })),
      [scope],
    )
    const fixturesLoad = useLoad<{ items: Array<{ id: string; name: string }> }>(
      () => (scope === 'api' ? call('/tp/api/fixtures') : Promise.resolve({ items: [] })),
      [scope],
    )
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [editingName, setEditingName] = useState(false)
    const [draftName, setDraftName] = useState('')
    const [draftBaseUrl, setDraftBaseUrl] = useState('')
    const [draftVars, setDraftVars] = useState<EnvVarDraft[]>([])
    const [draftAccounts, setDraftAccounts] = useState<EnvAccountDraft[]>([])
    const [draftWebsocket, setDraftWebsocket] = useState<EnvWebsocketDraft>({ ...DEFAULT_WEBSOCKET })
    const [draftMqtt, setDraftMqtt] = useState<EnvMqttDraft>({ ...DEFAULT_MQTT })
    const [listFilter, setListFilter] = useState<EnvListFilter>('all')
    const [detailTab, setDetailTab] = useState<EnvDetailTab>('variables')
    const [draftAuthType, setDraftAuthType] = useState<'none' | 'bearer' | 'api_key' | 'login_fixture'>('none')
    const [draftAuthHeaderName, setDraftAuthHeaderName] = useState('X-API-Key')
    const [draftAuthTokenRef, setDraftAuthTokenRef] = useState('')
    const [draftAuthFixtureId, setDraftAuthFixtureId] = useState('')
    const [draftDefaultDbId, setDraftDefaultDbId] = useState('')
    const [varSearch, setVarSearch] = useState('')
    /** 已配置密钥默认只展示胶囊，点「重置」后才允许录入新值。 */
    const [secretEditing, setSecretEditing] = useState<Record<number, boolean>>({})
    const [dirty, setDirty] = useState(false)
    const [detailErrors, setDetailErrors] = useState<Record<string, string>>({})

    const [createOpen, setCreateOpen] = useState(false)
    const [newName, setNewName] = useState('')
    const [newBaseUrl, setNewBaseUrl] = useState('')
    const [newIsDefault, setNewIsDefault] = useState(false)
    const [createErrors, setCreateErrors] = useState<Record<string, string>>({})

    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    useEffect(() => {
      if (notice) showToast.success(notice)
    }, [notice])
    const [envQuery, setEnvQuery] = useState('')
    const [pendingQuickVar, setPendingQuickVar] = useState<{ envId?: string; varKey: string } | null>(null)
    const [pendingFocusVarKey, setPendingFocusVarKey] = useState<string | null>(null)
    const valueInputRefs = React.useRef<Record<string, HTMLInputElement | null>>({})

    usePageAction<{ envId?: string; varKey?: string; targetScope?: string }>('env:quick-add-var', (payload) => {
      if (!payload?.varKey) return
      if (payload.targetScope && payload.targetScope !== scope) return
      setPendingQuickVar({ envId: payload.envId, varKey: payload.varKey.trim() })
    })

    const items = list.data?.items ?? []
    const envKw = envQuery.trim().toLowerCase()
    const defaultCount = items.filter((item) => item.isDefault).length
    const customCount = items.length - defaultCount
    const filteredEnvs = items.filter(
      (item) =>
        (listFilter === 'all' ||
          (listFilter === 'default' && item.isDefault) ||
          (listFilter === 'custom' && !item.isDefault)) &&
        (!envKw || `${item.id} ${item.name} ${item.baseUrl}`.toLowerCase().includes(envKw)),
    )
    const pagedEnvs = usePaged(filteredEnvs)
    const activeEnv = selectedId ? (items.find((item) => item.id === selectedId) ?? null) : null

    const loadIntoDraft = (env: EnvItem): void => {
      setDraftName(env.name)
      setDraftBaseUrl(env.baseUrl)
      setDraftVars(
        env.variables.map((v) => ({
          key: v.key,
          value: v.secret ? '' : v.value,
          secret: Boolean(v.secret),
          type: variableDraftType(v),
          masked: v.masked ?? undefined,
        })),
      )
      setDraftAccounts(
        (env.accounts ?? []).map((account) => ({
          role: account.role,
          username: account.username,
          passwordVariable: account.passwordVariable ?? '',
          tokenVariable: account.tokenVariable ?? '',
          note: account.note ?? '',
        })),
      )
      setDraftWebsocket({ ...DEFAULT_WEBSOCKET, ...(env.websocket ?? {}) })
      setDraftMqtt({ ...DEFAULT_MQTT, ...(env.mqtt ?? {}) })
      setDraftAuthType(env.authConfig?.type ?? 'none')
      setDraftAuthHeaderName(env.authConfig?.headerName || 'X-API-Key')
      setDraftAuthTokenRef(env.authConfig?.tokenRef ?? '')
      setDraftAuthFixtureId(env.authConfig?.fixtureId ?? '')
      setDraftDefaultDbId(env.defaultDbConnectionId ?? '')
      setEditingName(false)
      setDirty(false)
      setDetailErrors({})
      setSecretEditing({})
      setError(null)
    }

    /** 复制 ${变量名} 引用，不暴露变量值本身。 */
    const copyVarRef = async (key: string): Promise<void> => {
      const reference = `\${${key.trim()}}`
      if (await copyText(reference)) {
        setNotice(`已复制变量引用 ${reference}`)
      } else {
        setNotice(`变量引用为 ${reference}，请手动复制`)
      }
    }

    const openEnvDetail = (env: EnvItem): void => {
      setSelectedId(env.id)
      setDetailTab('variables')
      loadIntoDraft(env)
      setNotice(null)
    }

    useEffect(() => {
      if (!pendingQuickVar || list.loading) return
      const { envId, varKey } = pendingQuickVar
      setPendingQuickVar(null)
      if (!varKey) return
      const target = envId ? items.find((item) => item.id === envId) : undefined
      if (target) {
        openEnvDetail(target)
        setVarSearch('')
        setDetailTab('variables')
        if (!target.variables.some((v) => v.key.trim() === varKey)) {
          setDraftVars((prev) => [...prev, { key: varKey, value: '', secret: false, type: 'text' }])
          setDirty(true)
        }
        setPendingFocusVarKey(varKey)
        showToast.info(`已打开环境「${target.name}」并预填变量 \${${varKey}}，填写值后点击保存`)
      } else {
        setCreateOpen(true)
        showToast.info(`请先创建环境，再添加变量 \${${varKey}}`)
      }
    }, [pendingQuickVar, list.loading, items])

    useEffect(() => {
      if (!pendingFocusVarKey || !activeEnv) return
      const targetKey = pendingFocusVarKey
      const raf = requestAnimationFrame(() => {
        const el = valueInputRefs.current[targetKey]
        if (!el) return
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
        el.focus()
        setPendingFocusVarKey(null)
      })
      return () => cancelAnimationFrame(raf)
    }, [pendingFocusVarKey, activeEnv?.id, draftVars.length])

    const createEnv = async (): Promise<void> => {
      const errs: Record<string, string> = {}
      if (!newName.trim()) errs.name = '请填写环境名称（例如：线上测试环境）'
      else if (items.some((item) => item.name.trim() === newName.trim()))
        errs.name = '已存在同名测试环境，请使用其他名称'
      const baseUrlCheck = checkNetworkTargetUrl(newBaseUrl, securityLoad.data?.workspaceSecurity?.allowlist ?? [])
      if (!baseUrlCheck.ok) errs.baseUrl = baseUrlCheck.message
      setCreateErrors(errs)
      if (Object.keys(errs).length > 0) return
      setBusy(true)
      setError(null)
      try {
        const data = await call('/tp/api/environments', {
          method: 'POST',
          body: JSON.stringify({
            scope,
            name: newName.trim(),
            baseUrl: newBaseUrl.trim(),
            variables: [],
            ...(newIsDefault ? { isDefault: true } : {}),
          }),
        })
        setCreateOpen(false)
        setNewName('')
        setNewBaseUrl('')
        setNewIsDefault(false)
        setCreateErrors({})
        setNotice('测试环境已创建')
        list.reload()
        if (data?.item) openEnvDetail(data.item as EnvItem)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const saveDetail = async (): Promise<void> => {
      if (!activeEnv) return
      const errs: Record<string, string> = {}
      if (!draftName.trim()) errs.name = '环境名称不能为空'
      else if (items.some((item) => item.id !== activeEnv.id && item.name.trim() === draftName.trim()))
        errs.name = '已存在同名测试环境，请使用其他名称'
      const baseUrlCheck = checkNetworkTargetUrl(draftBaseUrl, securityLoad.data?.workspaceSecurity?.allowlist ?? [])
      if (!baseUrlCheck.ok) errs.baseUrl = baseUrlCheck.message
      for (let i = 0; i < draftVars.length; i += 1) {
        const v = draftVars[i]
        const key = v.key.trim()
        if (!key) errs[`var_${i}`] = '变量名不能为空'
        else if (!ENV_VARIABLE_KEY_RE.test(key)) errs[`var_${i}`] = '变量名需以字母或下划线开头，仅含字母、数字、下划线'
        else if (draftVars.findIndex((item) => item.key.trim() === key) !== i) errs[`var_${i}`] = '变量名不能重复'
        if (v.type === 'secret') {
          if (!v.value && !v.masked) errs[`val_${i}`] = '新建密钥变量需要填写值'
        } else if (v.type === 'number') {
          if (!v.value.trim() || !Number.isFinite(Number(v.value))) errs[`val_${i}`] = '数字类型变量值必须为有效数字'
        } else if (v.type === 'boolean') {
          if (v.value.trim() !== 'true' && v.value.trim() !== 'false')
            errs[`val_${i}`] = '布尔类型变量值仅支持 true / false'
        }
      }
      for (let i = 0; i < draftAccounts.length; i += 1) {
        const account = draftAccounts[i]
        if (!account.role.trim()) errs[`acc_role_${i}`] = '角色不能为空'
        if (!account.username.trim()) errs[`acc_user_${i}`] = '用户名不能为空'
        for (const field of ['passwordVariable', 'tokenVariable'] as const) {
          const key = account[field]
          if (!key) continue
          const variable = draftVars.find((item) => item.key.trim() === key)
          if (!variable || !isSecretDraft(variable)) {
            errs[`acc_${field}_${i}`] = `引用的变量 ${key} 不存在或不是密钥类型`
          }
        }
      }
      const wsUrlError = validateProtocolUrl(
        draftWebsocket.url,
        ['ws:', 'wss:'],
        'WebSocket 地址仅支持 ws:// 或 wss://',
      )
      if (wsUrlError) errs.wsUrl = wsUrlError
      if (
        !Number.isInteger(draftWebsocket.connectTimeoutMs) ||
        draftWebsocket.connectTimeoutMs < 100 ||
        draftWebsocket.connectTimeoutMs > 120_000
      )
        errs.wsTimeout = '连接超时需为 100–120000 毫秒的整数'
      if (!Number.isInteger(draftWebsocket.reconnect) || draftWebsocket.reconnect < 0 || draftWebsocket.reconnect > 10)
        errs.wsReconnect = '重连次数需为 0–10 的整数'
      const mqttUrlError = validateProtocolUrl(
        draftMqtt.brokerUrl,
        ['mqtt:', 'mqtts:', 'ws:', 'wss:'],
        'MQTT Broker 地址仅支持 mqtt://、mqtts://、ws:// 或 wss://',
      )
      if (mqttUrlError) errs.mqttUrl = mqttUrlError
      if (!Number.isInteger(draftMqtt.keepaliveSec) || draftMqtt.keepaliveSec < 0 || draftMqtt.keepaliveSec > 3600)
        errs.mqttKeepalive = 'Keepalive 需为 0–3600 秒的整数'
      setDetailErrors(errs)
      if (Object.keys(errs).length > 0) return
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        const payloadVars = draftVars.map((v) => ({
          key: v.key.trim(),
          value: v.value,
          secret: v.type === 'secret',
          type: v.type,
        }))
        const payloadAccounts = draftAccounts.map((account) => ({
          role: account.role.trim(),
          username: account.username.trim(),
          ...(account.passwordVariable ? { passwordVariable: account.passwordVariable } : {}),
          ...(account.tokenVariable ? { tokenVariable: account.tokenVariable } : {}),
          ...(account.note.trim() ? { note: account.note.trim() } : {}),
        }))
        const payloadWebsocket = {
          url: draftWebsocket.url.trim(),
          subprotocol: draftWebsocket.subprotocol.trim(),
          connectTimeoutMs: draftWebsocket.connectTimeoutMs,
          reconnect: draftWebsocket.reconnect,
        }
        const payloadMqtt = {
          brokerUrl: draftMqtt.brokerUrl.trim(),
          clientIdPrefix: draftMqtt.clientIdPrefix.trim(),
          keepaliveSec: draftMqtt.keepaliveSec,
          qos: draftMqtt.qos,
          cleanSession: draftMqtt.cleanSession,
        }
        const apiExtra =
          scope === 'api'
            ? {
                authConfig: {
                  type: draftAuthType,
                  ...(draftAuthType === 'api_key' ? { headerName: draftAuthHeaderName.trim() || 'X-API-Key' } : {}),
                  ...(draftAuthType === 'bearer' || draftAuthType === 'api_key'
                    ? { tokenRef: draftAuthTokenRef.trim() }
                    : {}),
                  ...(draftAuthType === 'login_fixture' ? { fixtureId: draftAuthFixtureId || null } : {}),
                },
                defaultDbConnectionId: draftDefaultDbId || null,
              }
            : {}
        const data = await call(`/tp/api/environments/${encodeURIComponent(activeEnv.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: draftName.trim(),
            baseUrl: draftBaseUrl.trim(),
            variables: payloadVars,
            accounts: payloadAccounts,
            websocket: payloadWebsocket,
            mqtt: payloadMqtt,
            ...apiExtra,
            ...(typeof activeEnv.version === 'number' ? { expectedVersion: activeEnv.version } : {}),
          }),
        })
        if (data?.item) loadIntoDraft(data.item as EnvItem)
        setNotice('环境配置已保存')
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }

    const cloneEnv = async (): Promise<void> => {
      if (!activeEnv) return
      setBusy(true)
      setError(null)
      try {
        const nonSecretVars = activeEnv.variables
          .filter((v) => !isSecretDraft(v))
          .map((v) => ({ key: v.key, value: v.value, secret: false, ...(v.type ? { type: v.type } : {}) }))
        const accounts = activeEnv.accounts?.length
          ? activeEnv.accounts.map((account) => ({
              role: account.role,
              username: account.username,
              ...(account.note ? { note: account.note } : {}),
            }))
          : undefined
        const cloneAuthConfig =
          activeEnv.authConfig &&
          (activeEnv.authConfig.type === 'none' || activeEnv.authConfig.type === 'login_fixture')
            ? activeEnv.authConfig
            : undefined
        const baseName = `${activeEnv.name} 副本`
        let cloneName = baseName
        let suffix = 2
        while (items.some((item) => item.name.trim() === cloneName)) {
          cloneName = `${baseName} ${suffix}`
          suffix += 1
        }
        const data = await call('/tp/api/environments', {
          method: 'POST',
          body: JSON.stringify({
            scope,
            name: cloneName,
            baseUrl: activeEnv.baseUrl,
            variables: nonSecretVars,
            ...(accounts?.length ? { accounts } : {}),
            ...(activeEnv.websocket ? { websocket: activeEnv.websocket } : {}),
            ...(activeEnv.mqtt ? { mqtt: activeEnv.mqtt } : {}),
            ...(cloneAuthConfig ? { authConfig: cloneAuthConfig } : {}),
            ...(activeEnv.defaultDbConnectionId !== undefined
              ? { defaultDbConnectionId: activeEnv.defaultDbConnectionId }
              : {}),
          }),
        })
        setNotice('已复制环境（密钥变量、账号与鉴权密钥引用需单独配置）')
        list.reload()
        if (data?.item) openEnvDetail(data.item as EnvItem)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const makeDefaultEnv = async (env: EnvItem): Promise<void> => {
      if (env.isDefault) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/environments/${encodeURIComponent(env.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            isDefault: true,
            ...(typeof env.version === 'number' ? { expectedVersion: env.version } : {}),
          }),
        })
        setNotice(`已将「${env.name}」设为默认环境`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const deleteEnv = async (env: EnvItem): Promise<void> => {
      if (env.isDefault) {
        setError('默认环境不可删除，请先将其他环境设为默认')
        return
      }
      const ok = await confirmDialog(`确认删除测试环境「${env.name}」吗？关联的密钥凭据将一并清理。`, {
        title: '删除测试环境',
      })
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/environments/${encodeURIComponent(env.id)}`, { method: 'DELETE' })
        if (selectedId === env.id) setSelectedId(null)
        setNotice(`已删除环境「${env.name}」`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    if (activeEnv) {
      const keyword = varSearch.trim().toLowerCase()
      const shownVars = draftVars
        .map((v, idx) => ({ v, idx }))
        .filter(({ v }) => !keyword || v.key.toLowerCase().includes(keyword))
      const secretOptions = draftVars.filter((v) => isSecretDraft(v) && v.key.trim()).map((v) => v.key.trim())
      const previewPayload = {
        id: activeEnv.id,
        name: draftName,
        scope,
        is_default: Boolean(activeEnv.isDefault),
        base_url: draftBaseUrl,
        variables: draftVars.map((v) => ({
          key: v.key,
          type: variableDraftType(v),
          value: variableDraftType(v) === 'secret' ? '***' : v.value,
        })),
        accounts: draftAccounts,
        websocket: draftWebsocket,
        mqtt: draftMqtt,
        ...(scope === 'api'
          ? {
              auth: {
                type: draftAuthType,
                ...(draftAuthType === 'api_key' ? { headerName: draftAuthHeaderName || 'X-API-Key' } : {}),
                ...(draftAuthType === 'bearer' || draftAuthType === 'api_key' ? { tokenRef: draftAuthTokenRef } : {}),
                ...(draftAuthType === 'login_fixture' ? { fixtureId: draftAuthFixtureId || null } : {}),
              },
              defaultDbConnectionId: draftDefaultDbId || null,
            }
          : {}),
      }
      const previewJson = JSON.stringify(previewPayload, null, 2)
      const refreshDetail = (): void => {
        list.reload()
        loadIntoDraft(activeEnv)
      }
      const updateVar = (idx: number, patch: Partial<EnvVarDraft>): void => {
        setDraftVars((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)))
        setDirty(true)
      }
      const updateAccount = (idx: number, patch: Partial<EnvAccountDraft>): void => {
        setDraftAccounts((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)))
        setDirty(true)
      }
      const detailTabs: Array<{ id: EnvDetailTab; label: string }> = [
        { id: 'variables', label: `环境变量 (${draftVars.length})` },
        { id: 'accounts', label: `账号与角色 (${draftAccounts.length})` },
        { id: 'websocket', label: 'WebSocket 连接' },
        { id: 'mqtt', label: 'MQTT 连接' },
        { id: 'preview', label: '配置预览' },
      ]
      const renderVariablesTab = (): JSX.Element =>
        h(
          'div',
          { className: 'tp-flex-col tp-gap-2' },
          h(
            'div',
            { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
            h('strong', { className: 'tp-text-base' }, `环境变量 ${draftVars.length}`),
            h(
              'div',
              { className: 'tp-row tp-items-center' },
              h('input', {
                className: 'tp-input',
                placeholder: '搜索变量名',
                value: varSearch,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setVarSearch(e.target.value),
                style: { width: 200 },
              }),
              h(
                Button,
                {
                  size: 'sm',
                  onClick: () => {
                    setDraftVars((prev) => [...prev, { key: '', value: '', secret: false, type: 'text' }])
                    setDirty(true)
                  },
                },
                '添加变量',
              ),
            ),
          ),
          shownVars.length === 0
            ? h(Empty, {
                text: draftVars.length === 0 ? '暂无环境变量，点击右上角「添加变量」新增。' : '没有匹配的变量名',
              })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'api-environment-vars',
                  narrowMode: 'table',
                  columns: [
                    { label: '变量名', width: '26%', align: 'left' },
                    { label: '类型', width: '14%', align: 'center', compact: true },
                    { label: '变量值', width: '42%', align: 'left' },
                    { label: '操作', width: '18%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  shownVars.map(({ v, idx }) => {
                    const varType = variableDraftType(v)
                    return h(
                      'tr',
                      { key: idx },
                      h(
                        'td',
                        null,
                        h('input', {
                          className: `tp-input${detailErrors[`var_${idx}`] ? ' tp-input-err' : ''} tp-w-full`,
                          value: v.key,
                          placeholder: '例如 username',
                          'aria-label': `变量名 ${idx + 1}`,
                          style: { boxSizing: 'border-box' },
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                            updateVar(idx, { key: e.target.value })
                            setDetailErrors((prev) => ({ ...prev, [`var_${idx}`]: '' }))
                          },
                        }),
                        detailErrors[`var_${idx}`]
                          ? h('div', { className: 'tp-field-err' }, detailErrors[`var_${idx}`])
                          : null,
                      ),
                      h(
                        'td',
                        null,
                        h(
                          Select,
                          {
                            value: varType,
                            'aria-label': `变量类型 ${idx + 1}`,
                            onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                              const next = e.target.value as EnvVariableType
                              setDraftVars((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        type: next,
                                        secret: next === 'secret',
                                        value:
                                          next === 'secret' && row.type !== 'secret'
                                            ? ''
                                            : next === 'boolean' && row.type !== 'boolean'
                                              ? row.value.trim() === 'false'
                                                ? 'false'
                                                : 'true'
                                              : row.value,
                                      }
                                    : row,
                                ),
                              )
                              setDirty(true)
                            },
                          },
                          h('option', { value: 'text' }, '文本'),
                          h('option', { value: 'number' }, '数字'),
                          h('option', { value: 'boolean' }, '布尔'),
                          h('option', { value: 'secret' }, '密钥'),
                        ),
                      ),
                      h(
                        'td',
                        null,
                        varType === 'secret' && v.masked && !secretEditing[idx]
                          ? h(
                              'div',
                              { className: 'tp-flex-row tp-gap-1 tp-flex-wrap' },
                              h(
                                'span',
                                {
                                  className: 'tp-pill tp-pill-green',
                                  title: '密钥值仅保存于 DSH 凭据，界面不显示任何字符',
                                },
                                '已配置',
                              ),
                              h(
                                Button,
                                {
                                  size: 'sm',
                                  onClick: () => {
                                    setSecretEditing((prev) => ({ ...prev, [idx]: true }))
                                    updateVar(idx, { value: '' })
                                    setDetailErrors((prev) => ({ ...prev, [`val_${idx}`]: '' }))
                                  },
                                },
                                '重置',
                              ),
                            )
                          : varType === 'boolean'
                            ? h(
                                Select,
                                {
                                  value: v.value || 'true',
                                  'aria-label': `变量值 ${idx + 1}`,
                                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                                    updateVar(idx, { value: e.target.value })
                                    setDetailErrors((prev) => ({ ...prev, [`val_${idx}`]: '' }))
                                  },
                                },
                                h('option', { value: 'true' }, 'true'),
                                h('option', { value: 'false' }, 'false'),
                              )
                            : h(
                                'div',
                                { className: 'tp-flex-row tp-gap-1 tp-flex-wrap' },
                                h('input', {
                                  ref: (node: HTMLInputElement | null) => {
                                    if (node) valueInputRefs.current[v.key.trim()] = node
                                  },
                                  'data-var-value-for': v.key.trim() || undefined,
                                  'aria-label': `变量值 ${idx + 1}`,
                                  className: `tp-input${detailErrors[`val_${idx}`] ? ' tp-input-err' : ''} tp-field-flex`,
                                  type: varType === 'secret' ? 'password' : 'text',
                                  inputMode: varType === 'number' ? 'decimal' : undefined,
                                  value: v.value,
                                  placeholder:
                                    varType === 'secret'
                                      ? v.masked
                                        ? '输入新密钥值，留空则保持不变'
                                        : '输入密钥值（仅存 DSH 凭据）'
                                      : varType === 'number'
                                        ? '输入数字，例如 100'
                                        : '输入变量值',
                                  autoComplete: varType === 'secret' ? 'new-password' : 'off',
                                  style: { minWidth: 110, boxSizing: 'border-box' },
                                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                                    updateVar(idx, { value: e.target.value })
                                    setDetailErrors((prev) => ({ ...prev, [`val_${idx}`]: '' }))
                                  },
                                }),
                                varType === 'secret' && v.masked
                                  ? h(
                                      Button,
                                      {
                                        size: 'sm',
                                        onClick: () => {
                                          setSecretEditing((prev) => ({ ...prev, [idx]: false }))
                                          updateVar(idx, { value: '' })
                                        },
                                      },
                                      '取消重置',
                                    )
                                  : null,
                              ),
                        detailErrors[`val_${idx}`]
                          ? h('div', { className: 'tp-field-err' }, detailErrors[`val_${idx}`])
                          : null,
                      ),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-flex-row tp-gap-1 tp-flex-wrap' },
                          h(
                            Button,
                            {
                              size: 'sm',
                              onClick: () => {
                                void copyVarRef(v.key)
                              },
                            },
                            '复制变量引用',
                          ),
                          h(
                            Button,
                            {
                              size: 'sm',
                              onClick: () => {
                                setDraftVars((prev) => prev.filter((_, i) => i !== idx))
                                setDirty(true)
                              },
                            },
                            '移除变量',
                          ),
                        ),
                      ),
                    )
                  }),
                ),
              ),
          h(
            'div',
            { className: 'tp-hint' },
            '使用 ${变量名} 引用当前环境变量（兼容 {{变量名}}）；密钥仅存 DSH 凭据并自动脱敏。',
          ),
        )

      const renderAccountsTab = (): JSX.Element =>
        h(
          'div',
          { className: 'tp-flex-col tp-gap-2' },
          h(
            'div',
            { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
            h('strong', { className: 'tp-text-base' }, '账号与角色'),
            h(
              Button,
              {
                size: 'sm',
                onClick: () => {
                  setDraftAccounts((prev) => [
                    ...prev,
                    { role: '', username: '', passwordVariable: '', tokenVariable: '', note: '' },
                  ])
                  setDirty(true)
                },
              },
              '添加账号',
            ),
          ),
          h(
            'div',
            { className: 'tp-hint' },
            '仅保存测试账号角色与密钥变量引用，不保存密码明文；密码/令牌引用必须指向当前环境的密钥变量。',
          ),
          draftAccounts.length === 0
            ? h(Empty, { text: '暂无账号与角色配置，点击右上角「添加账号」新增。' })
            : h(
                'div',
                { className: 'tp-env-account-list' },
                draftAccounts.map((account, index) =>
                  h(
                    'div',
                    { key: index, className: 'tp-env-account-card' },
                    h(
                      'div',
                      { className: 'tp-env-account-grid' },
                      h(
                        Field,
                        { label: '角色' },
                        h('input', {
                          className: `tp-input${detailErrors[`acc_role_${index}`] ? ' tp-input-err' : ''}`,
                          value: account.role,
                          'aria-label': `账号角色 ${index + 1}`,
                          placeholder: '例如 管理员 / 普通用户',
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                            updateAccount(index, { role: e.target.value }),
                        }),
                        detailErrors[`acc_role_${index}`]
                          ? h('div', { className: 'tp-field-err' }, detailErrors[`acc_role_${index}`])
                          : null,
                      ),
                      h(
                        Field,
                        { label: '用户名' },
                        h('input', {
                          className: `tp-input${detailErrors[`acc_user_${index}`] ? ' tp-input-err' : ''}`,
                          value: account.username,
                          'aria-label': `账号用户名 ${index + 1}`,
                          placeholder: '例如 user01',
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                            updateAccount(index, { username: e.target.value }),
                        }),
                        detailErrors[`acc_user_${index}`]
                          ? h('div', { className: 'tp-field-err' }, detailErrors[`acc_user_${index}`])
                          : null,
                      ),
                      h(
                        Field,
                        { label: '密码变量' },
                        h(
                          Select,
                          {
                            'aria-label': `密码变量引用 ${index + 1}`,
                            value: account.passwordVariable,
                            onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                              updateAccount(index, { passwordVariable: e.target.value }),
                          },
                          h('option', { value: '' }, '不绑定密码变量'),
                          ...secretOptions.map((key) => h('option', { key, value: key }, key)),
                        ),
                        detailErrors[`acc_passwordVariable_${index}`]
                          ? h('div', { className: 'tp-field-err' }, detailErrors[`acc_passwordVariable_${index}`])
                          : null,
                      ),
                      h(
                        Field,
                        { label: '令牌变量' },
                        h(
                          Select,
                          {
                            'aria-label': `令牌变量引用 ${index + 1}`,
                            value: account.tokenVariable,
                            onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                              updateAccount(index, { tokenVariable: e.target.value }),
                          },
                          h('option', { value: '' }, '不绑定令牌变量'),
                          ...secretOptions.map((key) => h('option', { key, value: key }, key)),
                        ),
                        detailErrors[`acc_tokenVariable_${index}`]
                          ? h('div', { className: 'tp-field-err' }, detailErrors[`acc_tokenVariable_${index}`])
                          : null,
                      ),
                      h(
                        Field,
                        { label: '备注' },
                        h('input', {
                          className: 'tp-input',
                          value: account.note,
                          'aria-label': `账号备注 ${index + 1}`,
                          placeholder: '可选，例如 仅只读账号',
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                            updateAccount(index, { note: e.target.value }),
                        }),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-row tp-flex-end' },
                      h(
                        Button,
                        {
                          size: 'sm',
                          variant: 'danger',
                          onClick: () => {
                            setDraftAccounts((prev) => prev.filter((_, i) => i !== index))
                            setDirty(true)
                          },
                        },
                        '移除账号',
                      ),
                    ),
                  ),
                ),
              ),
        )

      const renderWebsocketTab = (): JSX.Element =>
        h(
          'div',
          { className: 'tp-flex-col tp-gap-3' },
          h('strong', { className: 'tp-text-base' }, 'WebSocket 连接配置'),
          h(
            'div',
            { className: 'tp-hint' },
            '供 WebSocket 协议接口与节点流步骤复用默认连接参数；地址仅允许白名单或回环地址。',
          ),
          h(
            'div',
            { className: 'tp-env-account-grid' },
            h(
              Field,
              { label: 'WebSocket 地址（可选）' },
              h('input', {
                className: `tp-input${detailErrors.wsUrl ? ' tp-input-err' : ''}`,
                value: draftWebsocket.url,
                'aria-label': 'WebSocket 地址',
                placeholder: 'wss://example.com/ws',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  setDraftWebsocket((prev) => ({ ...prev, url: e.target.value }))
                  setDirty(true)
                  setDetailErrors((prev) => ({ ...prev, wsUrl: '' }))
                },
              }),
              detailErrors.wsUrl ? h('div', { className: 'tp-field-err' }, detailErrors.wsUrl) : null,
            ),
            h(
              Field,
              { label: '子协议 Subprotocol（可选）' },
              h('input', {
                className: 'tp-input',
                value: draftWebsocket.subprotocol,
                'aria-label': 'WebSocket 子协议',
                placeholder: '例如 json',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  setDraftWebsocket((prev) => ({ ...prev, subprotocol: e.target.value }))
                  setDirty(true)
                },
              }),
            ),
            h(
              Field,
              { label: '连接超时（毫秒）' },
              h('input', {
                className: `tp-input${detailErrors.wsTimeout ? ' tp-input-err' : ''}`,
                type: 'number',
                min: 100,
                max: 120000,
                value: draftWebsocket.connectTimeoutMs,
                'aria-label': 'WebSocket 连接超时',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  setDraftWebsocket((prev) => ({ ...prev, connectTimeoutMs: Number(e.target.value) }))
                  setDirty(true)
                  setDetailErrors((prev) => ({ ...prev, wsTimeout: '' }))
                },
              }),
              detailErrors.wsTimeout ? h('div', { className: 'tp-field-err' }, detailErrors.wsTimeout) : null,
            ),
            h(
              Field,
              { label: '断线重连次数（0–10）' },
              h('input', {
                className: `tp-input${detailErrors.wsReconnect ? ' tp-input-err' : ''}`,
                type: 'number',
                min: 0,
                max: 10,
                value: draftWebsocket.reconnect,
                'aria-label': 'WebSocket 重连次数',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  setDraftWebsocket((prev) => ({ ...prev, reconnect: Number(e.target.value) }))
                  setDirty(true)
                  setDetailErrors((prev) => ({ ...prev, wsReconnect: '' }))
                },
              }),
              detailErrors.wsReconnect ? h('div', { className: 'tp-field-err' }, detailErrors.wsReconnect) : null,
            ),
          ),
        )

      const renderMqttTab = (): JSX.Element =>
        h(
          'div',
          { className: 'tp-flex-col tp-gap-3' },
          h('strong', { className: 'tp-text-base' }, 'MQTT 连接配置'),
          h('div', { className: 'tp-hint' }, '供 MQTT 协议接口与节点流步骤复用 Broker 连接参数。'),
          h(
            'div',
            { className: 'tp-env-account-grid' },
            h(
              Field,
              { label: 'Broker 地址（可选）' },
              h('input', {
                className: `tp-input${detailErrors.mqttUrl ? ' tp-input-err' : ''}`,
                value: draftMqtt.brokerUrl,
                'aria-label': 'MQTT Broker 地址',
                placeholder: 'mqtt://127.0.0.1:1883 或 wss://broker.example.com/mqtt',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  setDraftMqtt((prev) => ({ ...prev, brokerUrl: e.target.value }))
                  setDirty(true)
                  setDetailErrors((prev) => ({ ...prev, mqttUrl: '' }))
                },
              }),
              detailErrors.mqttUrl ? h('div', { className: 'tp-field-err' }, detailErrors.mqttUrl) : null,
            ),
            h(
              Field,
              { label: 'Client ID 前缀（可选）' },
              h('input', {
                className: 'tp-input',
                value: draftMqtt.clientIdPrefix,
                'aria-label': 'MQTT Client ID 前缀',
                placeholder: '例如 tp-e2e',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  setDraftMqtt((prev) => ({ ...prev, clientIdPrefix: e.target.value }))
                  setDirty(true)
                },
              }),
            ),
            h(
              Field,
              { label: 'Keepalive（秒，0–3600）' },
              h('input', {
                className: `tp-input${detailErrors.mqttKeepalive ? ' tp-input-err' : ''}`,
                type: 'number',
                min: 0,
                max: 3600,
                value: draftMqtt.keepaliveSec,
                'aria-label': 'MQTT Keepalive',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  setDraftMqtt((prev) => ({ ...prev, keepaliveSec: Number(e.target.value) }))
                  setDirty(true)
                  setDetailErrors((prev) => ({ ...prev, mqttKeepalive: '' }))
                },
              }),
              detailErrors.mqttKeepalive ? h('div', { className: 'tp-field-err' }, detailErrors.mqttKeepalive) : null,
            ),
            h(
              Field,
              { label: 'QoS' },
              h(
                Select,
                {
                  'aria-label': 'MQTT QoS',
                  value: String(draftMqtt.qos),
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                    setDraftMqtt((prev) => ({ ...prev, qos: Number(e.target.value) as 0 | 1 | 2 }))
                    setDirty(true)
                  },
                },
                h('option', { value: '0' }, '0 - 最多一次'),
                h('option', { value: '1' }, '1 - 至少一次'),
                h('option', { value: '2' }, '2 - 恰好一次'),
              ),
            ),
          ),
          h(
            'label',
            { className: 'tp-row tp-items-center tp-gap-2 tp-hint' },
            h('input', {
              type: 'checkbox',
              checked: draftMqtt.cleanSession,
              'aria-label': 'MQTT Clean Session',
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                setDraftMqtt((prev) => ({ ...prev, cleanSession: e.target.checked }))
                setDirty(true)
              },
            }),
            'Clean Session（清理会话）',
          ),
        )

      const renderPreviewTab = (): JSX.Element =>
        h(
          'div',
          { className: 'tp-flex-col tp-gap-3' },
          scope === 'api'
            ? h(
                'div',
                { className: 'tp-stack tp-gap-3' },
                h('strong', null, '统一鉴权与默认只读数据库连接'),
                h(
                  'div',
                  { className: 'tp-row tp-gap-3 tp-flex-wrap' },
                  h(
                    Field,
                    { label: '统一鉴权方式' },
                    h(
                      Select,
                      {
                        className: 'tp-select',
                        value: draftAuthType,
                        'aria-label': '统一鉴权方式',
                        onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                          setDraftAuthType(e.target.value as 'none' | 'bearer' | 'api_key' | 'login_fixture')
                          setDirty(true)
                        },
                      },
                      h('option', { value: 'none' }, '不启用统一鉴权'),
                      h('option', { value: 'bearer' }, 'Bearer Token（Authorization 头）'),
                      h('option', { value: 'api_key' }, 'API Key（自定义请求头）'),
                      h('option', { value: 'login_fixture' }, '前置登录夹具（提取登录态）'),
                    ),
                  ),
                  draftAuthType === 'api_key'
                    ? h(
                        Field,
                        { label: '鉴权请求头名称' },
                        h('input', {
                          className: 'tp-input',
                          value: draftAuthHeaderName,
                          placeholder: 'X-API-Key',
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                            setDraftAuthHeaderName(e.target.value)
                            setDirty(true)
                          },
                        }),
                      )
                    : null,
                  draftAuthType === 'bearer' || draftAuthType === 'api_key'
                    ? h(
                        Field,
                        { label: '令牌变量引用（推荐填写密钥变量名）' },
                        h('input', {
                          className: 'tp-input',
                          value: draftAuthTokenRef,
                          'aria-label': '统一鉴权令牌变量引用',
                          placeholder: '例如 apiToken 或 ${apiToken}',
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                            setDraftAuthTokenRef(e.target.value)
                            setDirty(true)
                          },
                        }),
                      )
                    : null,
                  draftAuthType === 'login_fixture'
                    ? h(
                        Field,
                        { label: '前置登录夹具' },
                        h(
                          Select,
                          {
                            className: 'tp-select',
                            value: draftAuthFixtureId,
                            onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                              setDraftAuthFixtureId(e.target.value)
                              setDirty(true)
                            },
                          },
                          h('option', { value: '' }, '选择登录夹具…'),
                          ...(fixturesLoad.data?.items ?? []).map((f) =>
                            h('option', { key: f.id, value: f.id }, `${f.id} · ${f.name}`),
                          ),
                        ),
                      )
                    : null,
                  h(
                    Field,
                    { label: '默认只读数据库连接（供节点流 DB 断言复用）' },
                    h(
                      Select,
                      {
                        className: 'tp-select',
                        value: draftDefaultDbId,
                        'aria-label': '默认只读数据库连接',
                        onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                          setDraftDefaultDbId(e.target.value)
                          setDirty(true)
                        },
                      },
                      h('option', { value: '' }, '不绑定默认数据库连接'),
                      ...(dbConns.data?.items ?? []).map((c) =>
                        h(
                          'option',
                          { key: c.id, value: c.id },
                          `${c.id} · ${c.name}（${c.kind}${c.envTag ? '/' + c.envTag : ''}）`,
                        ),
                      ),
                    ),
                  ),
                ),
              )
            : null,
          h(
            'div',
            { className: 'tp-row tp-flex-between tp-items-center tp-flex-wrap tp-gap-2' },
            h('strong', { className: 'tp-text-base' }, '环境配置 JSON 预览'),
            h(
              Button,
              {
                size: 'sm',
                onClick: () => {
                  void copyText(previewJson).then((ok) =>
                    setNotice(ok ? '环境配置 JSON 已复制（密钥已脱敏）' : '复制失败，请手动复制配置 JSON'),
                  )
                },
              },
              '复制配置 JSON',
            ),
          ),
          h('div', { className: 'tp-hint' }, '密钥变量值仅显示 ***，不包含 DSH 凭据明文。'),
          h('pre', { className: 'tp-code tp-env-preview-json' }, previewJson),
        )

      return h(
        'div',
        { className: 'tp-stack tp-gap-4' },
        h(ErrorBanner, { error: list.error ?? error }),
        notice ? h('div', { className: 'tp-success' }, notice) : null,
        h(
          'div',
          null,
          h(
            Button,
            {
              size: 'sm',
              onClick: () => {
                setSelectedId(null)
                setDirty(false)
              },
            },
            '返回环境列表',
          ),
        ),
        h(
          'div',
          { className: 'tp-panel tp-flex-col', style: { padding: '20px 22px', gap: 18 } },
          h(
            'div',
            { className: 'tp-row tp-flex-between tp-items-start tp-flex-wrap' },
            h(
              'div',
              { className: 'tp-flex-col tp-gap-1' },
              editingName
                ? h(
                    'div',
                    { className: 'tp-row tp-items-center' },
                    h('input', {
                      className: `tp-input${detailErrors.name ? ' tp-input-err' : ''}`,
                      value: draftName,
                      'aria-label': '环境名称',
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                        setDraftName(e.target.value)
                        setDirty(true)
                        setDetailErrors((prev) => ({ ...prev, name: '' }))
                      },
                      style: { width: 240 },
                    }),
                    h(Button, { size: 'sm', onClick: () => setEditingName(false) }, '完成'),
                  )
                : h(
                    'div',
                    { className: 'tp-row tp-items-center tp-gap-2 tp-flex-wrap' },
                    h('h2', { className: 'tp-m-0 tp-fw-600', style: { fontSize: 'var(--tp-fs-lg)' } }, draftName),
                    h(
                      'span',
                      { className: `tp-pill ${activeEnv.isDefault ? 'tp-pill-green' : 'tp-pill-gray'}` },
                      activeEnv.isDefault ? '默认环境' : '自定义环境',
                    ),
                    h(Button, { size: 'sm', onClick: () => setEditingName(true) }, '编辑名称'),
                  ),
              detailErrors.name ? h('div', { className: 'tp-field-err' }, detailErrors.name) : null,
              h(
                'div',
                { className: 'tp-hint' },
                `引用标识 ${activeEnv.id} · 环境类型 ${activeEnv.isDefault ? '默认环境' : '自定义环境'} · 更新于 ${nowText(activeEnv.updatedAt)}`,
              ),
            ),
            h(
              'div',
              { className: 'tp-row tp-flex-wrap' },
              h(Button, { size: 'sm', onClick: refreshDetail }, '重新读取'),
              h(
                Button,
                {
                  size: 'sm',
                  disabled: busy,
                  onClick: () => {
                    void cloneEnv()
                  },
                },
                '复制环境',
              ),
              activeEnv.isDefault
                ? null
                : h(
                    Button,
                    {
                      size: 'sm',
                      disabled: busy,
                      onClick: () => {
                        void makeDefaultEnv(activeEnv)
                      },
                    },
                    '设为默认',
                  ),
              h(
                Button,
                {
                  size: 'sm',
                  variant: 'danger',
                  disabled: busy || activeEnv.isDefault,
                  title: activeEnv.isDefault ? '默认环境不可删除，请先切换默认环境' : undefined,
                  onClick: () => {
                    void deleteEnv(activeEnv)
                  },
                },
                '删除环境',
              ),
            ),
          ),
          h(
            'div',
            { className: 'tp-flex-col', style: { paddingTop: 4, borderTop: '.5px solid var(--tp-border-1)' } },
            h('strong', { className: 'tp-text-base' }, '连接设置'),
            h(
              'div',
              { className: 'tp-field' },
              h('label', null, '请求基础地址 base_url'),
              h('input', {
                className: `tp-input${detailErrors.baseUrl ? ' tp-input-err' : ''}`,
                value: draftBaseUrl,
                'aria-label': '请求基础地址 base_url',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  setDraftBaseUrl(e.target.value)
                  setDirty(true)
                  setDetailErrors((prev) => ({ ...prev, baseUrl: '' }))
                },
                placeholder: '例如 http://127.0.0.1:4173 或 https://api.example.com',
              }),
              detailErrors.baseUrl ? h('div', { className: 'tp-field-err' }, detailErrors.baseUrl) : null,
            ),
          ),
          h(
            'div',
            { className: 'tp-env-tabs', role: 'tablist', 'aria-label': '环境详情页签' },
            detailTabs.map((tab) =>
              h(
                'button',
                {
                  key: tab.id,
                  type: 'button',
                  role: 'tab',
                  'aria-selected': detailTab === tab.id,
                  className: `tp-env-tab${detailTab === tab.id ? ' is-active' : ''}`,
                  onClick: () => setDetailTab(tab.id),
                },
                tab.label,
              ),
            ),
          ),
          detailTab === 'variables'
            ? renderVariablesTab()
            : detailTab === 'accounts'
              ? renderAccountsTab()
              : detailTab === 'websocket'
                ? renderWebsocketTab()
                : detailTab === 'mqtt'
                  ? renderMqttTab()
                  : renderPreviewTab(),
          h(
            'div',
            { className: 'tp-flex-between tp-divider-top' },
            h('span', { className: 'tp-hint' }, dirty ? '有未保存的修改' : '当前配置已同步'),
            h(
              'div',
              { className: 'tp-row' },
              h(Button, { disabled: !dirty || busy, onClick: () => loadIntoDraft(activeEnv) }, '撤销修改'),
              h(
                Button,
                {
                  variant: 'primary',
                  disabled: busy,
                  onClick: () => {
                    void saveDetail()
                  },
                },
                busy ? '保存中…' : '保存配置',
              ),
            ),
          ),
        ),
      )
    }

    return h(
      'div',
      { className: 'tp-stack tp-gap-3' },
      h(ErrorBanner, { error: list.error ?? error }),
      notice ? h('div', { className: 'tp-success' }, notice) : null,
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'h3',
            null,
            `测试环境（${filteredEnvs.length}${filteredEnvs.length !== items.length ? `/${items.length}` : ''}）`,
          ),
          h(
            'div',
            { className: 'tp-row' },
            h(Button, { size: 'sm', onClick: () => list.reload() }, '刷新'),
            h(
              Button,
              {
                size: 'sm',
                variant: 'primary',
                onClick: () => {
                  setCreateErrors({})
                  setNewName('')
                  setNewBaseUrl('')
                  setNewIsDefault(defaultCount === 0)
                  setCreateOpen(true)
                },
              },
              '新建环境',
            ),
          ),
        ),
        h(
          'div',
          { className: 'tp-env-list-tabs', role: 'tablist', 'aria-label': '环境范围筛选' },
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': listFilter === 'all',
              className: `tp-env-tab${listFilter === 'all' ? ' is-active' : ''}`,
              onClick: () => setListFilter('all'),
            },
            `全部 (${items.length})`,
          ),
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': listFilter === 'default',
              className: `tp-env-tab${listFilter === 'default' ? ' is-active' : ''}`,
              onClick: () => setListFilter('default'),
            },
            `默认环境 (${defaultCount})`,
          ),
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': listFilter === 'custom',
              className: `tp-env-tab${listFilter === 'custom' ? ' is-active' : ''}`,
              onClick: () => setListFilter('custom'),
            },
            `自定义环境 (${customCount})`,
          ),
        ),
        h(
          FilterBar,
          { activeCount: envQuery ? 1 : 0, onReset: () => setEnvQuery('') },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: envQuery,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEnvQuery(e.target.value),
            placeholder: '搜索环境名称、编号或 base_url…',
            'aria-label': '搜索测试环境',
          }),
        ),
        items.length === 0
          ? h(Empty, { text: '暂无测试环境', hint: '点击右上角「新建环境」配置请求基础地址 base_url 与变量。' })
          : filteredEnvs.length === 0
            ? h(Empty, { text: '暂无匹配的测试环境', hint: '请调整搜索词或环境范围筛选。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'api-environments-list',
                  columns: [
                    { label: '环境名称', width: '18%', align: 'left', narrow: 'primary' },
                    { label: '类型', width: '10%', align: 'center', compact: true },
                    { label: '请求基础地址 base_url', width: '24%', align: 'left', narrow: 'secondary' },
                    { label: '变量数', width: '8%', align: 'center', compact: true, narrow: 'hidden' },
                    { label: '账号数', width: '8%', align: 'center', compact: true, narrow: 'hidden' },
                    {
                      label: '更新时间',
                      width: '13%',
                      align: 'right',
                      optional: true,
                      compact: true,
                      narrow: 'hidden',
                    },
                    { label: '操作', width: '19%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedEnvs.items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-env-name-row' },
                          h('strong', { className: 'tp-env-name', title: item.name }, item.name),
                        ),
                        h('div', { className: 'tp-mono tp-text-sm tp-env-id' }, item.id),
                      ),
                      h(
                        'td',
                        null,
                        h(
                          'span',
                          { className: `tp-pill ${item.isDefault ? 'tp-pill-green' : 'tp-pill-gray'}` },
                          item.isDefault ? '默认环境' : '自定义环境',
                        ),
                      ),
                      h('td', { className: 'tp-mono' }, item.baseUrl),
                      h('td', { className: 'tp-hint' }, `${item.variables.length} 个`),
                      h('td', { className: 'tp-hint' }, `${item.accounts?.length ?? 0} 个`),
                      h('td', { className: 'tp-hint' }, nowText(item.updatedAt)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [{ label: '配置环境', onClick: () => openEnvDetail(item) }],
                          overflow: [
                            {
                              label: '设为默认',
                              disabled: Boolean(item.isDefault),
                              onClick: () => {
                                void makeDefaultEnv(item)
                              },
                            },
                            {
                              label: '删除',
                              danger: true,
                              disabled: Boolean(item.isDefault),
                              title: item.isDefault ? '默认环境不可删除，请先切换默认环境' : undefined,
                              onClick: () => {
                                void deleteEnv(item)
                              },
                            },
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
        h(Pager, { page: pagedEnvs.page, total: filteredEnvs.length, onPage: pagedEnvs.setPage }),
      ),
      createOpen
        ? h(
            Modal,
            {
              title: '新建测试环境',
              description: '创建后可在详情页维护连接设置、环境变量、账号与角色、WebSocket/MQTT 配置。',
              onClose: () => setCreateOpen(false),
              footer: h(
                'div',
                { className: 'tp-flex-row tp-flex-end' },
                h(Button, { onClick: () => setCreateOpen(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: busy,
                    onClick: () => {
                      void createEnv()
                    },
                  },
                  busy ? '保存中…' : '保存',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack tp-gap-3' },
              h(
                'div',
                { className: 'tp-field' },
                h('label', null, '环境名称'),
                h('input', {
                  className: `tp-input${createErrors.name ? ' tp-input-err' : ''}`,
                  value: newName,
                  'aria-label': '新建环境名称',
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                    setNewName(e.target.value)
                    setCreateErrors((p) => ({ ...p, name: '' }))
                  },
                  placeholder: '例如：线上测试环境 / 本地测试服务',
                }),
                createErrors.name ? h('div', { className: 'tp-field-err' }, createErrors.name) : null,
              ),
              h(
                'div',
                { className: 'tp-field' },
                h('label', null, '请求基础地址 base_url'),
                h('input', {
                  className: `tp-input${createErrors.baseUrl ? ' tp-input-err' : ''}`,
                  value: newBaseUrl,
                  'aria-label': '新建环境基础地址',
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                    setNewBaseUrl(e.target.value)
                    setCreateErrors((p) => ({ ...p, baseUrl: '' }))
                  },
                  placeholder: 'http://127.0.0.1:4173',
                }),
                createErrors.baseUrl ? h('div', { className: 'tp-field-err' }, createErrors.baseUrl) : null,
              ),
              h(
                'label',
                { className: 'tp-row tp-items-center tp-gap-2' },
                h('input', {
                  type: 'checkbox',
                  checked: newIsDefault,
                  'aria-label': '创建为默认环境',
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setNewIsDefault(e.target.checked),
                }),
                h('span', null, '设为该模块的默认环境'),
              ),
              h('div', { className: 'tp-hint' }, '同一模块仅保留一个默认环境；设为默认后可在全部/默认/自定义中筛选。'),
            ),
          )
        : null,
    )
  }

  return { EnvironmentsTab }
}
