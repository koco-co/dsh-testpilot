/**
 * 测试环境视图：环境列表、结构化变量编辑与密钥凭据。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { checkNetworkTargetUrl } from '../../../shared/target-url.js'
import type { EnvItem } from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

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

  interface EnvVarDraft {
    key: string
    value: string
    secret: boolean
    masked?: string
  }

  /** 测试环境（复刻视频布局）：环境列表 + 结构化详情编辑器（base_url / 变量表 / 密钥凭据 / JSON 预览）。 */
  function EnvironmentsTab(props: { scope?: 'api' | 'web' | 'perf' }): JSX.Element {
    const scope = props?.scope ?? 'api'
    const list = useLoad<{ items: EnvItem[] }>(() => call(`/tp/api/environments?scope=${scope}`), [scope])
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
    const [draftAuthType, setDraftAuthType] = useState<'none' | 'bearer' | 'api_key' | 'login_fixture'>('none')
    const [draftAuthHeaderName, setDraftAuthHeaderName] = useState('X-API-Key')
    const [draftAuthTokenRef, setDraftAuthTokenRef] = useState('')
    const [draftAuthFixtureId, setDraftAuthFixtureId] = useState('')
    const [draftDefaultDbId, setDraftDefaultDbId] = useState('')
    const [varSearch, setVarSearch] = useState('')
    const [showJson, setShowJson] = useState(false)
    /** 已配置密钥默认只展示胶囊，点「重置」后才允许录入新值。 */
    const [secretEditing, setSecretEditing] = useState<Record<number, boolean>>({})
    const [dirty, setDirty] = useState(false)
    const [detailErrors, setDetailErrors] = useState<Record<string, string>>({})

    const [createOpen, setCreateOpen] = useState(false)
    const [newName, setNewName] = useState('')
    const [newBaseUrl, setNewBaseUrl] = useState('')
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
    const filteredEnvs = items.filter(
      (item) => !envKw || `${item.id} ${item.name} ${item.baseUrl}`.toLowerCase().includes(envKw),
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
          masked: v.masked ?? undefined,
        })),
      )
      const extEnv = env as EnvItem & {
        authConfig?: {
          type?: 'none' | 'bearer' | 'api_key' | 'login_fixture'
          headerName?: string
          tokenRef?: string
          fixtureId?: string | null
        }
        defaultDbConnectionId?: string | null
      }
      setDraftAuthType(extEnv.authConfig?.type ?? 'none')
      setDraftAuthHeaderName(extEnv.authConfig?.headerName || 'X-API-Key')
      setDraftAuthTokenRef(extEnv.authConfig?.tokenRef ?? '')
      setDraftAuthFixtureId(extEnv.authConfig?.fixtureId ?? '')
      setDraftDefaultDbId(extEnv.defaultDbConnectionId ?? '')
      setEditingName(false)
      setDirty(false)
      setDetailErrors({})
      setSecretEditing({})
      setError(null)
    }

    /** 复制 {{变量名}} 引用，不暴露变量值本身。 */
    const copyVarRef = async (key: string): Promise<void> => {
      const reference = `{{${key.trim()}}}`
      if (await copyText(reference)) {
        setNotice(`已复制变量引用 ${reference}`)
      } else {
        setNotice(`变量引用为 ${reference}，请手动复制`)
      }
    }

    const openEnvDetail = (env: EnvItem): void => {
      setSelectedId(env.id)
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
        if (!target.variables.some((v) => v.key.trim() === varKey)) {
          setDraftVars((prev) => [...prev, { key: varKey, value: '', secret: false }])
          setDirty(true)
        }
        setPendingFocusVarKey(varKey)
        showToast.info(`已打开环境「${target.name}」并预填变量 {{${varKey}}}，填写值后点击保存`)
      } else {
        setCreateOpen(true)
        showToast.info(`请先创建环境，再添加变量 {{${varKey}}}`)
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
      const baseUrlCheck = checkNetworkTargetUrl(newBaseUrl)
      if (!baseUrlCheck.ok) errs.baseUrl = baseUrlCheck.message
      setCreateErrors(errs)
      if (Object.keys(errs).length > 0) return
      setBusy(true)
      setError(null)
      try {
        const data = await call('/tp/api/environments', {
          method: 'POST',
          body: JSON.stringify({ scope, name: newName.trim(), baseUrl: newBaseUrl.trim(), variables: [] }),
        })
        setCreateOpen(false)
        setNewName('')
        setNewBaseUrl('')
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
      const baseUrlCheck = checkNetworkTargetUrl(draftBaseUrl)
      if (!baseUrlCheck.ok) errs.baseUrl = baseUrlCheck.message
      for (let i = 0; i < draftVars.length; i += 1) {
        const v = draftVars[i]
        if (!v.key.trim()) errs[`var_${i}`] = '变量名不能为空'
        else if (v.secret && !v.value && !v.masked) errs[`val_${i}`] = '新建密钥变量需要填写值'
      }
      setDetailErrors(errs)
      if (Object.keys(errs).length > 0) return
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        const payloadVars = draftVars.map((v) => ({ key: v.key.trim(), value: v.value, secret: v.secret }))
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
          .filter((v) => !v.secret)
          .map((v) => ({ key: v.key, value: v.value, secret: false }))
        const baseName = `${activeEnv.name} 副本`
        let cloneName = baseName
        let suffix = 2
        while (items.some((item) => item.name.trim() === cloneName)) {
          cloneName = `${baseName} ${suffix}`
          suffix += 1
        }
        const data = await call('/tp/api/environments', {
          method: 'POST',
          body: JSON.stringify({ scope, name: cloneName, baseUrl: activeEnv.baseUrl, variables: nonSecretVars }),
        })
        setNotice(`已复制环境（密钥变量需单独配置）`)
        list.reload()
        if (data?.item) openEnvDetail(data.item as EnvItem)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const deleteEnv = async (env: EnvItem): Promise<void> => {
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
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                        setDraftName(e.target.value)
                        setDirty(true)
                        setDetailErrors((p) => ({ ...p, name: '' }))
                      },
                      style: { width: 240 },
                    }),
                    h(Button, { size: 'sm', onClick: () => setEditingName(false) }, '完成'),
                  )
                : h(
                    'div',
                    { className: 'tp-row tp-items-center tp-gap-2' },
                    h('h2', { className: 'tp-m-0 tp-fw-600', style: { fontSize: 'var(--tp-fs-lg)' } }, draftName),
                    h(Button, { size: 'sm', onClick: () => setEditingName(true) }, '编辑名称'),
                  ),
              detailErrors.name ? h('div', { className: 'tp-field-err' }, detailErrors.name) : null,
              h('div', { className: 'tp-hint' }, `引用标识 ${activeEnv.id} · 更新于 ${nowText(activeEnv.updatedAt)}`),
            ),
            h(
              'div',
              { className: 'tp-row' },
              h(
                Button,
                {
                  size: 'sm',
                  onClick: () => {
                    list.reload()
                    loadIntoDraft(activeEnv)
                  },
                },
                '重新读取',
              ),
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
              h(
                Button,
                {
                  size: 'sm',
                  variant: 'danger',
                  disabled: busy,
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
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  setDraftBaseUrl(e.target.value)
                  setDirty(true)
                  setDetailErrors((p) => ({ ...p, baseUrl: '' }))
                },
                placeholder: '例如 http://127.0.0.1:4173 或 https://api.example.com',
              }),
              detailErrors.baseUrl ? h('div', { className: 'tp-field-err' }, detailErrors.baseUrl) : null,
            ),
          ),
          h(
            'div',
            { className: 'tp-flex-col tp-gap-2', style: { paddingTop: 4, borderTop: '.5px solid var(--tp-border-1)' } },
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
                      setDraftVars((prev) => [...prev, { key: '', value: '', secret: false }])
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
                      { label: '变量名', width: '28%', align: 'left' },
                      { label: '类型', width: '18%', align: 'center', compact: true },
                      { label: '变量值', width: '40%', align: 'left' },
                      { label: '操作', width: '14%', align: 'center' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    shownVars.map(({ v, idx }) =>
                      h(
                        'tr',
                        { key: idx },
                        h(
                          'td',
                          null,
                          h('input', {
                            className: `tp-input${detailErrors[`var_${idx}`] ? ' tp-input-err' : ''} tp-w-full`,
                            value: v.key,
                            placeholder: '例如 username',
                            style: { boxSizing: 'border-box' },
                            onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                              const val = e.target.value
                              setDraftVars((prev) => prev.map((row, i) => (i === idx ? { ...row, key: val } : row)))
                              setDirty(true)
                              setDetailErrors((p) => ({ ...p, [`var_${idx}`]: '' }))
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
                              value: v.secret ? 'secret' : 'text',
                              'aria-label': '变量类型',
                              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                                const isSecret = e.target.value === 'secret'
                                setDraftVars((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, secret: isSecret } : row)),
                                )
                                setDirty(true)
                              },
                            },
                            h('option', { value: 'text' }, '文本'),
                            h('option', { value: 'secret' }, '密钥'),
                          ),
                        ),
                        h(
                          'td',
                          null,
                          v.secret && v.masked && !secretEditing[idx]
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
                                      setDraftVars((prev) =>
                                        prev.map((row, i) => (i === idx ? { ...row, value: '' } : row)),
                                      )
                                      setDetailErrors((prev) => ({ ...prev, [`val_${idx}`]: '' }))
                                    },
                                  },
                                  '重置',
                                ),
                              )
                            : h(
                                'div',
                                { className: 'tp-flex-row tp-gap-1 tp-flex-wrap' },
                                h('input', {
                                  ref: (node: HTMLInputElement | null) => {
                                    const k = v.key.trim()
                                    if (k) valueInputRefs.current[k] = node
                                  },
                                  'data-var-value-for': v.key.trim() || undefined,
                                  className: `tp-input${detailErrors[`val_${idx}`] ? ' tp-input-err' : ''} tp-field-flex`,
                                  type: v.secret ? 'password' : 'text',
                                  value: v.value,
                                  placeholder: v.secret
                                    ? v.masked
                                      ? '输入新密钥值，留空则保持不变'
                                      : '输入密钥值（仅存 DSH 凭据）'
                                    : '输入变量值',
                                  autoComplete: v.secret ? 'new-password' : 'off',
                                  style: { minWidth: 110, boxSizing: 'border-box' },
                                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                                    const val = e.target.value
                                    setDraftVars((prev) =>
                                      prev.map((row, i) => (i === idx ? { ...row, value: val } : row)),
                                    )
                                    setDirty(true)
                                    setDetailErrors((p) => ({ ...p, [`val_${idx}`]: '' }))
                                  },
                                }),
                                v.secret && v.masked
                                  ? h(
                                      Button,
                                      {
                                        size: 'sm',
                                        onClick: () => {
                                          setSecretEditing((prev) => ({ ...prev, [idx]: false }))
                                          setDraftVars((prev) =>
                                            prev.map((row, i) => (i === idx ? { ...row, value: '' } : row)),
                                          )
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
                      ),
                    ),
                  ),
                ),
            h('div', { className: 'tp-hint' }, '用 {{变量名}} 引用当前环境变量；密钥仅存 DSH 凭据并自动脱敏。'),
          ),
          scope === 'api'
            ? h(
                'div',
                { className: 'tp-stack tp-gap-3 tp-divider-top' },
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
                          placeholder: '例如 apiToken 或 {{apiToken}}',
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
            { className: 'tp-divider-top' },
            h(
              'button',
              {
                type: 'button',
                className: 'tp-qs-step-link',
                onClick: () => setShowJson((v) => !v),
              },
              `${showJson ? '▾' : '▸'} 查看完整配置 JSON`,
            ),
            showJson
              ? h(
                  'pre',
                  {
                    className: 'tp-code tp-mt-2',
                  },
                  JSON.stringify(
                    {
                      id: activeEnv.id,
                      name: draftName,
                      base_url: draftBaseUrl,
                      variables: draftVars.map((v) => ({
                        key: v.key,
                        type: v.secret ? 'secret' : 'text',
                        value: v.secret ? '***' : v.value,
                      })),
                    },
                    null,
                    2,
                  ),
                )
              : null,
          ),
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
                  setCreateOpen(true)
                },
              },
              '新建环境',
            ),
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
            ? h(Empty, { text: '暂无匹配的测试环境', hint: '请调整搜索词或状态筛选。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'api-environments-list',
                  columns: [
                    { label: '环境名称', width: '20%', align: 'left', narrow: 'primary' },
                    { label: '请求基础地址 base_url', width: '28%', align: 'left', narrow: 'secondary' },
                    { label: '变量', width: '22%', align: 'left', narrow: 'hidden' },
                    {
                      label: '更新时间',
                      width: '15%',
                      align: 'right',
                      optional: true,
                      compact: true,
                      narrow: 'hidden',
                    },
                    { label: '操作', width: '15%', align: 'center' },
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
                        h('strong', null, item.name),
                        h('div', { className: 'tp-mono tp-text-sm' }, item.id),
                      ),
                      h('td', { className: 'tp-mono' }, item.baseUrl),
                      h(
                        'td',
                        { className: 'tp-hint' },
                        item.variables.length > 0
                          ? item.variables.map((v) => (v.secret ? `${v.key}（密钥）` : v.key)).join('、')
                          : '—',
                      ),
                      h('td', { className: 'tp-hint' }, nowText(item.updatedAt)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [{ label: '配置环境', onClick: () => openEnvDetail(item) }],
                          overflow: [
                            {
                              label: '删除',
                              danger: true,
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
              description: '创建后可在详情页维护文本变量与 DSH 凭据密钥。',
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
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                    setNewBaseUrl(e.target.value)
                    setCreateErrors((p) => ({ ...p, baseUrl: '' }))
                  },
                  placeholder: 'http://127.0.0.1:4173',
                }),
                createErrors.baseUrl ? h('div', { className: 'tp-field-err' }, createErrors.baseUrl) : null,
              ),
            ),
          )
        : null,
    )
  }

  return { EnvironmentsTab }
}
