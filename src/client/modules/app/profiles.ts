/**
 * APP 自动化：被测应用档案（AppProfile）增删改查面板（#399）。
 * 复用 Host 既有 /tp/api/app/profiles 接口，满足 APP_PROFILE_REQUIRED 安全红线。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { toErrorMessage } from '../../../shared/utils.js'

export interface AppProfileItem {
  id: string
  projectId: string
  name: string
  envTag: 'dev' | 'test' | 'staging' | 'prod'
  apkPath: string
  packageName: string
  launchActivity: string
  accountVars: Record<string, string>
  createdAt: string
  updatedAt: string
}

export const APP_ENV_TAG_LABEL: Record<AppProfileItem['envTag'], string> = {
  dev: '开发（dev）',
  test: '测试（test）',
  staging: '预发（staging）',
  prod: '生产（prod）',
}

export function appProfileOptionLabel(profile: Pick<AppProfileItem, 'id' | 'name' | 'envTag' | 'packageName'>): string {
  const warn = profile.envTag === 'prod' ? ' · 生产默认禁跑' : ''
  return `${profile.id} · ${profile.name}（${profile.envTag} · ${profile.packageName}${warn}）`
}

export function createAppProfilesPanel(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    confirmDialog,
    Button,
    Select,
    Modal,
    Field,
    ErrorBanner,
    Empty,
    RowActions,
    InfoTip,
    TableFrame,
  } = kit

  function AppProfilesPanel(): JSX.Element {
    const profiles = useLoad<{ items: AppProfileItem[] }>(() => call('/tp/api/app/profiles'), [])
    const [modalOpen, setModalOpen] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [envTag, setEnvTag] = useState<AppProfileItem['envTag']>('test')
    const [packageName, setPackageName] = useState('')
    const [launchActivity, setLaunchActivity] = useState('')
    const [apkPath, setApkPath] = useState('')
    const [initialSnapshot, setInitialSnapshot] = useState<string | null>(null)
    const [formError, setFormError] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    const items = profiles.data?.items ?? []

    const snapshotOf = (data: {
      name: string
      envTag: AppProfileItem['envTag']
      packageName: string
      launchActivity: string
      apkPath: string
    }): string => JSON.stringify(data)

    const openCreate = (): void => {
      setEditingId(null)
      setName('')
      setEnvTag('test')
      setPackageName('')
      setLaunchActivity('')
      setApkPath('')
      setInitialSnapshot(snapshotOf({ name: '', envTag: 'test', packageName: '', launchActivity: '', apkPath: '' }))
      setFormError(null)
      setError(null)
      setNotice(null)
      setModalOpen(true)
    }

    const openEdit = (item: AppProfileItem): void => {
      const next = {
        name: item.name,
        envTag: item.envTag,
        packageName: item.packageName,
        launchActivity: item.launchActivity || '',
        apkPath: item.apkPath || '',
      }
      setEditingId(item.id)
      setName(next.name)
      setEnvTag(next.envTag)
      setPackageName(next.packageName)
      setLaunchActivity(next.launchActivity)
      setApkPath(next.apkPath)
      setInitialSnapshot(snapshotOf(next))
      setFormError(null)
      setError(null)
      setNotice(null)
      setModalOpen(true)
    }

    const save = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setFormError(null)
      const trimmedName = name.trim()
      const trimmedPkg = packageName.trim()
      if (!trimmedName) {
        setFormError('请填写应用档案名称，例如「My Demo App 测试包」。')
        return
      }
      if (!trimmedPkg) {
        setFormError('请填写 Android 包名，例如 com.saucelabs.mydemoapp.android。')
        return
      }
      setBusy(true)
      try {
        const body = JSON.stringify({
          name: trimmedName,
          envTag,
          packageName: trimmedPkg,
          launchActivity: launchActivity.trim(),
          apkPath: apkPath.trim(),
        })
        if (editingId) {
          await call(`/tp/api/app/profiles/${encodeURIComponent(editingId)}`, { method: 'PATCH', body })
          setNotice(`已更新应用档案「${trimmedName}」。`)
        } else {
          await call('/tp/api/app/profiles', { method: 'POST', body })
          setNotice(`已登记应用档案「${trimmedName}」。`)
        }
        setModalOpen(false)
        setEditingId(null)
        profiles.reload()
      } catch (err) {
        setFormError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: AppProfileItem): Promise<void> => {
      const ok = await confirmDialog(
        `确认删除应用档案「${item.name}」（${item.id}）？删除后引用该档案的套件执行需重新选择档案。`,
        { title: '删除被测应用档案' },
      )
      if (!ok) return
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        await call(`/tp/api/app/profiles/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        setNotice(`已删除应用档案「${item.name}」。`)
        profiles.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const dirty =
      initialSnapshot !== null && snapshotOf({ name, envTag, packageName, launchActivity, apkPath }) !== initialSnapshot

    return h(
      'div',
      { className: 'tp-panel', id: 'tp-app-profiles' },
      h(
        'div',
        { className: 'tp-panel-head' },
        h(
          'h3',
          null,
          '被测应用档案',
          h(InfoTip, {
            text: '执行 APP 脚本或串行套件前需关联非生产环境（dev/test）应用档案；prod 档案默认禁止执行。',
          }),
        ),
        h(
          'div',
          { className: 'tp-toolbar-actions' },
          h('span', { className: 'tp-hint' }, `${items.length} 个档案`),
          h(Button, { size: 'sm', onClick: () => profiles.reload() }, '刷新'),
          h(Button, { size: 'sm', onClick: openCreate }, '新建档案'),
        ),
      ),
      h(
        'div',
        { className: 'tp-stack tp-px-4 tp-py-3' },
        h(ErrorBanner, { error: profiles.error ?? error }),
        notice ? h('div', { className: 'tp-success' }, notice) : null,
        profiles.loading && items.length === 0
          ? h(Empty, { text: '正在加载被测应用档案…' })
          : items.length === 0
            ? h(Empty, {
                text: '暂无被测应用档案',
                hint: '登记 dev/test 环境的应用包名后，即可在「自动化用例」或「串行套件」执行弹窗中选择并放行执行。',
                action: h(Button, { size: 'sm', variant: 'default', onClick: openCreate }, '新建档案'),
              })
            : h(
                TableFrame,
                {
                  tableId: 'app-profiles',
                  className: 'tp-table',
                  columns: [
                    { label: '档案', width: '24%' },
                    { label: '环境', width: '9%', align: 'center' },
                    { label: '包名', width: '23%' },
                    { label: '启动 Activity / APK', width: '31%' },
                    { label: '操作', width: '13%', align: 'right' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h(
                        'td',
                        null,
                        h('div', { className: 'tp-ellipsis', title: item.name }, item.name),
                        h('div', { className: 'tp-hint tp-mono tp-nowrap tp-ellipsis', title: item.id }, item.id),
                      ),
                      h(
                        'td',
                        { className: 'tp-center' },
                        h(
                          'span',
                          {
                            className: `tp-badge ${item.envTag === 'prod' ? 'tp-badge-failed' : item.envTag === 'staging' ? 'tp-badge-pending' : 'tp-badge-confirmed'}`,
                          },
                          item.envTag,
                        ),
                      ),
                      h('td', { className: 'tp-mono tp-ellipsis', title: item.packageName }, item.packageName),
                      h(
                        'td',
                        { style: { maxWidth: 0 } },
                        h(
                          'div',
                          { className: 'tp-mono tp-ellipsis', title: item.launchActivity || undefined },
                          item.launchActivity || '—',
                        ),
                        item.apkPath
                          ? h('div', { className: 'tp-hint tp-mono tp-ellipsis', title: item.apkPath }, item.apkPath)
                          : null,
                      ),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [{ label: '编辑', disabled: busy, onClick: () => openEdit(item) }],
                          overflow: [
                            {
                              label: '删除',
                              danger: true,
                              disabled: busy,
                              onClick: () => {
                                void remove(item)
                              },
                            },
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
      ),
      modalOpen
        ? h(
            Modal,
            {
              title: editingId ? `编辑应用档案 · ${editingId}` : '新建被测应用档案',
              description: '标识被测应用的环境属性（dev/test/staging/prod）与包名；prod 默认禁止自动执行。',
              dirty,
              onClose: () => {
                if (!busy) {
                  setModalOpen(false)
                  setEditingId(null)
                }
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end tp-w-full tp-gap-2' },
                h(
                  Button,
                  {
                    disabled: busy,
                    onClick: () => {
                      setModalOpen(false)
                      setEditingId(null)
                    },
                  },
                  '取消',
                ),
                h(
                  'button',
                  { type: 'submit', form: 'tp-app-profile-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                  busy ? '保存中…' : editingId ? '保存修改' : '登记档案',
                ),
              ),
            },
            h(
              'form',
              {
                id: 'tp-app-profile-form',
                className: 'tp-form',
                noValidate: true,
                onSubmit: (event: React.FormEvent) => {
                  void save(event)
                },
              },
              formError ? h(ErrorBanner, { error: formError }) : null,
              h(
                Field,
                { label: '档案名称' },
                h('input', {
                  id: 'tp-app-profile-name',
                  value: name,
                  placeholder: '例如：My Demo App 测试包',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
                }),
              ),
              h(
                Field,
                { label: '环境标签' },
                h(
                  Select,
                  {
                    value: envTag,
                    'aria-label': '选择应用环境标签',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                      setEnvTag(event.target.value as AppProfileItem['envTag']),
                  },
                  (['dev', 'test', 'staging', 'prod'] as const).map((tag) =>
                    h('option', { key: tag, value: tag }, APP_ENV_TAG_LABEL[tag]),
                  ),
                ),
              ),
              h(
                Field,
                { label: 'Android 包名（packageName）' },
                h('input', {
                  id: 'tp-app-profile-pkg',
                  className: 'tp-mono',
                  value: packageName,
                  placeholder: '例如：com.saucelabs.mydemoapp.android',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPackageName(event.target.value),
                }),
              ),
              h(
                Field,
                { label: '启动 Activity（可选）' },
                h('input', {
                  className: 'tp-mono',
                  value: launchActivity,
                  placeholder: '例如：.view.activities.SplashActivity',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setLaunchActivity(event.target.value),
                }),
              ),
              h(
                Field,
                { label: 'APK 路径（可选）' },
                h('input', {
                  className: 'tp-mono',
                  value: apkPath,
                  placeholder: '例如：/path/to/MyDemoApp.apk',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setApkPath(event.target.value),
                }),
              ),
            ),
          )
        : null,
    )
  }

  return { AppProfilesPanel }
}
