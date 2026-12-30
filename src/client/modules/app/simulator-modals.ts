/**
 * dsh-testpilot APP 环境与模拟器弹窗/抽屉集合：
 * SDK 安装确认/进度、系统镜像下载/详情/进度、AVD 创建/改名/启动日志、JDK 安装指引。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type {
  AndroidAvdView,
  AndroidAvdsCatalogView,
  AndroidDeviceProfileView,
  AndroidImageJobView,
  AndroidImagesCatalogView,
  AndroidJavaCandidate,
  AndroidJobView,
  AndroidSessionJobView,
  AndroidSystemImageView,
  AndroidToolchainView,
} from './types.js'

export interface SimulatorModalsProps {
  info: AndroidToolchainView | null
  catalog: AndroidImagesCatalogView | null
  avdCatalog: AndroidAvdsCatalogView | null
  installedImageItems: AndroidSystemImageView[]
  freeDiskText: string

  licenseOpen: boolean
  setLicenseOpen: (v: boolean) => void
  licenseChecked: boolean
  setLicenseChecked: (v: boolean) => void
  installing: boolean
  installError: string | null
  startInstall: () => Promise<void>

  jobOpen: boolean
  setJobOpen: (v: boolean) => void
  job: AndroidJobView | null
  jobTerminal: boolean
  cancelInstall: () => Promise<void>

  imageInstallTarget: AndroidSystemImageView | null
  setImageInstallTarget: (v: AndroidSystemImageView | null) => void
  imageLicenseChecked: boolean
  setImageLicenseChecked: (v: boolean) => void
  imageStarting: boolean
  imageStartError: string
  setImageStartError: (v: string) => void
  startImageInstall: () => Promise<void>

  imageDetail: AndroidSystemImageView | null
  setImageDetail: (v: AndroidSystemImageView | null) => void
  imageBusy: string
  removeImage: (img: AndroidSystemImageView) => Promise<void>

  imageJobOpen: boolean
  setImageJobOpen: (v: boolean) => void
  imageJob: AndroidImageJobView | null
  imageJobActive: boolean
  cancelImageJob: () => Promise<void>

  avdCreateOpen: boolean
  setAvdCreateOpen: (v: boolean) => void
  avdBusy: string
  avdCreateStep: number
  setAvdCreateStep: (v: number) => void
  avdName: string
  setAvdName: (v: string) => void
  avdNameError: string
  avdImageId: string
  setAvdImageId: (v: string) => void
  avdProfile: string
  setAvdProfile: (v: string) => void
  avdProfiles: AndroidDeviceProfileView[]
  avdRam: number
  setAvdRam: (v: number) => void
  avdDisk: number
  setAvdDisk: (v: number) => void
  avdFormError: string
  setAvdFormError: (v: string) => void
  createAvd: () => Promise<void>

  avdRenameTarget: AndroidAvdView | null
  setAvdRenameTarget: (v: AndroidAvdView | null) => void
  avdRenameName: string
  setAvdRenameName: (v: string) => void
  avdRenameError: string
  submitAvdRename: () => Promise<void>

  avdJobOpen: boolean
  setAvdJobOpen: (v: boolean) => void
  avdJob: AndroidSessionJobView | null
  avdJobActive: boolean
  cancelAvdJob: () => Promise<void>

  avdLogTarget: { name: string; path: string; tail: string } | null
  setAvdLogTarget: (v: { name: string; path: string; tail: string } | null) => void

  guideOpen: boolean
  setGuideOpen: (v: boolean) => void
  prefBusy: string
  useJava: (candidate: AndroidJavaCandidate) => Promise<void>

  stageLabel: (status: string) => string
  stageTone: (status: string) => string
  formatBytes: (bytes: number | null) => string
  imageTagLabel: (tag: string) => string
}

export function createSimulatorModals(kit: ClientKit) {
  const { h, nowText, Button, Select, Modal, Drawer, DrawerSection, Field } = kit

  function SimulatorModals(props: SimulatorModalsProps): JSX.Element {
    const {
      info,
      catalog,
      avdCatalog,
      installedImageItems,
      freeDiskText,
      licenseOpen,
      setLicenseOpen,
      licenseChecked,
      setLicenseChecked,
      installing,
      installError,
      startInstall,
      jobOpen,
      setJobOpen,
      job,
      jobTerminal,
      cancelInstall,
      imageInstallTarget,
      setImageInstallTarget,
      imageLicenseChecked,
      setImageLicenseChecked,
      imageStarting,
      imageStartError,
      setImageStartError,
      startImageInstall,
      imageDetail,
      setImageDetail,
      imageBusy,
      removeImage,
      imageJobOpen,
      setImageJobOpen,
      imageJob,
      imageJobActive,
      cancelImageJob,
      avdCreateOpen,
      setAvdCreateOpen,
      avdBusy,
      avdCreateStep,
      setAvdCreateStep,
      avdName,
      setAvdName,
      avdNameError,
      avdImageId,
      setAvdImageId,
      avdProfile,
      setAvdProfile,
      avdProfiles,
      avdRam,
      setAvdRam,
      avdDisk,
      setAvdDisk,
      avdFormError,
      setAvdFormError,
      createAvd,
      avdRenameTarget,
      setAvdRenameTarget,
      avdRenameName,
      setAvdRenameName,
      avdRenameError,
      submitAvdRename,
      avdJobOpen,
      setAvdJobOpen,
      avdJob,
      avdJobActive,
      cancelAvdJob,
      avdLogTarget,
      setAvdLogTarget,
      guideOpen,
      setGuideOpen,
      prefBusy,
      useJava,
      stageLabel,
      stageTone,
      formatBytes,
      imageTagLabel,
    } = props

    return h(
      'div',
      null,
      licenseOpen
        ? h(
            Modal,
            {
              title: '安装 Android 运行环境',
              description:
                '将下载官方 Android 命令行工具、platform-tools 与模拟器（约 1.2 GB），安装到插件自管目录；安装需要 JDK 17 及以上版本，并会代表你接受 Android SDK 许可协议。',
              onClose: () => {
                if (!installing) {
                  setLicenseOpen(false)
                  setLicenseChecked(false)
                }
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  Button,
                  {
                    disabled: installing,
                    onClick: () => {
                      setLicenseOpen(false)
                      setLicenseChecked(false)
                    },
                  },
                  '取消',
                ),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: !licenseChecked || installing,
                    onClick: () => {
                      void startInstall()
                    },
                  },
                  installing ? '正在启动…' : '开始安装',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, 'SDK 目录'),
                h('span', { className: 'tp-mono tp-break-all' }, info?.sdk.root ?? '—'),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, 'Java'),
                h('span', { className: 'tp-mono tp-break-all' }, info?.java.path ?? '—'),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '下载来源'),
                h('span', { className: 'tp-mono' }, 'dl.google.com/android/repository'),
              ),
              installError ? h('div', { className: 'tp-field-err' }, installError) : null,
              h(
                'label',
                { className: 'tp-check' },
                h('input', {
                  type: 'checkbox',
                  checked: licenseChecked,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setLicenseChecked(event.target.checked),
                }),
                h('span', null, '我已阅读并同意 Android SDK 许可协议，并确认安装会占用约 1.2 GB 磁盘空间'),
              ),
            ),
          )
        : null,
      jobOpen && job
        ? h(
            Drawer,
            {
              title: '安装 Android 运行环境',
              subtitle: job.id + ' · ' + jobStatusLabelLocal(job.status),
              wide: true,
              onClose: () => setJobOpen(false),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  Button,
                  {
                    disabled: jobTerminal,
                    onClick: () => {
                      void cancelInstall()
                    },
                  },
                  jobTerminal ? '已结束' : '取消安装',
                ),
                h(Button, { variant: 'primary', onClick: () => setJobOpen(false) }, '关闭'),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-progress-row' },
                h(
                  'div',
                  { className: 'tp-progress-label' },
                  h('span', null, job.message || '准备中…'),
                  h('span', { className: 'tp-mono' }, job.percent + '%'),
                ),
                h(
                  'div',
                  { className: 'tp-progress' },
                  h('div', {
                    className: 'tp-progress-fill',
                    style: { width: Math.max(2, Math.min(100, job.percent)) + '%' },
                  }),
                ),
              ),
              h(
                'div',
                { className: 'tp-stack tp-gap-1' },
                job.stages.map((stage) =>
                  h(
                    'div',
                    { key: stage.key, className: 'tp-row tp-flex-between' },
                    h('span', null, stage.label),
                    h('span', { className: 'tp-badge ' + stageTone(stage.status) }, stageLabel(stage.status)),
                  ),
                ),
              ),
              job.error ? h('div', { className: 'tp-field-err' }, job.error) : null,
              h(
                DrawerSection,
                { title: '安装日志' },
                h('pre', { className: 'tp-code' }, job.logs.length > 0 ? job.logs.join('\n') : '（暂无日志）'),
              ),
            ),
          )
        : null,
      imageInstallTarget
        ? h(
            Modal,
            {
              title: '下载 Android 系统镜像',
              description:
                '将从 dl.google.com 下载系统镜像并安装到插件自管 SDK 目录；下载期间可在列表行内查看进度或取消。',
              onClose: () => {
                if (!imageStarting) {
                  setImageInstallTarget(null)
                  setImageLicenseChecked(false)
                  setImageStartError('')
                }
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  Button,
                  {
                    disabled: imageStarting,
                    onClick: () => {
                      setImageInstallTarget(null)
                      setImageLicenseChecked(false)
                      setImageStartError('')
                    },
                  },
                  '取消',
                ),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: !imageLicenseChecked || imageStarting,
                    onClick: () => {
                      void startImageInstall()
                    },
                  },
                  imageStarting ? '正在启动…' : '开始下载',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '镜像'),
                h('span', null, imageInstallTarget.displayName),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '镜像标识'),
                h('span', { className: 'tp-mono tp-break-all' }, imageInstallTarget.id),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, 'ABI'),
                h('span', { className: 'tp-mono' }, imageInstallTarget.abi),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '预计占用'),
                h(
                  'span',
                  null,
                  imageInstallTarget.sizeBytes === null
                    ? '约 1–2 GB（以下载包为准）'
                    : formatBytes(imageInstallTarget.sizeBytes),
                ),
              ),
              h('div', { className: 'tp-kv' }, h('span', null, '磁盘剩余'), h('span', null, freeDiskText)),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '安装路径'),
                h(
                  'span',
                  { className: 'tp-mono tp-break-all' },
                  catalog === null ? '—' : catalog.sdkRoot + '/' + imageInstallTarget.id.split(';').join('/'),
                ),
              ),
              imageStartError ? h('div', { className: 'tp-field-err' }, imageStartError) : null,
              h(
                'label',
                { className: 'tp-check' },
                h('input', {
                  type: 'checkbox',
                  checked: imageLicenseChecked,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                    setImageLicenseChecked(event.target.checked),
                }),
                h('span', null, '我已阅读并同意 Android SDK 许可协议，并确认下载会占用磁盘空间'),
              ),
            ),
          )
        : null,
      imageDetail
        ? h(
            Drawer,
            {
              title: '系统镜像详情',
              subtitle: imageDetail.displayName + ' · API ' + imageDetail.apiLevel,
              backdropDismiss: true,
              onClose: () => setImageDetail(null),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  Button,
                  {
                    disabled: imageDetail.usedByAvds.length > 0 || imageBusy === imageDetail.id,
                    title: imageDetail.usedByAvds.length > 0 ? '该镜像正被虚拟设备使用' : undefined,
                    variant: 'danger',
                    onClick: () => {
                      void removeImage(imageDetail)
                    },
                  },
                  imageBusy === imageDetail.id ? '删除中…' : '删除镜像',
                ),
                h(Button, { variant: 'primary', onClick: () => setImageDetail(null) }, '关闭'),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '镜像标识'),
                h('span', { className: 'tp-mono tp-break-all' }, imageDetail.id),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '镜像类型'),
                h('span', null, imageTagLabel(imageDetail.tag) + ' · ' + imageDetail.abi),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '安装路径'),
                h('span', { className: 'tp-mono tp-break-all' }, imageDetail.installPath ?? '—'),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '磁盘占用'),
                h('span', null, formatBytes(imageDetail.sizeBytes)),
              ),
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '安装时间'),
                h('span', null, imageDetail.installedAt === null ? '—' : nowText(imageDetail.installedAt)),
              ),
              h(
                DrawerSection,
                { title: '使用该镜像的虚拟设备' },
                imageDetail.usedByAvds.length === 0
                  ? h('p', { className: 'tp-hint' }, '当前没有虚拟设备引用该镜像，可安全删除。')
                  : h(
                      'ul',
                      null,
                      imageDetail.usedByAvds.map((name) => h('li', { key: name, className: 'tp-mono' }, name)),
                    ),
              ),
            ),
          )
        : null,
      imageJobOpen && imageJob
        ? h(
            Drawer,
            {
              title: '下载 Android 系统镜像',
              subtitle: imageJob.id + ' · ' + imageJob.imageId,
              wide: true,
              onClose: () => setImageJobOpen(false),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  Button,
                  {
                    disabled: !imageJobActive || imageBusy === imageJob.id,
                    onClick: () => {
                      void cancelImageJob()
                    },
                  },
                  imageJobActive ? '取消下载' : '已结束',
                ),
                h(Button, { variant: 'primary', onClick: () => setImageJobOpen(false) }, '关闭'),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-progress-row' },
                h(
                  'div',
                  { className: 'tp-progress-label' },
                  h('span', null, imageJob.message || '准备中…'),
                  h('span', { className: 'tp-mono' }, imageJob.percent + '%'),
                ),
                h(
                  'div',
                  { className: 'tp-progress' },
                  h('div', {
                    className: 'tp-progress-fill',
                    style: { width: Math.max(2, Math.min(100, imageJob.percent)) + '%' },
                  }),
                ),
              ),
              imageJob.error ? h('div', { className: 'tp-field-err' }, imageJob.error) : null,
              h(
                DrawerSection,
                { title: '下载日志' },
                h(
                  'pre',
                  { className: 'tp-code' },
                  imageJob.logs.length > 0 ? imageJob.logs.join('\n') : '（暂无日志）',
                ),
              ),
            ),
          )
        : null,
      avdCreateOpen
        ? h(
            Modal,
            {
              title: '新建虚拟设备',
              description:
                '按向导填写名称、选择系统镜像与机型资源；创建过程调用官方 avdmanager，完成后立即出现在列表中。',
              onClose: () => {
                if (avdBusy !== 'create') setAvdCreateOpen(false)
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-between tp-gap-3 tp-flex-wrap' },
                h('span', { className: 'tp-hint' }, '第 ' + (avdCreateStep + 1) + ' / 3 步'),
                h(
                  'div',
                  { className: 'tp-row tp-flex-wrap' },
                  h(
                    Button,
                    {
                      disabled: avdBusy === 'create' || avdCreateStep === 0,
                      onClick: () => setAvdCreateStep(avdCreateStep - 1),
                    },
                    '上一步',
                  ),
                  avdCreateStep < 2
                    ? h(
                        Button,
                        {
                          variant: 'primary',
                          disabled:
                            avdBusy === 'create' ||
                            (avdCreateStep === 0 && (avdName === '' || avdNameError !== '')) ||
                            (avdCreateStep === 1 && (avdImageId === '' || avdProfile === '')),
                          onClick: () => {
                            setAvdFormError('')
                            setAvdCreateStep(avdCreateStep + 1)
                          },
                        },
                        '下一步',
                      )
                    : h(
                        Button,
                        {
                          variant: 'primary',
                          disabled: avdBusy === 'create',
                          onClick: () => {
                            void createAvd()
                          },
                        },
                        avdBusy === 'create' ? '创建中…' : '创建虚拟设备',
                      ),
                  h(Button, { disabled: avdBusy === 'create', onClick: () => setAvdCreateOpen(false) }, '取消'),
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              avdCreateStep === 0
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h(
                      Field,
                      { label: '虚拟设备名称' },
                      h('input', {
                        value: avdName,
                        placeholder: '例如 E2E_AVD_110',
                        className: avdName !== '' && avdNameError !== '' ? 'tp-input-err' : undefined,
                        onChange: (event: React.ChangeEvent<HTMLInputElement>) => setAvdName(event.target.value),
                      }),
                    ),
                    avdName !== '' && avdNameError !== ''
                      ? h('div', { className: 'tp-field-err' }, avdNameError)
                      : h(
                          'p',
                          { className: 'tp-hint' },
                          '名称仅允许字母、数字、点、下划线与短横线，长度 1–48 个字符；会作为 AVD 的 AvdId 与 ~/.android/avd 下的文件名。',
                        ),
                  )
                : null,
              avdCreateStep === 1
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h(
                      Field,
                      { label: '系统镜像（仅已安装）' },
                      h(
                        Select,
                        {
                          value: avdImageId,
                          onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setAvdImageId(event.target.value),
                        },
                        installedImageItems.map((image) =>
                          h(
                            'option',
                            { key: image.id, value: image.id },
                            'API ' + image.apiLevel + ' · ' + imageTagLabel(image.tag) + ' · ' + image.abi,
                          ),
                        ),
                      ),
                    ),
                    h(
                      Field,
                      { label: '机型档案' },
                      avdProfiles.length === 0
                        ? h('div', { className: 'tp-hint' }, '正在读取机型档案…')
                        : h(
                            Select,
                            {
                              value: avdProfile,
                              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                setAvdProfile(event.target.value),
                            },
                            avdProfiles.map((profile) =>
                              h('option', { key: profile.id, value: profile.id }, profile.label),
                            ),
                          ),
                    ),
                    h(
                      'div',
                      { className: 'tp-row tp-flex-wrap tp-gap-3' },
                      h(
                        Field,
                        { label: '内存' },
                        h(
                          Select,
                          {
                            value: String(avdRam),
                            onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                              setAvdRam(Number(event.target.value)),
                          },
                          [2048, 4096, 6144, 8192].map((value) =>
                            h('option', { key: value, value: String(value) }, value + ' MB'),
                          ),
                        ),
                      ),
                      h(
                        Field,
                        { label: '数据分区' },
                        h(
                          Select,
                          {
                            value: String(avdDisk),
                            onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                              setAvdDisk(Number(event.target.value)),
                          },
                          [2, 4, 8].map((value) => h('option', { key: value, value: String(value) }, value + ' GB')),
                        ),
                      ),
                    ),
                    h(
                      'p',
                      { className: 'tp-hint' },
                      '机型档案来自 avdmanager list device；内存与数据分区会写入 AVD 的 config.ini，并可在列表中核对。',
                    ),
                  )
                : null,
              avdCreateStep === 2
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h(
                      'div',
                      { className: 'tp-kv' },
                      h('span', null, '名称'),
                      h('span', { className: 'tp-mono' }, avdName.trim()),
                    ),
                    h(
                      'div',
                      { className: 'tp-kv' },
                      h('span', null, '系统镜像'),
                      h('span', { className: 'tp-mono tp-break-all' }, avdImageId),
                    ),
                    h(
                      'div',
                      { className: 'tp-kv' },
                      h('span', null, '机型档案'),
                      h('span', { className: 'tp-mono' }, avdProfile),
                    ),
                    h(
                      'div',
                      { className: 'tp-kv' },
                      h('span', null, '内存 / 数据分区'),
                      h('span', null, avdRam + ' MB / ' + avdDisk + ' GB'),
                    ),
                    h(
                      'div',
                      { className: 'tp-kv' },
                      h('span', null, '创建位置'),
                      h(
                        'span',
                        { className: 'tp-mono tp-break-all' },
                        avdCatalog === null ? '—' : avdCatalog.avdHome + '/' + avdName.trim() + '.avd',
                      ),
                    ),
                    h(
                      'p',
                      { className: 'tp-hint' },
                      '确认后将调用 avdmanager 创建虚拟设备并写入资源参数；失败会自动清理半成品目录。',
                    ),
                  )
                : null,
              avdFormError !== '' ? h('div', { className: 'tp-field-err' }, avdFormError) : null,
            ),
          )
        : null,
      avdRenameTarget
        ? h(
            Modal,
            {
              title: '重命名虚拟设备',
              description: '改名会同步重命名 AVD 的 .ini 与数据目录，并更新 AvdId；运行中的设备需先停止。',
              onClose: () => {
                if (avdBusy !== 'rename') setAvdRenameTarget(null)
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(Button, { disabled: avdBusy === 'rename', onClick: () => setAvdRenameTarget(null) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: avdBusy === 'rename' || avdRenameName.trim() === '' || avdRenameError !== '',
                    onClick: () => {
                      void submitAvdRename()
                    },
                  },
                  avdBusy === 'rename' ? '保存中…' : '保存',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-kv' },
                h('span', null, '当前名称'),
                h('span', { className: 'tp-mono' }, avdRenameTarget.name),
              ),
              h(
                Field,
                { label: '新名称' },
                h('input', {
                  value: avdRenameName,
                  className: avdRenameName.trim() !== '' && avdRenameError !== '' ? 'tp-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setAvdRenameName(event.target.value),
                }),
              ),
              avdRenameName.trim() !== '' && avdRenameError !== ''
                ? h('div', { className: 'tp-field-err' }, avdRenameError)
                : h('p', { className: 'tp-hint' }, '名称仅允许字母、数字、点、下划线与短横线，长度 1–48 个字符。'),
            ),
          )
        : null,
      avdJobOpen && avdJob
        ? h(
            Drawer,
            {
              title: avdJob.kind === 'avd-start' ? '启动虚拟设备' : '停止虚拟设备',
              subtitle: avdJob.id + ' · ' + avdJob.avdName,
              wide: true,
              onClose: () => setAvdJobOpen(false),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(
                  Button,
                  {
                    disabled: !avdJobActive,
                    onClick: () => {
                      void cancelAvdJob()
                    },
                  },
                  avdJobActive ? '取消启动' : '已结束',
                ),
                h(Button, { variant: 'primary', onClick: () => setAvdJobOpen(false) }, '关闭'),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-progress-row' },
                h(
                  'div',
                  { className: 'tp-progress-label' },
                  h('span', null, avdJob.message || '准备中…'),
                  h('span', { className: 'tp-mono' }, avdJob.percent + '%'),
                ),
                h(
                  'div',
                  { className: 'tp-progress' },
                  h('div', {
                    className: 'tp-progress-fill',
                    style: { width: Math.max(2, Math.min(100, avdJob.percent)) + '%' },
                  }),
                ),
              ),
              avdJob.serial === null
                ? null
                : h(
                    'div',
                    { className: 'tp-kv' },
                    h('span', null, 'adb 序列号'),
                    h('span', { className: 'tp-mono' }, avdJob.serial),
                  ),
              avdJob.logPath === null
                ? null
                : h(
                    'div',
                    { className: 'tp-kv' },
                    h('span', null, '启动日志'),
                    h('span', { className: 'tp-mono tp-break-all' }, avdJob.logPath),
                  ),
              avdJob.error ? h('div', { className: 'tp-field-err' }, avdJob.error) : null,
              h(
                DrawerSection,
                { title: '任务日志' },
                h('pre', { className: 'tp-code' }, avdJob.logs.length > 0 ? avdJob.logs.join('\n') : '（暂无日志）'),
              ),
            ),
          )
        : null,
      avdLogTarget
        ? h(
            Drawer,
            {
              title: '启动日志 · ' + avdLogTarget.name,
              subtitle: avdLogTarget.path,
              wide: true,
              backdropDismiss: true,
              onClose: () => setAvdLogTarget(null),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(Button, { variant: 'primary', onClick: () => setAvdLogTarget(null) }, '关闭'),
              ),
            },
            h('pre', { className: 'tp-code' }, avdLogTarget.tail.trim() === '' ? '（日志为空）' : avdLogTarget.tail),
          )
        : null,
      guideOpen && info
        ? h(
            Drawer,
            {
              title: '安装指引',
              subtitle: '准备 JDK 17+，或复用本机已有的 Android SDK',
              wide: true,
              backdropDismiss: true,
              onClose: () => setGuideOpen(false),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                DrawerSection,
                { title: '第 1 步：准备 JDK 17 及以上版本' },
                h(
                  'p',
                  { className: 'tp-hint' },
                  'Android 命令行工具需要 JDK 17 及以上版本。若本机默认 java 版本过低，可安装 Homebrew openjdk@21，或在下方「检测到的 JDK」中直接选择一个使用。',
                ),
                h(
                  'pre',
                  { className: 'tp-code' },
                  'brew install openjdk@21\nexport JAVA_HOME="$(brew --prefix openjdk@21)"',
                ),
                info.javaCandidates.length === 0
                  ? h('div', { className: 'tp-hint' }, '未检测到任何 JDK；安装 openjdk@21 后点「刷新」重新探测。')
                  : h(
                      'div',
                      { className: 'tp-stack tp-gap-2' },
                      info.javaCandidates.map((candidate) =>
                        h(
                          'div',
                          { key: candidate.path, className: 'tp-row tp-flex-between tp-gap-3 tp-flex-wrap' },
                          h(
                            'span',
                            { className: 'tp-mono tp-break-all tp-field-flex-lg' },
                            (candidate.compatible ? '可用' : '版本过低') +
                              ' · ' +
                              candidate.version +
                              ' · ' +
                              candidate.path,
                          ),
                          h(
                            Button,
                            {
                              size: 'sm',
                              disabled: !candidate.compatible || prefBusy === candidate.path,
                              onClick: () => {
                                void useJava(candidate)
                              },
                            },
                            prefBusy === candidate.path ? '保存中…' : candidate.compatible ? '使用该 JDK' : '版本过低',
                          ),
                        ),
                      ),
                    ),
              ),
              h(
                DrawerSection,
                { title: '第 2 步：复用已有 Android SDK（可选）' },
                h(
                  'p',
                  { className: 'tp-hint' },
                  '若本机已通过 Android Studio 安装 SDK，插件会自动复用（优先检测 ~/Library/Android/sdk）；也可通过环境变量 TP_ANDROID_SDK_ROOT、ANDROID_HOME 或 ANDROID_SDK_ROOT 指定 SDK 根目录后重启宿主。插件自管目录为 ~/.cache/dsh-testpilot/android-sdk。',
                ),
              ),
              h(
                DrawerSection,
                { title: '第 3 步：开始安装' },
                h(
                  'p',
                  { className: 'tp-hint' },
                  '回到「运行环境能力」面板点「安装运行环境」，确认许可后自动下载 cmdline-tools、platform-tools 与 emulator，并实时展示进度；可在任务抽屉中取消，取消后会清理未完成的半成品。',
                ),
              ),
            ),
          )
        : null,
    )
  }

  return { SimulatorModals }
}

function jobStatusLabelLocal(status: string): string {
  return status === 'running'
    ? '进行中'
    : status === 'succeeded'
      ? '已完成'
      : status === 'failed'
        ? '失败'
        : status === 'cancelled'
          ? '已取消'
          : status
}
