/**
 * dsh-testpilot APP 环境与模拟器管理（Android 工具链探测与安装、系统镜像、AVD 与会话控制）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { formatBytes as formatByteSize, toErrorMessage } from '../../../shared/utils.js'
import { copyText as copyToClipboard } from '../../ui/clipboard.js'
import { createSimulatorModals } from './simulator-modals.js'
import { createSimulatorApkAppiumPanels } from './simulator-apk-appium.js'
import { createAppProfilesPanel } from './profiles.js'
import { createPortForwardingPanel } from './simulator-ports.js'
import {
  DEVICE_STATE_CLASS,
  DEVICE_STATUS_LABEL,
  type AndroidAvdView,
  type AndroidAvdsCatalogView,
  type AndroidAppInstallResultView,
  type AndroidAppJobView,
  type AndroidDeviceProfileView,
  type AndroidImageJobView,
  type AndroidImagesCatalogView,
  type AndroidJavaCandidate,
  type AndroidJobView,
  type AndroidSessionJobView,
  type AndroidSessionView,
  type AndroidSystemImageView,
  type AndroidToolchainView,
  type AppiumStatusView,
  type DeviceItem,
} from './types.js'

export function createAppSimulatorSection(kit: ClientKit) {
  const {
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    requestPageAction,
    confirmDialog,
    formatMs,
    Button,
    shortRepoPath,
    Seg,
    NavButton,
    PageHead,
    ErrorBanner,
    Empty,
    StatCard,
    RowActions,
    TableFrame,
    Pager,
    usePaged,
    showToast,
  } = kit

  /**
   * 环境与模拟：汇总测试环境、已登记设备与 Android 运行环境；
   * #108 提供 JDK / cmdline-tools / platform-tools / emulator 探测与 SDK 一键引导安装。
   */
  const { SimulatorModals } = createSimulatorModals(kit)
  const { ApkInstallPanel, AppiumEnginePanel } = createSimulatorApkAppiumPanels(kit)
  const { AppProfilesPanel } = createAppProfilesPanel(kit)
  const { PortForwardingPanel } = createPortForwardingPanel(kit)

  function AppEnvSimulatorPage(): JSX.Element {
    const devices = useLoad<{ items: DeviceItem[] }>(() => call('/tp/api/devices'), [])
    const toolchain = useLoad<{ toolchain: AndroidToolchainView }>(() => call('/tp/api/android/toolchain'), [])
    const deviceItems = devices.data?.items ?? []
    const onlineDevices = deviceItems.filter((item) => item.status === 'online').length
    const info = toolchain.data?.toolchain ?? null
    const [licenseOpen, setLicenseOpen] = useState(false)
    const [licenseChecked, setLicenseChecked] = useState(false)
    const [installing, setInstalling] = useState(false)
    const [installError, setInstallError] = useState('')
    const [job, setJob] = useState<AndroidJobView | null>(null)
    const [jobOpen, setJobOpen] = useState(false)
    const [guideOpen, setGuideOpen] = useState(false)
    const [prefBusy, setPrefBusy] = useState('')
    const ready = info !== null && Boolean(info.sdk.sdkmanager && info.sdk.platformTools && info.sdk.emulator)
    const javaReady = info !== null && info.java.available && info.java.compatible
    const jobTerminal =
      job !== null && (job.status === 'succeeded' || job.status === 'failed' || job.status === 'canceled')

    // #109：Android 系统镜像目录（稳定渠道），下载任务沿用 #108 的 job 模型。
    const images = useLoad<{ images: AndroidImagesCatalogView }>(() => call('/tp/api/android/images'), [])
    const catalog = images.data?.images ?? null
    const imageItems = catalog === null ? [] : catalog.installed.concat(catalog.available)
    const [imageTab, setImageTab] = useState<'available' | 'installed' | 'all'>('available')
    const [imageQuery, setImageQuery] = useState('')
    const [imageInstallTarget, setImageInstallTarget] = useState<AndroidSystemImageView | null>(null)
    const [imageLicenseChecked, setImageLicenseChecked] = useState(false)
    const [imageStartError, setImageStartError] = useState('')
    const [imageStarting, setImageStarting] = useState(false)
    const [imageJob, setImageJob] = useState<AndroidImageJobView | null>(null)
    const [imageJobOpen, setImageJobOpen] = useState(false)
    const [imageDetail, setImageDetail] = useState<AndroidSystemImageView | null>(null)
    const [imageBusy, setImageBusy] = useState('')
    const [imageError, setImageError] = useState('')
    const [imageNotice, setImageNotice] = useState('')

    useEffect(() => {
      if (!imageJob) return
      const jobId = imageJob.id
      let cancelled = false
      let finished = false
      const tick = async (): Promise<void> => {
        if (cancelled || finished) return
        try {
          const next = (await call('/tp/api/android/jobs/' + jobId)) as { job: AndroidImageJobView }
          if (cancelled) return
          setImageJob(next.job)
          if (next.job.status === 'succeeded') {
            finished = true
            images.reload()
            setImageTab('installed')
            return
          }
          if (next.job.status === 'failed' || next.job.status === 'canceled') {
            finished = true
            return
          }
        } catch {
          // 网络抖动时继续轮询，避免镜像状态卡在「下载中」。
        }
        if (!cancelled)
          setTimeout(() => {
            void tick()
          }, 1500)
      }
      const timer = setTimeout(() => {
        void tick()
      }, 1200)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    }, [imageJob?.id])

    useEffect(() => {
      if (!job) return
      const jobId = job.id
      let cancelled = false
      let finished = false
      const tick = async (): Promise<void> => {
        if (cancelled || finished) return
        try {
          const next = (await call('/tp/api/android/jobs/' + jobId)) as { job: AndroidJobView }
          if (cancelled) return
          setJob(next.job)
          if (next.job.status === 'succeeded') {
            finished = true
            toolchain.reload()
            return
          }
          if (next.job.status === 'failed' || next.job.status === 'canceled') {
            finished = true
            return
          }
        } catch {
          // 网络抖动时继续轮询，避免任务状态卡在「安装中」。
        }
        if (!cancelled)
          setTimeout(() => {
            void tick()
          }, 1500)
      }
      const timer = setTimeout(() => {
        void tick()
      }, 1200)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    }, [job?.id])

    const stageLabel = (status: string): string =>
      status === 'done' ? '完成' : status === 'active' ? '进行中' : status === 'failed' ? '失败' : '等待'
    const stageTone = (status: string): string =>
      status === 'done'
        ? 'tp-badge-confirmed'
        : status === 'active'
          ? 'tp-badge-running'
          : status === 'failed'
            ? 'tp-badge-failed'
            : 'tp-badge-draft'
    const capabilityLabel =
      info === null
        ? toolchain.loading
          ? '检测中'
          : '未接入'
        : ready
          ? '已就绪'
          : javaReady
            ? '待安装组件'
            : '待配置 JDK'
    const capabilityHint = ready
      ? 'ADB / Emulator / SDK 均可用'
      : javaReady
        ? 'JDK 已就绪，待安装 Android 工具与模拟器'
        : '需要 JDK 17+ 才能安装 Android 工具链'

    const copyText = (text: string): void => {
      void copyToClipboard(text).then((ok) => {
        if (ok) showToast.success('已复制路径')
      })
    }

    const openInstall = (): void => {
      setInstallError('')
      setLicenseChecked(false)
      setLicenseOpen(true)
    }

    const startInstall = async (): Promise<void> => {
      setInstalling(true)
      setInstallError('')
      try {
        const created = (await call('/tp/api/android/sdk/bootstrap', {
          method: 'POST',
          body: JSON.stringify({ acceptLicense: true }),
        })) as { job: AndroidJobView }
        setJob(created.job)
        setLicenseOpen(false)
        setLicenseChecked(false)
        setJobOpen(true)
      } catch (cause) {
        setInstallError(toErrorMessage(cause))
        setLicenseOpen(false)
      } finally {
        setInstalling(false)
      }
    }

    const cancelInstall = async (): Promise<void> => {
      if (!job) return
      try {
        const next = (await call('/tp/api/android/jobs/' + job.id + '/cancel', { method: 'POST' })) as {
          job: AndroidJobView
        }
        setJob(next.job)
      } catch (cause) {
        setInstallError(toErrorMessage(cause))
      }
    }

    const useJava = async (candidate: AndroidJavaCandidate): Promise<void> => {
      setPrefBusy(candidate.path)
      setInstallError('')
      try {
        await call('/tp/api/android/toolchain/preferences', {
          method: 'POST',
          body: JSON.stringify({ javaPath: candidate.path }),
        })
        toolchain.reload()
        setGuideOpen(false)
      } catch (cause) {
        setInstallError(toErrorMessage(cause))
      } finally {
        setPrefBusy('')
      }
    }

    // #109：系统镜像交互（下载任务、删除保护、磁盘余量提示）。
    const imageJobActive = imageJob !== null && (imageJob.status === 'pending' || imageJob.status === 'running')
    const formatBytes = (bytes: number | null): string => formatByteSize(bytes, { minMb: true })
    const freeDiskText =
      catalog !== null && catalog.disk.freeBytes !== null ? formatBytes(catalog.disk.freeBytes) : '未知'
    const imageTagLabel = (tag: string): string =>
      tag === 'google_apis'
        ? 'Google APIs'
        : tag === 'google_apis_playstore'
          ? 'Google Play'
          : tag === 'default'
            ? '默认镜像'
            : tag
    const visibleImages = imageItems.filter((image) => {
      if (imageTab === 'available' && image.installed) return false
      if (imageTab === 'installed' && !image.installed) return false
      const keyword = imageQuery.trim().toLowerCase()
      if (keyword === '') return true
      return (
        image.displayName.toLowerCase().includes(keyword) ||
        String(image.apiLevel) === keyword ||
        ('android-' + image.apiLevel).includes(keyword) ||
        image.tag.includes(keyword)
      )
    })
    const openImageInstall = (image: AndroidSystemImageView): void => {
      setImageStartError('')
      setImageLicenseChecked(false)
      setImageInstallTarget(image)
    }
    const startImageInstall = async (): Promise<void> => {
      if (!imageInstallTarget) return
      setImageStarting(true)
      setImageStartError('')
      try {
        const created = (await call(
          '/tp/api/android/images/' + encodeURIComponent(imageInstallTarget.id) + '/install',
          { method: 'POST' },
        )) as { job: AndroidImageJobView }
        setImageJob(created.job)
        setImageJobOpen(true)
        setImageInstallTarget(null)
        setImageLicenseChecked(false)
        setImageError('')
        setImageNotice('已开始下载 ' + created.job.imageId + '，可在行内查看进度或打开日志。')
      } catch (cause) {
        setImageStartError(toErrorMessage(cause))
      } finally {
        setImageStarting(false)
      }
    }
    const cancelImageJob = async (): Promise<void> => {
      if (!imageJob) return
      setImageBusy(imageJob.id)
      try {
        const next = (await call('/tp/api/android/jobs/' + imageJob.id + '/cancel', { method: 'POST' })) as {
          job: AndroidImageJobView
        }
        setImageJob(next.job)
      } catch (cause) {
        setImageError(toErrorMessage(cause))
      } finally {
        setImageBusy('')
      }
    }
    const removeImage = async (image: AndroidSystemImageView): Promise<void> => {
      const confirmed = await confirmDialog(
        '删除系统镜像「' +
          image.displayName +
          '」' +
          (image.sizeBytes === null ? '' : '将释放约 ' + formatBytes(image.sizeBytes)) +
          '，删除后需重新下载，且不可恢复。',
        { title: '删除系统镜像', confirmLabel: '删除', danger: true },
      )
      if (!confirmed) return
      setImageBusy(image.id)
      setImageError('')
      setImageNotice('')
      try {
        const result = (await call('/tp/api/android/images/' + encodeURIComponent(image.id), { method: 'DELETE' })) as {
          result: { freedBytes: number }
        }
        setImageNotice('已删除 ' + image.displayName + '，释放 ' + formatBytes(result.result.freedBytes) + '。')
        setImageDetail(null)
        images.reload()
      } catch (cause) {
        setImageError(toErrorMessage(cause))
      } finally {
        setImageBusy('')
      }
    }

    // #110：Android 虚拟设备（AVD）创建、改名、删除与默认设备选择。
    const avds = useLoad<{ avds: AndroidAvdsCatalogView }>(() => call('/tp/api/android/avds'), [])
    const avdCatalog = avds.data?.avds ?? null
    const avdItems = avdCatalog === null ? [] : avdCatalog.avds
    const installedImageItems = catalog === null ? [] : catalog.installed
    const [avdTab, setAvdTab] = useState<'all' | 'running' | 'studio'>('all')
    const [avdQuery, setAvdQuery] = useState('')
    const [avdCreateOpen, setAvdCreateOpen] = useState(false)
    const [avdCreateStep, setAvdCreateStep] = useState(0)
    const [avdName, setAvdName] = useState('')
    const [avdImageId, setAvdImageId] = useState('')
    const [avdProfile, setAvdProfile] = useState('')
    const [avdRam, setAvdRam] = useState(4096)
    const [avdDisk, setAvdDisk] = useState(4)
    const [avdProfiles, setAvdProfiles] = useState<AndroidDeviceProfileView[]>([])
    const [avdFormError, setAvdFormError] = useState('')
    const [avdBusy, setAvdBusy] = useState('')
    const [headlessLaunch, setHeadlessLaunch] = useState(true)
    const [avdError, setAvdError] = useState('')
    const [avdNotice, setAvdNotice] = useState('')
    const [avdRenameTarget, setAvdRenameTarget] = useState<AndroidAvdView | null>(null)
    const [avdRenameName, setAvdRenameName] = useState('')

    // #165：Appium 一键下载安装与服务启停。
    const appium = useLoad<{ status: AppiumStatusView }>(() => call('/tp/api/app/appium/status'), [])
    const appiumInfo = appium.data?.status ?? null
    const [appiumBusy, setAppiumBusy] = useState(false)
    const [appiumError, setAppiumError] = useState('')
    useEffect(() => {
      if (appiumInfo?.installJob.status !== 'installing') return
      const timer = window.setInterval(() => {
        appium.reload()
      }, 2000)
      return () => window.clearInterval(timer)
    }, [appiumInfo?.installJob.status])
    const installAppium = async (): Promise<void> => {
      setAppiumError('')
      setAppiumBusy(true)
      try {
        await call('/tp/api/app/appium/install', { method: 'POST', body: '{}' })
        appium.reload()
      } catch (err) {
        setAppiumError(toErrorMessage(err))
      } finally {
        setAppiumBusy(false)
      }
    }
    const toggleAppiumServer = async (): Promise<void> => {
      setAppiumError('')
      setAppiumBusy(true)
      try {
        const endpoint = appiumInfo?.serverRunning ? '/tp/api/app/appium/stop' : '/tp/api/app/appium/start'
        await call(endpoint, { method: 'POST', body: '{}' })
        appium.reload()
      } catch (err) {
        setAppiumError(toErrorMessage(err))
      } finally {
        setAppiumBusy(false)
      }
    }

    // #111：AVD 启动/停止会话（任务进度、adb 连接状态、启动日志）。
    const sessions = useLoad<{ sessions: AndroidSessionView[] }>(() => call('/tp/api/android/sessions'), [])
    const sessionItems = sessions.data?.sessions ?? []
    const [avdJob, setAvdJob] = useState<AndroidSessionJobView | null>(null)
    const [avdJobOpen, setAvdJobOpen] = useState(false)
    const [avdLogTarget, setAvdLogTarget] = useState<{ name: string; path: string; tail: string } | null>(null)
    const [avdLogBusy, setAvdLogBusy] = useState('')

    useEffect(() => {
      if (!avdJob) return
      const jobId = avdJob.id
      let cancelled = false
      let finished = false
      const tick = async (): Promise<void> => {
        if (cancelled || finished) return
        try {
          const next = (await call('/tp/api/android/jobs/' + jobId)) as { job: AndroidSessionJobView }
          if (cancelled) return
          setAvdJob(next.job)
          if (next.job.status === 'succeeded') {
            finished = true
            reloadAvdSources()
            sessions.reload()
            const serial = next.job.result === null ? '' : next.job.result.serial
            setAvdNotice(
              '虚拟设备「' +
                next.job.avdName +
                '」已启动' +
                (serial === '' ? '' : '：' + serial) +
                '，可在「模拟器与设备」中查看连接状态。',
            )
            return
          }
          if (next.job.status === 'failed' || next.job.status === 'canceled') {
            finished = true
            reloadAvdSources()
            sessions.reload()
            if (next.job.status === 'failed')
              setAvdError(
                next.job.error === null || next.job.error === ''
                  ? next.job.message || '启动失败，请查看日志。'
                  : next.job.error,
              )
            return
          }
        } catch {
          // 网络抖动时继续轮询，避免启动状态卡在「启动中」。
        }
        if (!cancelled)
          setTimeout(() => {
            void tick()
          }, 1500)
      }
      const timer = setTimeout(() => {
        void tick()
      }, 1200)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    }, [avdJob?.id])

    // #147：APK 安装、HTTPS 下载安装、卸载与全局拖拽安装。
    const connectedDevices: Array<{ serial: string; label: string }> = []
    const seenSerials = new Set<string>()
    for (const session of sessionItems) {
      if (session.state === 'online' && session.serial && !seenSerials.has(session.serial)) {
        seenSerials.add(session.serial)
        connectedDevices.push({ serial: session.serial, label: session.name + ' (' + session.serial + ')' })
      }
    }
    for (const dev of deviceItems) {
      if (dev.status === 'online' && dev.serial && !seenSerials.has(dev.serial)) {
        seenSerials.add(dev.serial)
        connectedDevices.push({ serial: dev.serial, label: dev.name + ' (' + dev.serial + ')' })
      }
    }
    const [apkSerial, setApkSerial] = useState('')
    const [apkMode, setApkMode] = useState<'local' | 'url'>('local')
    const [apkPathInput, setApkPathInput] = useState('')
    const [apkUrlInput, setApkUrlInput] = useState('')
    const [apkInstalling, setApkInstalling] = useState(false)
    const [apkError, setApkError] = useState('')
    const [apkResult, setApkResult] = useState<AndroidAppInstallResultView | null>(null)
    const [apkJob, setApkJob] = useState<AndroidAppJobView | null>(null)
    const [apkUninstallPkg, setApkUninstallPkg] = useState('')
    const [apkUninstalling, setApkUninstalling] = useState(false)
    const [apkNotice, setApkNotice] = useState('')

    useEffect(() => {
      if (connectedDevices.length === 0) {
        if (apkSerial !== '') setApkSerial('')
        return
      }
      if (!connectedDevices.some((item) => item.serial === apkSerial)) {
        setApkSerial(connectedDevices[0].serial)
      }
    }, [connectedDevices.map((d) => d.serial).join('|'), apkSerial])

    useEffect(() => {
      if (typeof window === 'undefined') return
      const current = connectedDevices.find((item) => item.serial === apkSerial) ?? null
      window.__tpSelectedAndroidDevice = current
    }, [apkSerial, connectedDevices.map((d) => d.serial + ':' + d.label).join('|')])

    useEffect(() => {
      if (!apkJob) return
      const jobId = apkJob.id
      let cancelled = false
      let finished = false
      const tick = async (): Promise<void> => {
        if (cancelled || finished) return
        try {
          const next = (await call('/tp/api/android/jobs/' + jobId)) as { job: AndroidAppJobView }
          if (cancelled) return
          setApkJob(next.job)
          if (next.job.status === 'succeeded') {
            finished = true
            setApkInstalling(false)
            if (next.job.result) {
              setApkResult(next.job.result)
              if (next.job.result.packageName) setApkUninstallPkg(next.job.result.packageName)
            }
            setApkNotice(next.job.message || 'APK 下载并安装成功')
            return
          }
          if (next.job.status === 'failed' || next.job.status === 'canceled') {
            finished = true
            setApkInstalling(false)
            if (next.job.status === 'failed') {
              setApkError(next.job.error || next.job.message || '下载安装失败')
            } else {
              setApkNotice('已取消 APK 下载安装，临时文件已清理。')
            }
            return
          }
        } catch {
          // 轮询遇到网络抖动时继续重试
        }
        if (!cancelled)
          setTimeout(() => {
            void tick()
          }, 1000)
      }
      const timer = setTimeout(() => {
        void tick()
      }, 800)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    }, [apkJob?.id])

    const runApkInstall = async (override?: {
      serial?: string
      apkPath?: string
      fileName?: string
      base64?: string
    }): Promise<void> => {
      const targetSerial = (override?.serial ?? apkSerial).trim()
      if (!targetSerial) {
        setApkError('请先连接并选择目标设备（可在下方启动模拟器或到设备管理连接真机）。')
        return
      }
      setApkError('')
      setApkNotice('')
      setApkResult(null)
      setApkJob(null)
      setApkInstalling(true)
      try {
        if (override?.base64 && override.fileName) {
          const res = (await call('/tp/api/android/apps/install', {
            method: 'POST',
            body: JSON.stringify({ serial: targetSerial, fileName: override.fileName, base64: override.base64 }),
          })) as { result: AndroidAppInstallResultView }
          setApkResult(res.result)
          if (res.result.packageName) setApkUninstallPkg(res.result.packageName)
          setApkNotice('拖拽安装完成')
          setApkInstalling(false)
          return
        }
        if (override?.apkPath || apkMode === 'local') {
          const pathToUse = (override?.apkPath ?? apkPathInput).trim()
          const res = (await call('/tp/api/android/apps/install', {
            method: 'POST',
            body: JSON.stringify({ serial: targetSerial, apkPath: pathToUse }),
          })) as { result: AndroidAppInstallResultView }
          setApkResult(res.result)
          if (res.result.packageName) setApkUninstallPkg(res.result.packageName)
          setApkNotice('APK 安装完成')
          setApkInstalling(false)
          return
        }
        const res = (await call('/tp/api/android/apps/install', {
          method: 'POST',
          body: JSON.stringify({ serial: targetSerial, url: apkUrlInput.trim() }),
        })) as { job: AndroidAppJobView }
        setApkJob(res.job)
      } catch (cause) {
        setApkError(toErrorMessage(cause))
        setApkInstalling(false)
      }
    }

    const cancelApkJob = async (): Promise<void> => {
      if (!apkJob) return
      try {
        const next = (await call('/tp/api/android/jobs/' + apkJob.id + '/cancel', { method: 'POST' })) as {
          job: AndroidAppJobView
        }
        setApkJob(next.job)
        setApkInstalling(false)
        setApkNotice('已取消 APK 下载安装，临时文件已清理。')
      } catch (cause) {
        setApkError(toErrorMessage(cause))
      }
    }

    const uninstallApk = async (): Promise<void> => {
      const targetSerial = apkSerial.trim()
      const pkg = apkUninstallPkg.trim()
      if (!targetSerial || !pkg) return
      const confirmed = await confirmDialog(`确认要从设备 ${targetSerial} 卸载应用「${pkg}」吗？`, {
        title: '卸载应用',
        confirmLabel: '卸载',
        danger: true,
      })
      if (!confirmed) return
      setApkUninstalling(true)
      setApkError('')
      setApkNotice('')
      try {
        const res = (await call('/tp/api/android/apps/uninstall', {
          method: 'POST',
          body: JSON.stringify({ serial: targetSerial, packageName: pkg }),
        })) as { result: { packageName: string; durationMs: number } }
        setApkNotice(`已卸载 ${res.result.packageName}（耗时 ${res.result.durationMs} ms）`)
        if (apkResult?.packageName === res.result.packageName) setApkResult(null)
      } catch (cause) {
        setApkError(toErrorMessage(cause))
      } finally {
        setApkUninstalling(false)
      }
    }

    usePageAction<{ fileName: string; apkPath?: string; base64?: string }>('apk-drop', (payload) => {
      if (!payload) return
      setApkMode('local')
      if (payload.apkPath) setApkPathInput(payload.apkPath)
      else if (payload.fileName) setApkPathInput(payload.fileName)
      const targetSerial = apkSerial || connectedDevices[0]?.serial || ''
      if (!targetSerial) {
        setApkError(
          '已接收 APK「' + payload.fileName + '」，但当前没有已连接的可用设备；请先启动模拟器或连接设备后再试。',
        )
        return
      }
      if (payload.apkPath) {
        void runApkInstall({ serial: targetSerial, apkPath: payload.apkPath })
      } else if (payload.base64) {
        void runApkInstall({ serial: targetSerial, fileName: payload.fileName, base64: payload.base64 })
      }
    })

    const avdNamePattern = /^[A-Za-z0-9._-]{1,48}$/
    const avdSourceLabel = (source: string): string => (source === 'android-studio' ? 'Android Studio' : '本插件')
    const avdImageLabel = (avd: AndroidAvdView): string => {
      if (avd.imageId === null) return '未配置镜像'
      const parts = avd.imageId.split(';')
      const tag = parts[2] ?? ''
      const abi = parts[3] ?? avd.abi ?? ''
      const target = avd.target === null ? '' : avd.target.replace('android-', 'API ') + ' · '
      return target + imageTagLabel(tag) + (abi === '' ? '' : ' · ' + abi)
    }
    const sessionFor = (name: string): AndroidSessionView | null =>
      sessionItems.find((item) => item.name === name) ?? null
    const avdJobActive = avdJob !== null && (avdJob.status === 'pending' || avdJob.status === 'running')
    const sessionStateLabel = (session: AndroidSessionView): string =>
      session.state === 'online'
        ? '已连接'
        : session.state === 'orphan'
          ? '孤儿进程'
          : session.state === 'offline'
            ? '已离线'
            : '等待开机'
    const sessionStateTone = (session: AndroidSessionView): string =>
      session.state === 'online'
        ? 'tp-badge-confirmed'
        : session.state === 'orphan'
          ? 'tp-badge-failed'
          : session.state === 'offline'
            ? 'tp-badge-draft'
            : 'tp-badge-running'
    const elapsedText = (ms: number | null): string => {
      if (ms === null) return '—'
      if (ms < 60_000) return Math.max(1, Math.round(ms / 1000)) + ' 秒'
      return Math.floor(ms / 60_000) + ' 分 ' + Math.round((ms % 60_000) / 1000) + ' 秒'
    }
    const avdRuntimeLabel = (avd: AndroidAvdView): string => {
      const session = sessionFor(avd.name)
      if (avdJobActive && avdJob !== null && avdJob.avdName === avd.name)
        return avdJob.stage === 'booting' ? '等待开机' : '启动中'
      if (session !== null) return sessionStateLabel(session)
      return avd.running ? '运行中' : '已停止'
    }
    const avdRuntimeTone = (avd: AndroidAvdView): string => {
      const session = sessionFor(avd.name)
      if (avdJobActive && avdJob !== null && avdJob.avdName === avd.name) return 'tp-badge-running'
      if (session !== null) return sessionStateTone(session)
      return avd.running ? 'tp-badge-running' : 'tp-badge-draft'
    }
    const avdRunning = (avd: AndroidAvdView): boolean => avd.running || sessionFor(avd.name) !== null
    const avdSessionHint = (name: string): string | null => {
      const session = sessionFor(name)
      return session === null ? null : (session.serial ?? '—') + ' · ' + sessionStateLabel(session)
    }
    const visibleAvds = avdItems.filter((avd) => {
      if (avdTab === 'running' && !avd.running) return false
      if (avdTab === 'studio' && avd.source !== 'android-studio') return false
      const keyword = avdQuery.trim().toLowerCase()
      if (keyword === '') return true
      return (
        avd.name.toLowerCase().includes(keyword) ||
        (avd.imageId ?? '').toLowerCase().includes(keyword) ||
        (avd.deviceProfile ?? '').toLowerCase().includes(keyword)
      )
    })
    const avdNameError = (() => {
      const value = avdName.trim()
      if (value === '') return '请输入虚拟设备名称。'
      if (!avdNamePattern.test(value)) return '名称仅允许字母、数字、点、下划线与短横线，长度 1–48 个字符。'
      if (avdItems.some((item) => item.name.toLowerCase() === value.toLowerCase()))
        return '已存在同名虚拟设备「' + value + '」，请更换名称。'
      return ''
    })()
    const avdRenameError = (() => {
      if (avdRenameTarget === null) return ''
      const value = avdRenameName.trim()
      if (value === '') return '请输入新名称。'
      if (!avdNamePattern.test(value)) return '名称仅允许字母、数字、点、下划线与短横线，长度 1–48 个字符。'
      if (value !== avdRenameTarget.name && avdItems.some((item) => item.name.toLowerCase() === value.toLowerCase()))
        return '已存在同名虚拟设备「' + value + '」，请更换名称。'
      return ''
    })()
    const reloadAvdSources = (): void => {
      avds.reload()
      images.reload()
    }
    const openAvdCreate = (): void => {
      setAvdCreateOpen(true)
      setAvdCreateStep(0)
      setAvdName('')
      setAvdFormError('')
      setAvdImageId(installedImageItems.length > 0 ? installedImageItems[0].id : '')
      setAvdProfile('')
      setAvdRam(4096)
      setAvdDisk(4)
      void (async () => {
        try {
          const result = (await call('/tp/api/android/device-profiles')) as { profiles: AndroidDeviceProfileView[] }
          setAvdProfiles(result.profiles)
          const preferredProfile =
            result.profiles.find((profile) => profile.id === 'medium_phone') ?? result.profiles[0]
          setAvdProfile(preferredProfile === undefined ? '' : preferredProfile.id)
        } catch (cause) {
          setAvdFormError(toErrorMessage(cause))
        }
      })()
    }
    const createAvd = async (): Promise<void> => {
      if (avdNameError !== '') {
        setAvdFormError(avdNameError)
        setAvdCreateStep(0)
        return
      }
      if (avdImageId === '') {
        setAvdFormError('请先安装至少一个 Android 系统镜像。')
        return
      }
      if (avdProfile === '') {
        setAvdFormError('请选择机型档案。')
        return
      }
      setAvdBusy('create')
      setAvdFormError('')
      try {
        const created = (await call('/tp/api/android/avds', {
          method: 'POST',
          body: JSON.stringify({
            name: avdName.trim(),
            imageId: avdImageId,
            deviceProfile: avdProfile,
            ramMb: avdRam,
            diskGb: avdDisk,
          }),
        })) as { avd: AndroidAvdView }
        setAvdCreateOpen(false)
        setAvdError('')
        setAvdNotice('已创建虚拟设备「' + created.avd.name + '」，可在列表中查看参数或设为当前工作区的默认设备。')
        reloadAvdSources()
      } catch (cause) {
        setAvdFormError(toErrorMessage(cause))
      } finally {
        setAvdBusy('')
      }
    }
    const submitAvdRename = async (): Promise<void> => {
      if (avdRenameTarget === null) return
      if (avdRenameError !== '') {
        setAvdError(avdRenameError)
        return
      }
      setAvdBusy('rename')
      setAvdError('')
      try {
        await call('/tp/api/android/avds/' + encodeURIComponent(avdRenameTarget.name), {
          method: 'PATCH',
          body: JSON.stringify({ name: avdRenameName.trim() }),
        })
        setAvdNotice('已将虚拟设备「' + avdRenameTarget.name + '」改名为「' + avdRenameName.trim() + '」。')
        setAvdRenameTarget(null)
        reloadAvdSources()
      } catch (cause) {
        setAvdError(toErrorMessage(cause))
      } finally {
        setAvdBusy('')
      }
    }
    const removeAvd = async (avd: AndroidAvdView): Promise<void> => {
      const confirmed = await confirmDialog(
        '删除虚拟设备「' +
          avd.name +
          '」会一并删除其数据分区（' +
          (avd.diskGb === null ? '未知大小' : avd.diskGb + ' GB') +
          '），删除后不可恢复' +
          (avd.source === 'android-studio' ? '，且会同时从 Android Studio 的设备列表中移除' : '') +
          '。',
        { title: '删除虚拟设备', confirmLabel: '删除', danger: true },
      )
      if (!confirmed) return
      setAvdBusy('remove')
      setAvdError('')
      setAvdNotice('')
      try {
        await call('/tp/api/android/avds/' + encodeURIComponent(avd.name), { method: 'DELETE' })
        setAvdNotice('已删除虚拟设备「' + avd.name + '」，列表与磁盘目录已同步清理。')
        reloadAvdSources()
      } catch (cause) {
        setAvdError(toErrorMessage(cause))
      } finally {
        setAvdBusy('')
      }
    }
    const setAvdDefault = async (avd: AndroidAvdView): Promise<void> => {
      setAvdBusy('default')
      setAvdError('')
      setAvdNotice('')
      try {
        await call('/tp/api/android/avds/' + encodeURIComponent(avd.name) + '/default', { method: 'POST' })
        setAvdNotice('已将「' + avd.name + '」设为当前工作区的默认虚拟设备。')
        avds.reload()
      } catch (cause) {
        setAvdError(toErrorMessage(cause))
      } finally {
        setAvdBusy('')
      }
    }
    // #111：启动 / 停止 AVD，轮询启动任务并通过 adb 确认开机完成。
    const startAvd = async (avd: AndroidAvdView): Promise<void> => {
      if (!ready) {
        setAvdError('启动虚拟设备需要 cmdline-tools、platform-tools 与 emulator，请先安装 Android 运行环境。')
        return
      }
      setAvdBusy('start:' + avd.name)
      setAvdError('')
      setAvdNotice('')
      try {
        const created = (await call('/tp/api/android/avds/' + encodeURIComponent(avd.name) + '/start', {
          method: 'POST',
          body: JSON.stringify({ headless: headlessLaunch }),
        })) as { job: AndroidSessionJobView }
        setAvdJob(created.job)
        setAvdJobOpen(true)
      } catch (cause) {
        setAvdError(toErrorMessage(cause))
        sessions.reload()
      } finally {
        setAvdBusy('')
      }
    }
    const stopAvd = async (name: string): Promise<void> => {
      const confirmed = await confirmDialog(
        '停止虚拟设备「' + name + '」会结束模拟器进程并清理 adb 会话，设备数据分区与已安装应用会保留。',
        { title: '停止虚拟设备', confirmLabel: '停止', danger: true },
      )
      if (!confirmed) return
      setAvdBusy('stop:' + name)
      setAvdError('')
      setAvdNotice('')
      try {
        const result = (await call('/tp/api/android/avds/' + encodeURIComponent(name) + '/stop', {
          method: 'POST',
        })) as { result: { stopped: boolean; forced: boolean; serial: string | null } }
        setAvdNotice(
          result.result.forced
            ? '已强制结束虚拟设备「' + name + '」的模拟器进程，adb 会话已清理。'
            : '已停止虚拟设备「' + name + '」，模拟器进程与 adb 会话已清理。',
        )
        reloadAvdSources()
        sessions.reload()
      } catch (cause) {
        setAvdError(toErrorMessage(cause))
        reloadAvdSources()
        sessions.reload()
      } finally {
        setAvdBusy('')
      }
    }
    const openAvdLog = async (name: string): Promise<void> => {
      setAvdLogBusy(name)
      try {
        const result = (await call('/tp/api/android/sessions/' + encodeURIComponent(name) + '/log')) as {
          path: string
          tail: string
        }
        setAvdLogTarget({ name, path: result.path, tail: result.tail })
      } catch (cause) {
        if (avdJob !== null && avdJob.logPath !== null) {
          setAvdLogTarget({ name, path: avdJob.logPath, tail: avdJob.logs.join('\n') })
        } else {
          setAvdError(toErrorMessage(cause))
        }
      } finally {
        setAvdLogBusy('')
      }
    }
    const cancelAvdJob = async (): Promise<void> => {
      if (!avdJob) return
      try {
        const next = (await call('/tp/api/android/jobs/' + avdJob.id + '/cancel', { method: 'POST' })) as {
          job: AndroidSessionJobView
        }
        setAvdJob(next.job)
        sessions.reload()
      } catch (cause) {
        setAvdError(toErrorMessage(cause))
      }
    }

    const rows: Array<{
      key: string
      label: string
      value: string
      fullPath?: string
      status: string
      tone: string
      copy: string | null
    }> =
      info === null
        ? []
        : [
            {
              key: 'java',
              label: 'Java 运行环境',
              value: info.java.available ? info.java.version + ' · ' + shortRepoPath(info.java.path) : '未检测到 Java',
              fullPath: info.java.available ? info.java.path : undefined,
              status: info.java.available ? (info.java.compatible ? '可用' : '版本过低') : '缺失',
              tone: info.java.available && info.java.compatible ? 'tp-badge-confirmed' : 'tp-badge-draft',
              copy: info.java.available ? info.java.path : null,
            },
            {
              key: 'sdk',
              label: 'SDK 根目录',
              value: shortRepoPath(info.sdk.root),
              fullPath: info.sdk.root,
              status: info.sdk.exists ? (info.sdk.managed ? '插件自管' : '复用已有') : '待创建',
              tone: info.sdk.exists ? 'tp-badge-confirmed' : 'tp-badge-draft',
              copy: info.sdk.root,
            },
            {
              key: 'cmdline-tools',
              label: 'cmdline-tools',
              value: info.sdk.sdkmanager ? shortRepoPath(info.sdk.sdkmanager) : '未安装',
              fullPath: info.sdk.sdkmanager ?? undefined,
              status: info.sdk.sdkmanager ? '可用' : '缺失',
              tone: info.sdk.sdkmanager ? 'tp-badge-confirmed' : 'tp-badge-draft',
              copy: null,
            },
            {
              key: 'platform-tools',
              label: 'platform-tools · adb',
              value: info.sdk.adb ? shortRepoPath(info.sdk.adb) : '未安装',
              fullPath: info.sdk.adb ?? undefined,
              status: info.sdk.platformTools ? '可用' : '缺失',
              tone: info.sdk.platformTools ? 'tp-badge-confirmed' : 'tp-badge-draft',
              copy: null,
            },
            {
              key: 'emulator',
              label: 'emulator',
              value: info.sdk.emulator ? shortRepoPath(info.sdk.emulator) : '未安装',
              fullPath: info.sdk.emulator ?? undefined,
              status: info.sdk.emulator ? '可用' : '缺失',
              tone: info.sdk.emulator ? 'tp-badge-confirmed' : 'tp-badge-draft',
              copy: null,
            },
            {
              key: 'scrcpy',
              label: 'scrcpy（投屏）',
              value: info.scrcpy.path ? shortRepoPath(info.scrcpy.path) : '未检测到',
              fullPath: info.scrcpy.path ?? undefined,
              status: info.scrcpy.available ? '可用' : '缺失',
              tone: info.scrcpy.available ? 'tp-badge-confirmed' : 'tp-badge-draft',
              copy: null,
            },
          ]

    const pagedImages = usePaged(visibleImages)
    const pagedAvds = usePaged(visibleAvds)
    const pagedDevices = usePaged(deviceItems)
    const pagedSessions = usePaged(sessionItems)
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: devices.error ?? toolchain.error ?? (installError || null) }),
      h(PageHead, {
        moduleId: 'app',
        title: '环境与模拟',
        subtitle: '管理 Android 运行环境、系统镜像、虚拟设备（AVD）与已登记设备；可一键检测并引导安装官方命令行工具。',
        actions: h(
          'div',
          { className: 'tp-table-actions' },
          h(
            Button,
            {
              onClick: () => {
                toolchain.reload()
                devices.reload()
                appium.reload()
              },
            },
            '刷新',
          ),
          h(NavButton, { moduleId: 'app', pageId: 'devices' }, '去设备管理'),
        ),
      }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '运行中模拟器', value: String(sessionItems.length) }),
        h(StatCard, { label: '已登记设备', value: String(deviceItems.length) }),
        h(StatCard, { label: '在线设备', value: String(onlineDevices) }),
        h(StatCard, { label: '运行环境能力', value: capabilityLabel, hint: capabilityHint }),
      ),
      h(ApkInstallPanel, {
        connectedDevices,
        apkSerial,
        setApkSerial,
        apkMode,
        setApkMode,
        apkPathInput,
        setApkPathInput,
        apkUrlInput,
        setApkUrlInput,
        apkInstalling,
        apkJob,
        apkResult,
        apkError,
        setApkError,
        apkNotice,
        apkUninstallPkg,
        setApkUninstallPkg,
        apkUninstalling,
        runApkInstall: () => {
          void runApkInstall()
        },
        cancelApkJob: () => {
          void cancelApkJob()
        },
        uninstallApk: () => {
          void uninstallApk()
        },
        formatMs,
      }),
      h(AppiumEnginePanel, {
        appiumInfo,
        appiumBusy,
        appiumError,
        installAppium: () => {
          void installAppium()
        },
        toggleAppiumServer: () => {
          void toggleAppiumServer()
        },
      }),
      h(AppProfilesPanel),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '运行环境能力'),
          h(
            'span',
            { className: 'tp-hint', title: info ? info.sdk.root : undefined },
            info === null
              ? '正在探测本机 Android 工具链…'
              : 'SDK 位于 ' + shortRepoPath(info.sdk.root) + ' · 平台 ' + info.platform + '/' + info.arch,
          ),
        ),
        h(
          'div',
          { className: 'tp-stack tp-px-4 tp-py-3' },
          h(
            'div',
            { className: 'tp-row tp-flex-wrap' },
            h(Button, { size: 'sm', onClick: () => toolchain.reload() }, '刷新'),
            h(
              Button,
              {
                size: 'sm',
                disabled: ready || installing || (info !== null && !javaReady),
                title: ready
                  ? 'Android 运行环境已就绪'
                  : info !== null && !javaReady
                    ? '需要先配置 JDK 17 及以上版本，请点「安装指引」'
                    : '下载并安装 cmdline-tools、platform-tools 与 emulator',
                onClick: openInstall,
              },
              installing ? '安装中…' : '安装运行环境',
            ),
            h(Button, { size: 'sm', onClick: () => setGuideOpen(true) }, '安装指引'),
          ),
          info !== null && !javaReady
            ? h(
                'div',
                { className: 'tp-hint' },
                '当前 Java 版本不满足 JDK 17 及以上要求，无法安装 Android 工具链；请点「安装指引」选择一个本机可用的 JDK，或安装 openjdk@21。',
              )
            : null,
          info !== null && info.hints.length > 0
            ? h('div', { className: 'tp-hint' }, '待处理：' + info.hints.join('；'))
            : null,
          installError && !licenseOpen && !jobOpen ? h('div', { className: 'tp-field-err' }, installError) : null,
          info === null
            ? h(Empty, {
                text: toolchain.loading ? '正在探测运行环境…' : '未能获取运行环境信息',
                hint: '点「刷新」重新探测。',
              })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'app-env-capabilities',
                  narrowMode: 'table',
                  columns: [
                    { label: '能力项', width: '24%', align: 'left' },
                    { label: '检测结果', width: '58%', align: 'left' },
                    { label: '状态', width: '18%', align: 'center', compact: true },
                  ],
                },
                h(
                  'tbody',
                  null,
                  rows.map((row) =>
                    h(
                      'tr',
                      { key: row.key },
                      h('td', null, row.label),
                      h(
                        'td',
                        {
                          className: 'tp-mono tp-break-all',
                          title: row.copy ? `${row.fullPath ?? row.value}（点击或按回车复制完整路径）` : row.fullPath,
                          role: row.copy ? 'button' : undefined,
                          tabIndex: row.copy ? 0 : undefined,
                          'aria-label': row.copy ? `复制${row.label}路径` : undefined,
                          style: { cursor: row.copy ? 'pointer' : undefined },
                          onClick: row.copy ? () => copyText(row.copy as string) : undefined,
                          onKeyDown: row.copy
                            ? (event: React.KeyboardEvent<HTMLTableCellElement>) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault()
                                  copyText(row.copy as string)
                                }
                              }
                            : undefined,
                        },
                        row.value,
                      ),
                      h('td', null, h('span', { className: 'tp-badge ' + row.tone }, row.status)),
                    ),
                  ),
                ),
              ),
        ),
      ),
      h(
        'div',
        { className: 'tp-panel', id: 'tp-android-images' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, 'Android 系统镜像'),
          h(
            'span',
            { className: 'tp-hint' },
            catalog === null
              ? '正在读取镜像目录…'
              : '稳定渠道 · ' +
                  catalog.abi +
                  ' · 磁盘剩余 ' +
                  freeDiskText +
                  ' · 已安装 ' +
                  catalog.installed.length +
                  ' 个',
          ),
        ),
        h(
          'div',
          { className: 'tp-stack tp-px-4 tp-py-3' },
          h(
            'div',
            { className: 'tp-row tp-flex-wrap' },
            h(Seg, {
              value: imageTab,
              items: [
                { value: 'available', label: '可下载' },
                { value: 'installed', label: '已安装' },
                { value: 'all', label: '全部' },
              ],
              onChange: (value: string) => setImageTab(value as 'available' | 'installed' | 'all'),
            }),
            h('input', {
              value: imageQuery,
              placeholder: '搜索 API 级别或镜像类型',
              style: { maxWidth: '240px' },
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setImageQuery(event.target.value),
            }),
            h(Button, { size: 'sm', onClick: () => images.reload() }, '刷新'),
          ),
          catalog !== null && catalog.hints.length > 0
            ? h('div', { className: 'tp-hint' }, catalog.hints.join('；'))
            : null,
          imageNotice !== '' ? h('div', { className: 'tp-hint' }, imageNotice) : null,
          imageError !== '' ? h('div', { className: 'tp-field-err' }, imageError) : null,
          images.loading && catalog === null
            ? h(Empty, { text: '正在读取系统镜像目录…' })
            : catalog === null
              ? h(Empty, { text: '未能读取系统镜像目录', hint: '点「刷新」重试。' })
              : !catalog.sdkReady
                ? h(Empty, {
                    text: '未安装 Android 运行环境',
                    hint: '先安装 cmdline-tools、platform-tools 与 emulator，完成后即可下载系统镜像。',
                    action: h(Button, { size: 'sm', variant: 'default', onClick: openInstall }, '安装运行环境'),
                  })
                : visibleImages.length === 0
                  ? h(Empty, {
                      text: imageQuery.trim() !== '' ? '没有匹配的系统镜像' : '暂无可显示的系统镜像',
                      hint:
                        imageQuery.trim() !== ''
                          ? '尝试清空搜索关键词或切换筛选。'
                          : '可点「刷新」重新拉取稳定渠道目录。',
                    })
                  : h(
                      TableFrame,
                      {
                        className: 'tp-table',
                        tableId: 'app-android-images',
                        columns: [
                          { label: 'API', width: '12%', align: 'left', compact: true, narrow: 'secondary' },
                          { label: '镜像类型', width: '24%', align: 'left', narrow: 'primary' },
                          { label: 'ABI', width: '16%', align: 'left', compact: true, narrow: 'hidden' },
                          { label: '占用', width: '14%', align: 'right', compact: true, narrow: 'secondary' },
                          { label: '状态', width: '16%', align: 'center', compact: true, narrow: 'badge' },
                          { label: '操作', width: '18%', align: 'center' },
                        ],
                      },
                      h(
                        'tbody',
                        null,
                        pagedImages.items.map((image) => {
                          const rowBusy = imageJobActive && imageJob !== null && imageJob.imageId === image.id
                          const rowFailed =
                            imageJob !== null && imageJob.imageId === image.id && imageJob.status === 'failed'
                          const usedBy = image.usedByAvds.length
                          return h(
                            'tr',
                            { key: image.id },
                            h('td', { className: 'tp-mono' }, 'API ' + image.apiLevel),
                            h('td', null, imageTagLabel(image.tag)),
                            h('td', { className: 'tp-mono' }, image.abi),
                            h('td', null, image.installed ? formatBytes(image.sizeBytes) : '按下载包计'),
                            h(
                              'td',
                              null,
                              rowBusy && imageJob !== null
                                ? h(
                                    'div',
                                    { style: { minWidth: '180px' } },
                                    h(
                                      'div',
                                      { className: 'tp-progress-label' },
                                      h('span', null, imageJob.message || '安装中'),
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
                                  )
                                : rowFailed
                                  ? h('span', { className: 'tp-field-err' }, '安装失败')
                                  : h(
                                      'span',
                                      {
                                        className:
                                          'tp-badge ' + (image.installed ? 'tp-badge-confirmed' : 'tp-badge-draft'),
                                      },
                                      image.installed ? '已安装' : '可下载',
                                    ),
                            ),
                            h(
                              'td',
                              null,
                              h(
                                'div',
                                { className: 'tp-table-actions' },
                                rowBusy && imageJob !== null
                                  ? h(
                                      Button,
                                      {
                                        size: 'sm',
                                        disabled: imageBusy === imageJob.id,
                                        onClick: () => {
                                          void cancelImageJob()
                                        },
                                      },
                                      '取消',
                                    )
                                  : image.installed
                                    ? h(
                                        'div',
                                        { className: 'tp-table-actions' },
                                        h(Button, { size: 'sm', onClick: () => setImageDetail(image) }, '详情'),
                                        h(
                                          Button,
                                          {
                                            size: 'sm',
                                            variant: 'danger',
                                            disabled: imageBusy === image.id || usedBy > 0,
                                            title:
                                              usedBy > 0
                                                ? '该镜像正被虚拟设备使用，请先删除或改配这些设备：' +
                                                  image.usedByAvds.join('、')
                                                : '删除该镜像并释放磁盘空间',
                                            onClick: () => {
                                              void removeImage(image)
                                            },
                                          },
                                          '删除',
                                        ),
                                      )
                                    : h(Button, { size: 'sm', onClick: () => openImageInstall(image) }, '下载'),
                              ),
                            ),
                          )
                        }),
                      ),
                    ),
          h(Pager, { page: pagedImages.page, total: visibleImages.length, onPage: pagedImages.setPage }),
        ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '虚拟设备'),
          h(
            'span',
            { className: 'tp-hint', title: avdCatalog ? avdCatalog.avdHome : undefined },
            avdCatalog === null
              ? '正在读取本机虚拟设备…'
              : '本机目录 ' +
                  shortRepoPath(avdCatalog.avdHome) +
                  ' · 共 ' +
                  avdItems.length +
                  ' 个' +
                  (avdCatalog.defaultAvd === null ? '' : ' · 默认 ' + avdCatalog.defaultAvd),
          ),
        ),
        h(
          'div',
          { className: 'tp-stack tp-px-4 tp-py-3' },
          h(
            'div',
            { className: 'tp-row tp-flex-wrap' },
            h(Seg, {
              value: avdTab,
              items: [
                { value: 'all', label: '全部' },
                { value: 'running', label: '运行中' },
                { value: 'studio', label: '来自 Android Studio' },
              ],
              onChange: (value: string) => setAvdTab(value as 'all' | 'running' | 'studio'),
            }),
            h('input', {
              value: avdQuery,
              placeholder: '搜索名称、镜像或机型',
              style: { maxWidth: '240px' },
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setAvdQuery(event.target.value),
            }),
            h(Button, { size: 'sm', onClick: reloadAvdSources }, '刷新'),
            h(
              Button,
              {
                size: 'sm',
                disabled: avdCatalog === null || !avdCatalog.sdkReady || installedImageItems.length === 0,
                title:
                  avdCatalog !== null && !avdCatalog.sdkReady
                    ? '请先安装 Android 运行环境'
                    : installedImageItems.length === 0
                      ? '请先下载并安装系统镜像'
                      : '新建虚拟设备',
                onClick: openAvdCreate,
              },
              '新建虚拟设备',
            ),
            h(
              'label',
              {
                className: 'tp-row tp-gap-1 tp-text-sm tp-cursor-pointer',
                style: { userSelect: 'none' },
                title:
                  '开启后使用 -no-window 启动模拟器，不在桌面弹出独立窗口，直接在「设备管理」与「设备工作台」内嵌显示',
              },
              h('input', {
                type: 'checkbox',
                checked: headlessLaunch,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setHeadlessLaunch(event.target.checked),
              }),
              h('span', null, '无窗口内嵌启动'),
            ),
          ),
          avdCatalog !== null && avdCatalog.hints.length > 0
            ? h('div', { className: 'tp-hint' }, avdCatalog.hints.join('；'))
            : null,
          avdNotice !== '' ? h('div', { className: 'tp-hint' }, avdNotice) : null,
          avdError !== '' ? h('div', { className: 'tp-field-err' }, avdError) : null,
          avds.loading && avdCatalog === null
            ? h(Empty, { text: '正在读取本机虚拟设备…' })
            : avdCatalog === null
              ? h(Empty, { text: '未能读取虚拟设备列表', hint: '点「刷新」重试。' })
              : !avdCatalog.sdkReady
                ? h(Empty, {
                    text: '未安装 Android 运行环境',
                    hint: '新建虚拟设备需要 avdmanager 与 emulator，请先安装运行环境。',
                    action: h(Button, { size: 'sm', variant: 'default', onClick: openInstall }, '安装运行环境'),
                  })
                : installedImageItems.length === 0
                  ? h(Empty, {
                      text: '暂无已安装的系统镜像',
                      hint: '虚拟设备需基于已安装的系统镜像创建，请先在「Android 系统镜像」下载安装。',
                      action: h(
                        Button,
                        {
                          size: 'sm',
                          variant: 'default',
                          onClick: () =>
                            document
                              .getElementById('tp-android-images')
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                        },
                        '去下载系统镜像',
                      ),
                    })
                  : visibleAvds.length === 0
                    ? h(Empty, {
                        text:
                          avdQuery.trim() !== ''
                            ? '没有匹配的虚拟设备'
                            : avdTab === 'running'
                              ? '当前没有运行中的虚拟设备'
                              : avdTab === 'studio'
                                ? '没有来自 Android Studio 的虚拟设备'
                                : '还没有虚拟设备',
                        hint:
                          avdQuery.trim() !== ''
                            ? '尝试清空搜索关键词或切换筛选。'
                            : '点「创建虚拟设备」按向导创建第一个虚拟设备。',
                      })
                    : h(
                        TableFrame,
                        {
                          className: 'tp-table',
                          tableId: 'app-avds-list',
                          columns: [
                            { label: '名称', width: '24%', align: 'left', narrow: 'primary' },
                            { label: '镜像', width: '18%', align: 'left', narrow: 'secondary' },
                            { label: '机型', width: '12%', align: 'left', narrow: 'secondary' },
                            { label: '内存 / 磁盘', width: '13%', align: 'right', compact: true, narrow: 'hidden' },
                            { label: '来源', width: '8%', align: 'center', compact: true, narrow: 'hidden' },
                            { label: '状态', width: '10%', align: 'center', compact: true, narrow: 'badge' },
                            { label: '操作', width: '15%', align: 'center' },
                          ],
                        },
                        h(
                          'tbody',
                          null,
                          pagedAvds.items.map((avd) =>
                            h(
                              'tr',
                              { key: avd.name },
                              h(
                                'td',
                                null,
                                h(
                                  'div',
                                  { className: 'tp-row-title-wrap' },
                                  h(
                                    'div',
                                    { className: 'tp-row tp-flex-nowrap' },
                                    h('span', { className: 'tp-mono tp-row-title-text', title: avd.name }, avd.name),
                                    avd.isDefault
                                      ? h('span', { className: 'tp-badge tp-badge-confirmed' }, '默认')
                                      : null,
                                  ),
                                  h(
                                    'div',
                                    { className: 'tp-hint tp-ellipsis', title: avd.path },
                                    shortRepoPath(avd.path),
                                  ),
                                  avdSessionHint(avd.name) === null
                                    ? null
                                    : h('div', { className: 'tp-hint tp-mono' }, avdSessionHint(avd.name)),
                                ),
                              ),
                              h('td', { title: avd.imageId ?? undefined }, avdImageLabel(avd)),
                              h('td', { className: 'tp-mono' }, avd.deviceProfile ?? '—'),
                              h(
                                'td',
                                { className: 'tp-mono' },
                                (avd.ramMb === null ? '—' : avd.ramMb + ' MB') +
                                  ' / ' +
                                  (avd.diskGb === null ? '—' : avd.diskGb + ' GB'),
                              ),
                              h(
                                'td',
                                null,
                                h(
                                  'span',
                                  {
                                    className:
                                      'tp-badge ' + (avd.source === 'plugin' ? 'tp-badge-draft' : 'tp-badge-confirmed'),
                                  },
                                  avdSourceLabel(avd.source),
                                ),
                              ),
                              h(
                                'td',
                                null,
                                h('span', { className: 'tp-badge ' + avdRuntimeTone(avd) }, avdRuntimeLabel(avd)),
                                avdJobActive &&
                                  avdJob !== null &&
                                  avdJob.avdName === avd.name &&
                                  avdJob.stage === 'booting'
                                  ? h('div', { className: 'tp-hint tp-mono' }, avdJob.percent + '%')
                                  : null,
                              ),
                              h(
                                'td',
                                { className: 'tp-table-actions' },
                                h(RowActions, {
                                  direct: [
                                    avdRunning(avd)
                                      ? {
                                          label: '停止',
                                          danger: true,
                                          disabled:
                                            avdBusy !== '' ||
                                            (avdJobActive && avdJob !== null && avdJob.avdName === avd.name),
                                          title: '停止该虚拟设备并清理 adb 会话',
                                          onClick: () => {
                                            void stopAvd(avd.name)
                                          },
                                        }
                                      : {
                                          label:
                                            avdJobActive && avdJob !== null && avdJob.avdName === avd.name
                                              ? '启动中…'
                                              : '启动',
                                          disabled: avdBusy !== '' || !ready,
                                          title: ready ? '启动该虚拟设备并等待开机完成' : '请先安装 Android 运行环境',
                                          onClick: () => {
                                            void startAvd(avd)
                                          },
                                        },
                                    {
                                      label: avdLogBusy === avd.name ? '日志…' : '日志',
                                      disabled: avdLogBusy === avd.name,
                                      title: '查看该虚拟设备最近一次启动日志',
                                      onClick: () => {
                                        void openAvdLog(avd.name)
                                      },
                                    },
                                  ],
                                  overflow: [
                                    avd.isDefault
                                      ? null
                                      : {
                                          label: '设为默认',
                                          disabled: avdBusy !== '',
                                          onClick: () => {
                                            void setAvdDefault(avd)
                                          },
                                        },
                                    {
                                      label: '改名',
                                      disabled: avdRunning(avd) || avdBusy !== '',
                                      title: avdRunning(avd) ? '虚拟设备运行中，请先停止后再改名' : '重命名该虚拟设备',
                                      onClick: () => {
                                        setAvdError('')
                                        setAvdRenameName(avd.name)
                                        setAvdRenameTarget(avd)
                                      },
                                    },
                                    {
                                      label: '删除',
                                      danger: true,
                                      disabled: avdRunning(avd) || avdBusy !== '',
                                      title: avdRunning(avd)
                                        ? '虚拟设备运行中，请先停止后再删除'
                                        : '删除该虚拟设备及其数据分区',
                                      onClick: () => {
                                        void removeAvd(avd)
                                      },
                                    },
                                  ],
                                }),
                              ),
                            ),
                          ),
                        ),
                      ),
          h(Pager, { page: pagedAvds.page, total: visibleAvds.length, onPage: pagedAvds.setPage }),
        ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '模拟器与设备'),
          h(
            'span',
            { className: 'tp-hint' },
            deviceItems.length + ' 台已登记 · ' + sessionItems.length + ' 台模拟器运行中',
          ),
        ),
        devices.loading && sessionItems.length === 0
          ? h(Empty, { text: '加载中…' })
          : deviceItems.length === 0 && sessionItems.length === 0
            ? h(Empty, {
                text: '暂无可用设备或运行中的模拟器',
                hint: '可在设备管理检测 adb 或手动登记设备，也可在虚拟设备列表中启动模拟器。',
                action: h(NavButton, { moduleId: 'app', pageId: 'devices', variant: 'default' }, '去设备管理'),
              })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'app-sim-devices',
                  columns: [
                    { label: '名称', width: '28%', align: 'left', narrow: 'primary' },
                    { label: '平台', width: '12%', align: 'center', compact: true, narrow: 'hidden' },
                    { label: '序列号', width: '24%', align: 'left', narrow: 'secondary' },
                    { label: '状态', width: '16%', align: 'center', compact: true, narrow: 'badge' },
                    { label: '操作', width: '20%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedDevices.items.map((device) =>
                    h(
                      'tr',
                      { key: device.id },
                      h('td', { className: 'tp-ellipsis', title: device.name }, device.name),
                      h('td', null, device.platform === 'ios' ? 'iOS' : 'Android'),
                      h('td', { className: 'tp-mono' }, device.serial || '—'),
                      h(
                        'td',
                        null,
                        h(
                          'span',
                          { className: 'tp-badge ' + (DEVICE_STATE_CLASS[device.status] ?? 'tp-badge-draft') },
                          DEVICE_STATUS_LABEL[device.status] ?? device.status,
                        ),
                      ),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-table-actions' },
                          h(
                            Button,
                            {
                              size: 'sm',
                              onClick: () =>
                                requestPageAction('app', 'device-workbench', 'select-device', { deviceId: device.id }),
                            },
                            '在工作台使用',
                          ),
                        ),
                      ),
                    ),
                  ),
                  sessionItems.map((session) =>
                    h(
                      'tr',
                      { key: 'session:' + session.name },
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-row tp-flex-wrap' },
                          h('span', null, session.name),
                          h('span', { className: 'tp-badge tp-badge-draft' }, '模拟器'),
                        ),
                        h('div', { className: 'tp-hint' }, '临时设备 · 未登记'),
                      ),
                      h('td', null, 'Android'),
                      h('td', { className: 'tp-mono' }, session.serial ?? '—'),
                      h(
                        'td',
                        null,
                        h(
                          'span',
                          { className: 'tp-badge ' + sessionStateTone(session) },
                          '模拟器 · ' + sessionStateLabel(session),
                        ),
                        session.warning === null ? null : h('div', { className: 'tp-hint' }, session.warning),
                      ),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-table-actions' },
                          h(
                            Button,
                            {
                              size: 'sm',
                              disabled: session.serial === null,
                              onClick: () =>
                                requestPageAction('app', 'device-workbench', 'select-device', {
                                  emulatorSerial: session.serial ?? '',
                                }),
                            },
                            '在工作台使用',
                          ),
                          h(
                            Button,
                            {
                              size: 'sm',
                              variant: 'danger',
                              disabled: avdBusy !== '',
                              onClick: () => {
                                void stopAvd(session.name)
                              },
                            },
                            '停止',
                          ),
                          h(
                            Button,
                            {
                              size: 'sm',
                              disabled: avdLogBusy === session.name,
                              onClick: () => {
                                void openAvdLog(session.name)
                              },
                            },
                            '日志',
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
        h(Pager, { page: pagedDevices.page, total: deviceItems.length, onPage: pagedDevices.setPage }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '模拟器运行会话'),
          h(
            'span',
            { className: 'tp-hint' },
            sessionItems.length === 0 ? '暂无运行中的模拟器' : sessionItems.length + ' 台模拟器进程',
          ),
        ),
        sessions.loading && sessionItems.length === 0
          ? h(Empty, { text: '加载中…' })
          : sessionItems.length === 0
            ? h(Empty, {
                text: '当前没有运行中的模拟器',
                hint: '在上方虚拟设备列表中点「启动」，开机完成后会在这里显示 adb 连接状态、启动耗时与日志入口。',
              })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'app-sim-sessions',
                  columns: [
                    { label: '名称', width: '28%', align: 'left', narrow: 'primary' },
                    { label: '序列号', width: '22%', align: 'left', narrow: 'secondary' },
                    { label: '状态', width: '16%', align: 'center', compact: true, narrow: 'badge' },
                    { label: '启动耗时', width: '14%', align: 'right', compact: true, narrow: 'secondary' },
                    { label: '操作', width: '20%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedSessions.items.map((session) =>
                    h(
                      'tr',
                      { key: 'live:' + session.name },
                      h(
                        'td',
                        null,
                        h('span', { className: 'tp-mono' }, session.name),
                        session.warning === null ? null : h('div', { className: 'tp-hint' }, session.warning),
                      ),
                      h('td', { className: 'tp-mono' }, session.serial ?? '—'),
                      h(
                        'td',
                        null,
                        h('span', { className: 'tp-badge ' + sessionStateTone(session) }, sessionStateLabel(session)),
                      ),
                      h('td', { className: 'tp-mono' }, elapsedText(session.elapsedMs)),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-table-actions' },
                          h(
                            Button,
                            {
                              size: 'sm',
                              disabled: avdLogBusy === session.name,
                              onClick: () => {
                                void openAvdLog(session.name)
                              },
                            },
                            '日志',
                          ),
                          h(
                            Button,
                            {
                              size: 'sm',
                              variant: 'danger',
                              disabled: avdBusy !== '',
                              onClick: () => {
                                void stopAvd(session.name)
                              },
                            },
                            session.state === 'orphan' ? '强制结束' : '停止',
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
        h(Pager, { page: pagedSessions.page, total: sessionItems.length, onPage: pagedSessions.setPage }),
      ),
      h(PortForwardingPanel, { sessionItems }),
      h(SimulatorModals, {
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
      }),
    )
  }

  return { AppEnvSimulatorPage }
}
