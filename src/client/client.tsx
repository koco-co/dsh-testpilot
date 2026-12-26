/**
 * testpilot client：DSH Web GUI 内的「TestPilot」单入口。
 *
 * 单文件产物：ModuleLoader factory 内 require('react')，不打包 React。
 * IA：左侧栏只注册一个入口；主面板顶部为模块菜单（功能测试 / 接口自动化 /
 *     Web 自动化 / APP 自动化 / 性能测试 / 数据库配置 / 缺陷管理 / 设置），
 *     左侧子菜单随激活模块切换；模块与子菜单显隐由 /tp/api/settings 持久化。
 * 数据来自 /tp/api（loopback + 本机令牌）。
 */

import { STYLE_ID, CSS_TEXT } from './styles.js'
import { dictionaries } from './locale.js'
import { createIconHelpers } from './icons.js'
import { createTableFrame } from './table.js'
import { type AiSessionTask, aiTaskPrompt, createPromptBuilders } from './prompts.js'
import { statusMeta, runStatusLabel, isRunActive, moduleHostKey, normalizeSettings, submenuKey, submenuVisible, setDefectModuleVisible, MODULES, type WorkbenchPageDef, type WorkbenchInitialView, type WorkbenchModuleDef, type WorkspaceSettingsData } from './workbench-config.js'
import { createDefectModule } from './modules/defect.js'
import { createDbModule } from './modules/db.js'
import { createScenarioModule } from './modules/scenario.js'
import { createPerfModule } from './modules/perf.js'
import { createAppModule } from './modules/app.js'
import { createWebModule } from './modules/web.js'
import { createApiModule } from './modules/api.js'
import { createFunctionalModule } from './modules/functional.js'
import { createRunDetailSection } from './modules/run-detail.js'
import { createRunsSection } from './modules/runs.js'
import type { RunRecord } from './modules/run-types.js'
import { parseHashRoute, buildHashRoute, createHashEntityHook } from './ui/hash-route.js'
import { copyText } from './ui/clipboard.js'
import { createQueryBar } from './ui/query-bar.js'
import { createToastSystem } from './ui/toast.js'
import { createErrorBoundaries, generateErrorCode, redactErrorMessage, type ErrorReportPayload } from './ui/error-boundary.js'
import { createRunDrawerSection } from './ui/run-drawer.js'
import { createUiPrimitives } from './ui/primitives.js'
import { createCommonComponents, jsonText, methodClass, shortRepoPath } from './ui/components.js'
import { createElementWrapper } from './ui/element-wrapper.js'
import { buildWeekTrend, createChartComponents, dayKey } from './ui/charts.js'
import { createWorkspaceSwitcher, type WorkspaceOption } from './ui/workspace-switcher.js'
import { createGlobalControls, recordRecentPage } from './ui/command-palette.js'
import { createGuidesSection } from './modules/guides.js'
import { createSettingsSection } from './modules/settings.js'
import { toErrorDetail, toErrorMessage, formatDate } from '../shared/utils.js'
import type { ImportedWorkspace, PendingRestoreNotice } from './kit.js'

interface ModuleLoader {
  load(mod: { id: string; factory: (req: (id: string) => unknown) => unknown }): void
}

declare global {
  interface Window {
    __ModuleLoader__: ModuleLoader
  }
}

window.__ModuleLoader__.load({
  id: 'dsh-testpilot',
  factory(req) {
    const React = req('react') as typeof import('react')
    let createPortal: ((children: React.ReactNode, container: Element) => React.ReactPortal) | undefined
    try {
      const ReactDOM = req('react-dom') as { createPortal?: (children: React.ReactNode, container: Element) => React.ReactPortal } | undefined
      if (typeof ReactDOM?.createPortal === 'function') createPortal = ReactDOM.createPortal
    } catch {
      /* Node 冒烟或宿主未注入 react-dom 时回退为原地渲染 */
    }
    const { useEffect, useState, useCallback } = React
    const useHashEntity = createHashEntityHook(React)
    const useIsomorphicLayoutEffect =
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function' &&
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function'
        ? React.useLayoutEffect
        : useEffect
    const rawH = React.createElement
    // 全局表单/按钮/表格/搜索框统一包装（实现抽离至 ./ui/element-wrapper.ts）
    const h = createElementWrapper({
      rawH,
      inferButtonIcon: (label) => inferButtonIcon(label),
      TableFrame: (props: any) => rawH(TableFrame, props),
    })
    // 宽表格外框抽到 ./table.ts：声明式 columns 用法由页面直接调用，兼容写法仍由 h 工厂自动包裹。
    const TableFrame = createTableFrame(h, React, (props) => InfoTip(props))

    /** 全局自定义确认弹窗桥：替代所有浏览器原生 window.confirm，必须点击内部按钮才能关闭。 */
    interface ConfirmRequest {
      title: string
      message: string
      confirmLabel: string
      cancelLabel: string
      danger: boolean
      resolve: (ok: boolean) => void
    }
    let activeConfirmRequest: ConfirmRequest | null = null
    const confirmListeners = new Set<() => void>()
    function confirmDialog(message: string, options?: { title?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean> {
      return new Promise<boolean>((resolve) => {
        activeConfirmRequest = {
          title: options?.title ?? '确认操作',
          message,
          confirmLabel: options?.confirmLabel ?? '确认删除',
          cancelLabel: options?.cancelLabel ?? '取消',
          danger: options?.danger ?? true,
          resolve,
        }
        for (const fn of confirmListeners) fn()
      })
    }
    function settleConfirm(ok: boolean): void {
      const current = activeConfirmRequest
      activeConfirmRequest = null
      for (const fn of confirmListeners) fn()
      current?.resolve(ok)
    }
    // AI 会话联动：apply 阶段从宿主 ctx（sessions / uiWorkspace）装配；面板里的 AI 按钮
    // 调用 startTestModeAiTask 即可“新开测试模式会话 + 预填上下文提示词草稿（不自动发送）”。
    let aiSessionBridge: ((task: AiSessionTask) => Promise<string>) | null = null
    /** 全局工作区切换桥：同步 DSH 宿主的工作区列表与当前选中工作区，供顶部右上角下拉框与测试模式会话联动。 */
    /** items 为 DSH 全部工作区；registered 为已登记的测试工作区 ID（null = 尚未加载）；registryState 标记清单是否已在宿主初始化。 */
    let workspaceSnapshot: { items: WorkspaceOption[]; activeId: string; registered: string[] | null } = {
      items: [],
      activeId: '',
      registered: null,
    }
    let workspaceRegistryState: 'unloaded' | 'uninitialized' | 'ready' = 'unloaded'
    const workspaceListeners = new Set<() => void>()
    const notifyWorkspaceListeners = (): void => {
      for (const listener of workspaceListeners) listener()
    }
    function visibleWorkspaces(snap: typeof workspaceSnapshot): WorkspaceOption[] {
      if (!snap.registered) return []
      const registered = new Set(snap.registered)
      return snap.items.filter((item) => registered.has(item.workspaceId))
    }
    /** 保证当前选中项始终落在已登记清单内。 */
    function reconcileWorkspaceSnapshot(next: typeof workspaceSnapshot): typeof workspaceSnapshot {
      const visible = visibleWorkspaces(next)
      const activeId = visible.some((item) => item.workspaceId === next.activeId) ? next.activeId : visible[0]?.workspaceId ?? ''
      return { ...next, activeId }
    }
    function setActiveWorkspaceId(workspaceId: string): void {
      if (workspaceSnapshot.activeId === workspaceId) return
      workspaceSnapshot = { ...workspaceSnapshot, activeId: workspaceId }
      notifyWorkspaceListeners()
    }
    async function saveWorkspaceRegistry(workspaceIds: string[]): Promise<void> {
      const data = await call('/tp/api/workspace-registry', { method: 'PUT', body: JSON.stringify({ workspaceIds }) })
      workspaceRegistryState = 'ready'
      workspaceSnapshot = reconcileWorkspaceSnapshot({ ...workspaceSnapshot, registered: data.workspaceIds as string[] })
      notifyWorkspaceListeners()
    }
    /** 首次升级时清单为空：自动迁入 dsh-testpilot（找不到则取第一个），避免页面空白。 */
    async function seedWorkspaceRegistryIfNeeded(): Promise<void> {
      if (workspaceRegistryState !== 'uninitialized' || workspaceSnapshot.items.length === 0) return
      const preferred = workspaceSnapshot.items.find((item) => item.title === 'dsh-testpilot') ?? workspaceSnapshot.items[0]
      workspaceRegistryState = 'ready'
      try {
        await saveWorkspaceRegistry([preferred.workspaceId])
      } catch {
        workspaceRegistryState = 'uninitialized'
      }
    }
    async function loadWorkspaceRegistry(): Promise<void> {
      try {
        const data = await call('/tp/api/workspace-registry')
        if (data.initialized) {
          workspaceRegistryState = 'ready'
          workspaceSnapshot = reconcileWorkspaceSnapshot({ ...workspaceSnapshot, registered: data.workspaceIds as string[] })
          notifyWorkspaceListeners()
        } else {
          workspaceRegistryState = 'uninitialized'
          await seedWorkspaceRegistryIfNeeded()
        }
      } catch (error) {
        console.error('[dsh-testpilot] workspace registry unavailable:', error)
      }
    }
    /** 由「导入到新建空白工作区」产生、但 DSH workspaces 列表快照尚未同步到的新工作区（按 id 覆盖合并，直到 DSH 快照包含它）。 */
    const locallyAddedWorkspaces = new Map<string, WorkspaceOption>()
    /** 恢复成功提示的模块级暂存：跨工作区切换（页面按 workspaceId 重挂载）后由目标工作区消费一次。 */
    let pendingRestoreNotice: PendingRestoreNotice | null = null
    function queueRestoreNotice(notice: PendingRestoreNotice): void {
      const workspaceId = String(notice?.workspaceId ?? '').trim()
      if (!workspaceId) return
      pendingRestoreNotice = {
        workspaceId,
        message: String(notice?.message ?? ''),
        missingCredentials: Array.isArray(notice?.missingCredentials) ? notice.missingCredentials : [],
        newWorkspace: Boolean(notice?.newWorkspace),
      }
    }
    /** 仅当当前工作区与暂存提示绑定的 workspaceId 一致时才返回并清空，避免把上一个工作区的提示带到别处。 */
    function consumeRestoreNotice(workspaceId: string): PendingRestoreNotice | null {
      const pending = pendingRestoreNotice
      if (!pending || pending.workspaceId !== String(workspaceId ?? '')) return null
      pendingRestoreNotice = null
      return pending
    }
    /**
     * 「导入到新建空白工作区」后的前端闭环：
     * 1) 立即把新工作区并入本地快照（DSH workspaces 列表订阅可能晚一拍，避免 activeId 被 reconcile 回退）；
     * 2) 以最新登记清单为基线做 union 再 PUT workspace-registry（服务端已追加新 id，这里只做防御，避免陈旧快照覆盖）；
     * 3) 切到新工作区并通知订阅者，触发页面按 workspaceId 重挂载（恢复提示由 pending notice 保留）。
     */
    async function activateImportedWorkspace(workspace: ImportedWorkspace): Promise<void> {
      const workspaceId = String(workspace?.workspaceId ?? '').trim()
      if (!workspaceId) return
      const option: WorkspaceOption = {
        workspaceId,
        title: String(workspace?.title || workspaceId),
        path: workspace?.path,
      }
      locallyAddedWorkspaces.set(workspaceId, option)
      if (!workspaceSnapshot.items.some((item) => item.workspaceId === workspaceId)) {
        workspaceSnapshot = { ...workspaceSnapshot, items: [...workspaceSnapshot.items, option] }
      }
      // 登记清单以本地已知清单为基线；未知时先读服务端最新清单，避免用空/陈旧清单覆盖后端刚追加的 id。
      let baseline: string[] = Array.isArray(workspaceSnapshot.registered) ? workspaceSnapshot.registered : []
      if (workspaceSnapshot.registered === null) {
        try {
          const data = await call('/tp/api/workspace-registry')
          baseline = data?.initialized && Array.isArray(data.workspaceIds) ? (data.workspaceIds as string[]) : []
        } catch (error) {
          console.warn('[dsh-testpilot] read workspace registry before activation failed:', error)
          baseline = workspaceSnapshot.items.filter((item) => item.workspaceId !== workspaceId).map((item) => item.workspaceId)
        }
      }
      const registered = Array.from(new Set([...baseline, workspaceId]))
      workspaceSnapshot = { ...workspaceSnapshot, registered, activeId: workspaceId }
      notifyWorkspaceListeners()
      try {
        await saveWorkspaceRegistry(registered)
        // 极端情况下服务端回包未包含新 id：本地补登记，保证新工作区在下拉列表中可见。
        if (!(workspaceSnapshot.registered ?? []).includes(workspaceId)) {
          workspaceSnapshot = { ...workspaceSnapshot, registered: [...(workspaceSnapshot.registered ?? []), workspaceId] }
        }
        workspaceRegistryState = 'ready'
      } catch (error) {
        // 登记失败不阻断本次切换：本地快照仍可见；下次刷新是否可见取决于后端是否已落库。
        console.warn('[dsh-testpilot] register imported workspace failed:', error)
      }
      workspaceSnapshot = { ...workspaceSnapshot, activeId: workspaceId }
      notifyWorkspaceListeners()
    }
    function useHostWorkspaces(): {
      items: WorkspaceOption[]
      allItems: WorkspaceOption[]
      /** 已登记但 DSH 中已不存在的工作区 ID（可手动清理）。 */
      staleIds: string[]
      activeId: string
      setActiveId: (id: string) => void
      addWorkspaces: (ids: string[]) => Promise<void>
      removeWorkspace: (id: string) => Promise<void>
    } {
      const [snap, setSnap] = useState(workspaceSnapshot)
      useEffect(() => {
        setSnap(workspaceSnapshot)
        const onUpdate = (): void => setSnap(workspaceSnapshot)
        workspaceListeners.add(onUpdate)
        return () => {
          workspaceListeners.delete(onUpdate)
        }
      }, [])
      return {
        items: visibleWorkspaces(snap),
        allItems: snap.items,
        staleIds: snap.items.length > 0 ? (snap.registered ?? []).filter((id) => !snap.items.some((item) => item.workspaceId === id)) : [],
        activeId: snap.activeId,
        setActiveId: setActiveWorkspaceId,
        addWorkspaces: async (ids: string[]) => {
          const current = workspaceSnapshot.registered ?? []
          await saveWorkspaceRegistry([...current, ...ids.filter((id) => !current.includes(id))])
        },
        removeWorkspace: async (id: string) => {
          const current = workspaceSnapshot.registered ?? []
          await saveWorkspaceRegistry(current.filter((item) => item !== id))
        },
      }
    }
    /** 跨面板共享的平台菜单开关状态：TestPilot 右上角全页设置与主面板实时同步。 */
    let sharedSettingsSnap: { data: WorkspaceSettingsData | null; flash: string | null; error: string | null } = {
      data: null,
      flash: null,
      error: null,
    }
    const settingsListeners = new Set<() => void>()
    const notifySettingsListeners = (): void => {
      for (const fn of settingsListeners) fn()
    }
    function publishSharedSettings(next: Partial<typeof sharedSettingsSnap>): void {
      sharedSettingsSnap = { ...sharedSettingsSnap, ...next }
      notifySettingsListeners()
    }
    /** 平台内部导航桥：页面里的 CTA 可直接跳到其它模块/子页，避免新手在只读页找不到下一步。 */
    let workbenchNavigator: ((moduleId: string, pageId: string) => void) | null = null
    function navigateWorkbench(moduleId: string, pageId: string): void {
      if (workbenchNavigator) {
        workbenchNavigator(moduleId, pageId)
        return
      }
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tp:navigate', { detail: { moduleId, pageId } }))
    }
    /** 概览快捷按钮的跨页动作：导航到目标页后，由目标页消费 action 打开导入/新建模态。 */
    let pendingPageAction: { action: string; payload?: unknown; deadline: number } | null = null
    function requestPageAction(moduleId: string, pageId: string, action: string, payload?: unknown): void {
      pendingPageAction = { action, payload, deadline: Date.now() + 5000 }
      navigateWorkbench(moduleId, pageId)
      if (typeof window === 'undefined') return
      const notify = (): void => {
        window.dispatchEvent(new CustomEvent('tp:page-action', { detail: { action, payload } }))
      }
      notify()
      window.setTimeout(notify, 120)
    }
    /** 消费动作并返回 payload；未匹配返回 null（payload 为 undefined 也返回对象，便于区分）。 */
    function consumePageAction(action: string): { payload: unknown } | null {
      const pending = pendingPageAction
      if (!pending || pending.action !== action || pending.deadline < Date.now()) return null
      pendingPageAction = null
      return { payload: pending.payload }
    }
    /** 目标页消费跨页动作：挂载时先查 pending，再监听事件（面板常驻、页面不重新挂载的场景）。 */
    function usePageAction<T = undefined>(action: string, handler: (payload: T) => void): void {
      const handlerRef = React.useRef(handler)
      handlerRef.current = handler
      useEffect(() => {
        const pending = consumePageAction(action)
        if (pending) {
          handlerRef.current(pending.payload as T)
          return
        }
        const onPageAction = (event: Event): void => {
          const detail = (event as CustomEvent<{ action?: string; payload?: unknown }>).detail
          if (detail?.action !== action) return
          const current = consumePageAction(action)
          if (current) handlerRef.current(current.payload as T)
        }
        window.addEventListener('tp:page-action', onPageAction)
        return () => window.removeEventListener('tp:page-action', onPageAction)
      }, [action])
    }
    /** 页面级轻量状态记忆（按当前工作区隔离，切页保留筛选条件与标签页，切工作区自动隔离）。 */
    const pageMemoryStore = new Map<string, unknown>()
    function usePageMemory<T>(key: string, initialValue: T): [T, React.Dispatch<React.SetStateAction<T>>] {
      const scopedKey = `${workspaceSnapshot.activeId || '__default__'}:${key}`
      const [value, setValue] = useState<T>(() =>
        pageMemoryStore.has(scopedKey) ? (pageMemoryStore.get(scopedKey) as T) : initialValue,
      )
      const setPersisted = useCallback<React.Dispatch<React.SetStateAction<T>>>(
        (next) => {
          setValue((prev) => {
            const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
            pageMemoryStore.set(scopedKey, resolved)
            return resolved
          })
        },
        [scopedKey],
      )
      return [value, setPersisted]
    }
    // 样式与 CSS 必须留在 factory 内：DSH 的 client bundle 契约是脚本执行只注册 factory，
    // 所有副作用（含 CSS 注入）都在 materialize 时发生；顶层 lexical 声明会污染 combo
    // 脚本的全局作用域（bundle 被重复执行时报 Identifier already declared）。
    function ensureStyle(doc: Document): void {
      if (doc.getElementById(STYLE_ID)) return
      const style = doc.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS_TEXT
      doc.head.appendChild(style)
    }


    let cachedToken: string | null = null
    let cachedUiNonce: string | null = null

    async function refreshBootstrapToken(): Promise<void> {
      const boot = await fetch('/tp/api/bootstrap', { mode: 'cors', credentials: 'same-origin' })
      const data = await boot.json()
      if (!boot.ok || !data?.token) throw new Error(data?.error ?? '无法获取本机令牌（请通过 127.0.0.1 打开）')
      cachedToken = data.token as string
      cachedUiNonce = typeof data?.uiNonce === 'string' ? data.uiNonce : ''
    }

    async function fetchRaw(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
      if (!cachedToken || cachedUiNonce === null) {
        await refreshBootstrapToken()
      }
      const activeWsId = workspaceSnapshot.activeId || ''
      const activeWsName = workspaceSnapshot.items.find((w) => w.workspaceId === activeWsId)?.title ?? ''
      const res = await fetch(path, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          'x-tp-token': cachedToken as string,
          ...(cachedUiNonce ? { 'x-tp-ui-nonce': cachedUiNonce } : {}),
          ...(activeWsId ? { 'x-tp-workspace': activeWsId } : {}),
          ...(activeWsName ? { 'x-tp-workspace-name': encodeURIComponent(activeWsName) } : {}),
        },
      })
      // 宿主重启、切主题或会话重载导致内存令牌失效时，自动重新 bootstrap 并重试一次
      if (res.status === 401 && !retried) {
        cachedToken = null
        cachedUiNonce = null
        await refreshBootstrapToken()
        return fetchRaw(path, init, true)
      }
      return res
    }

    async function call(path: string, init: RequestInit = {}): Promise<any> {
      const res = await fetchRaw(path, {
        ...init,
        headers: {
          'content-type': 'application/json',
          ...(init.headers as Record<string, string> | undefined),
        },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const error = new Error(data?.error ?? `HTTP ${res.status}`) as Error & { detail?: string }
        if (typeof data?.detail === 'string' && data.detail.trim()) error.detail = data.detail.trim()
        throw error
      }
      if (
        typeof window !== 'undefined' &&
        String(init.method ?? 'GET').toUpperCase() === 'POST' &&
        /\/(execute|run|self-heal|data-driven)\b/.test(path)
      ) {
        window.dispatchEvent(new CustomEvent('tp:run-activity'))
      }
      return data
    }

    interface AsyncState<T> {
      data: T | null
      error: string | null
      errorDetail: string | null
      loading: boolean
      reload: () => void
    }

    const USE_LOAD_TIMEOUT_MS = 30_000
    function useLoad<T>(loader: () => Promise<T>, deps: unknown[]): AsyncState<T> {
      const [data, setData] = useState<T | null>(null)
      const [error, setError] = useState<string | null>(null)
      const [errorDetail, setErrorDetail] = useState<string | null>(null)
      const [loading, setLoading] = useState(true)
      const [tick, setTick] = useState(0)
      const reload = useCallback(() => setTick((v) => v + 1), [])
      useEffect(() => {
        let alive = true
        setLoading(true)
        setError(null)
        setErrorDetail(null)
        // 接口长时间无响应时转为错误态，避免页面永久停在「加载中…」；用户可点刷新重试
        let timer: ReturnType<typeof setTimeout> | undefined
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('请求超时，请检查宿主是否在线后点击「刷新」重试')), USE_LOAD_TIMEOUT_MS)
        })
        Promise.race([loader(), timeout])
          .then((value) => {
            if (alive) setData(value as T)
          })
          .catch((err: unknown) => {
            if (alive) {
              setError(toErrorMessage(err))
              setErrorDetail(toErrorDetail(err))
            }
          })
          .finally(() => {
            if (timer) clearTimeout(timer)
            if (alive) setLoading(false)
          })
        return () => {
          alive = false
          if (timer) clearTimeout(timer)
        }
        // 仅按调用方显式传入的 deps 与 tick 触发重新拉取，避免 loader 闭包引用变化导致循环请求
      }, [tick, ...deps])
      return { data, error, errorDetail, loading, reload }
    }

    const nowText = (iso: string | undefined): string => formatDate(iso, { withTime: true })

    /* ---------- 宿主冲突告警（/tp/api/health 顶层 hostConflict） ---------- */
    interface HostConflictInfo {
      pid?: number | string
      startedAt?: string
      workerId?: string
    }
    const HOST_CONFLICT_DISMISS_KEY = 'dsh-testpilot:host-conflict-dismissed'
    function readHostConflictDismissed(): string | null {
      try {
        if (typeof window === 'undefined') return null
        const storage = (window as unknown as { sessionStorage?: Storage }).sessionStorage
        return storage ? storage.getItem(HOST_CONFLICT_DISMISS_KEY) : null
      } catch {
        return null
      }
    }
    function writeHostConflictDismissed(key: string): void {
      try {
        if (typeof window === 'undefined') return
        const storage = (window as unknown as { sessionStorage?: Storage }).sessionStorage
        if (storage) storage.setItem(HOST_CONFLICT_DISMISS_KEY, key)
      } catch {
        // sessionStorage 不可用（隐私模式/嵌入 iframe）时退化为仅本次渲染内关闭
      }
    }
    function hostConflictKey(conflict: HostConflictInfo): string {
      return `${conflict.pid ?? 'unknown'}:${conflict.startedAt ?? ''}`
    }
    /**
     * 顶栏下方的宿主冲突告警条。
     *
     * 背景：同一台机器同时运行两个 TestPilot 插件宿主时，两边都会写本地数据；当前进程内存中的
     * 工作区/列表快照可能滞后于另一进程刚写入的内容（表现为刷新后列表/记录缺失或回退）。
     * 交互：读取 /tp/api/health 顶层 hostConflict（{ pid, startedAt }）；无冲突或请求失败时静默不渲染；
     * 关闭状态按「pid + startedAt」记录在 sessionStorage——同一冲突本轮会话内不再重复打扰（刷新也不复现），
     * 但另一宿主（新的 pid/启动时间）或新会话会再次出现，避免被永久屏蔽。
     */
    function HostConflictBanner(): JSX.Element | null {
      const [conflict, setConflict] = useState<HostConflictInfo | null>(null)
      const [dismissedKey, setDismissedKey] = useState<string | null>(() => readHostConflictDismissed())
      useEffect(() => {
        let alive = true
        const check = (): void => {
          Promise.resolve()
            .then(() => fetchRaw('/tp/api/health'))
            .then((response) => (response.ok ? response.json() : null))
            .then((data: { hostConflict?: HostConflictInfo | null } | null) => {
              if (!alive) return
              const next = data && data.hostConflict && typeof data.hostConflict === 'object' ? data.hostConflict : null
              setConflict(next)
            })
            .catch(() => {
              // 健康检查失败（宿主离线/令牌失效）时静默：不把网络错误误报成冲突
              if (alive) setConflict(null)
            })
        }
        const checkWhenVisible = (): void => {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') check()
        }
        check()
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', checkWhenVisible)
        const timer = typeof window !== 'undefined' && typeof window.setInterval === 'function' ? window.setInterval(checkWhenVisible, 30000) : null
        return () => {
          alive = false
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', checkWhenVisible)
          if (timer !== null) window.clearInterval(timer)
        }
      }, [])
      if (!conflict) return null
      const key = hostConflictKey(conflict)
      if (dismissedKey === key) return null
      const pidText = conflict.pid === undefined || conflict.pid === null || conflict.pid === '' ? '未知' : String(conflict.pid)
      const startedText = conflict.startedAt ? formatDate(conflict.startedAt, { withTime: true }) : '未知'
      return h(
        'div',
        {
          className: 'tp-host-conflict',
          role: 'alert',
          'data-testid': 'host-conflict-banner',
          'data-host-conflict-pid': pidText,
        },
        h(
          'svg',
          { className: 'tp-host-conflict-icon', width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M10 3.2 17.4 16H2.6L10 3.2z', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }),
          h('path', { d: 'M10 8v3.6', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
          h('circle', { cx: 10, cy: 13.6, r: 0.95, fill: 'currentColor' }),
        ),
        h(
          'div',
          { className: 'tp-host-conflict-main' },
          h('div', { className: 'tp-host-conflict-title' }, '检测到另一个 TestPilot 宿主正在运行'),
          h(
            'div',
            { className: 'tp-host-conflict-detail' },
            '冲突进程 PID ',
            h('strong', null, pidText),
            '，启动于 ',
            h('strong', null, startedText),
            '。两个宿主同时写入会让当前页面看到的内存列表/工作区快照滞后（刚保存的数据可能不显示或回退）；请只保留一个 TestPilot 宿主，关闭多余宿主后刷新页面。',
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-host-conflict-close',
            title: '关闭提示（同一冲突本轮会话内不再显示；新的宿主冲突会再次提醒）',
            'aria-label': '关闭宿主冲突提示',
            'data-testid': 'host-conflict-dismiss',
            onClick: () => {
              writeHostConflictDismissed(key)
              setDismissedKey(key)
            },
          },
          '×',
        ),
      )
    }

    function Badge({ status }: { status: string }): JSX.Element {
      const meta = statusMeta(status)
      return h('span', { className: meta.className }, meta.label)
    }

    /** 列表里存在未结束运行时按固定间隔重新拉取，结束后自动停止。 */
    function useAutoRefresh(active: boolean, reload: () => void, intervalMs: number): void {
      const reloadRef = React.useRef(reload)
      reloadRef.current = reload
      useEffect(() => {
        if (!active) return
        const timer = setInterval(() => reloadRef.current(), intervalMs)
        return () => clearInterval(timer)
      }, [active, intervalMs])
    }

    interface RunPollingOptions {
      intervalMs?: number
      timeoutMs?: number
      onTimeout?: () => void
      onError?: (message: string) => void
    }

    /**
     * 实时追踪未结束的运行：优先通过 SSE（GET /tp/api/runs/:id/events）接收实时步骤与压测指标流，
     * 不可用或断流时自动降级为 1.5s 轮询，直到上层把 id 移出列表（终态）或超时。
     */
    function useRunPolling<T extends Record<string, any> = RunRecord>(runIds: string[], onUpdate: (run: T) => void, options?: RunPollingOptions): void {
      const onUpdateRef = React.useRef(onUpdate)
      onUpdateRef.current = onUpdate
      const onTimeoutRef = React.useRef(options?.onTimeout)
      onTimeoutRef.current = options?.onTimeout
      const onErrorRef = React.useRef(options?.onError)
      onErrorRef.current = options?.onError
      const intervalMs = options?.intervalMs ?? 1500
      const timeoutMs = options?.timeoutMs ?? 300000
      const idsKey = Array.from(new Set(runIds.filter((id) => Boolean(id)))).join(',')
      useEffect(() => {
        if (!idsKey) return
        const ids = idsKey.split(',')
        let alive = true
        let stopped = false
        const startedAt = Date.now()
        let timer: ReturnType<typeof setInterval> | null = null
        let timeoutHandle: ReturnType<typeof setTimeout> | null = null
        const sources = new Map<string, EventSource>()
        const latestById = new Map<string, T>()
        const fallbackIds = new Set<string>()

        const startFallbackPoller = (): void => {
          if (timer || !alive || stopped) return
          const tick = async (): Promise<void> => {
            if (!alive || stopped) return
            if (Date.now() - startedAt >= timeoutMs) {
              stopped = true
              if (timer) clearInterval(timer)
              onTimeoutRef.current?.()
              return
            }
            for (const id of Array.from(fallbackIds)) {
              try {
                const data = await call(`/tp/api/runs/${encodeURIComponent(id)}`)
                if (!alive || stopped) return
                const item = data.item as T | undefined
                if (item) {
                  latestById.set(id, item)
                  onUpdateRef.current(item)
                }
              } catch (err) {
                if (!alive || stopped) return
                onErrorRef.current?.(toErrorMessage(err))
              }
            }
          }
          void tick()
          timer = setInterval(() => {
            void tick()
          }, intervalMs)
        }

        const connectSse = async (): Promise<void> => {
          if (typeof EventSource === 'undefined') {
            for (const id of ids) fallbackIds.add(id)
            startFallbackPoller()
            return
          }
          if (!cachedToken) {
            try {
              const boot = await fetch('/tp/api/bootstrap', { mode: 'cors', credentials: 'same-origin' })
              const data = await boot.json()
              if (boot.ok && data?.token) {
                cachedToken = data.token as string
                cachedUiNonce = typeof data?.uiNonce === 'string' ? data.uiNonce : ''
              }
            } catch {
              // 获取令牌失败则降级轮询
            }
          }
          if (!alive || stopped) return
          if (!cachedToken) {
            for (const id of ids) fallbackIds.add(id)
            startFallbackPoller()
            return
          }
          const wsId = workspaceSnapshot.activeId || ''
          for (const id of ids) {
            const qs = new URLSearchParams({ token: cachedToken })
            if (wsId) qs.set('workspaceId', wsId)
            const es = new EventSource(`/tp/api/runs/${encodeURIComponent(id)}/events?${qs.toString()}`)
            sources.set(id, es)
            es.addEventListener('snapshot', (ev) => {
              if (!alive || stopped) return
              try {
                const payload = JSON.parse((ev as MessageEvent).data) as { run?: T }
                if (payload.run) {
                  latestById.set(id, payload.run)
                  onUpdateRef.current(payload.run)
                }
              } catch { /* 忽略格式损坏的 SSE snapshot 帧，后续帧或轮询兜底 */ }
            })
            es.addEventListener('step', (ev) => {
              if (!alive || stopped) return
              try {
                const payload = JSON.parse((ev as MessageEvent).data) as { step?: NonNullable<RunRecord['steps']>[number] }
                const prev = latestById.get(id)
                if (prev && payload.step) {
                  const steps = Array.isArray(prev.steps) ? [...prev.steps] : []
                  const idx = steps.findIndex((s) => s.index === payload.step!.index)
                  if (idx >= 0) steps[idx] = payload.step
                  else steps.push(payload.step)
                  const next = { ...prev, status: 'running', steps } as T
                  latestById.set(id, next)
                  onUpdateRef.current(next)
                }
              } catch { /* 忽略格式损坏的 SSE step 帧，由后续帧或轮询补齐 */ }
            })
            es.addEventListener('perf', (ev) => {
              if (!alive || stopped) return
              try {
                const payload = JSON.parse((ev as MessageEvent).data) as { perf?: Record<string, unknown> }
                const prev = latestById.get(id)
                if (prev && payload.perf) {
                  const next = { ...prev, status: 'running', perf: { ...(prev as unknown as { perf?: Record<string, unknown> }).perf, ...payload.perf } } as T
                  latestById.set(id, next)
                  onUpdateRef.current(next)
                }
              } catch { /* 忽略格式损坏的 SSE perf 帧，等待下一次推送 */ }
            })
            es.addEventListener('done', (ev) => {
              if (!alive || stopped) return
              let settled = false
              try {
                const payload = JSON.parse((ev as MessageEvent).data) as { run?: T }
                if (payload.run) {
                  latestById.set(id, payload.run)
                  onUpdateRef.current(payload.run)
                  settled = !isRunActive(String((payload.run as Record<string, unknown>).status ?? ''))
                }
              } catch { /* 忽略格式损坏的 SSE done 帧，随后的轮询或刷新会同步终态 */ }
              es.close()
              sources.delete(id)
              // 压测达上限提前结束或 done 帧缺失/未落盘终态时，立即降级轮询补查完整结果，避免按钮卡在执行中。
              if (!settled) {
                fallbackIds.add(id)
                startFallbackPoller()
              }
            })
            es.onerror = () => {
              es.close()
              sources.delete(id)
              if (!alive || stopped) return
              fallbackIds.add(id)
              startFallbackPoller()
            }
          }
          timeoutHandle = setTimeout(() => {
            if (!alive || stopped) return
            stopped = true
            for (const es of sources.values()) es.close()
            sources.clear()
            if (timer) clearInterval(timer)
            onTimeoutRef.current?.()
          }, timeoutMs)
        }

        void connectSse()
        return () => {
          alive = false
          stopped = true
          for (const es of sources.values()) es.close()
          sources.clear()
          if (timer) clearInterval(timer)
          if (timeoutHandle) clearTimeout(timeoutHandle)
        }
      }, [idsKey, intervalMs, timeoutMs])
    }

    /** 取消按钮：仅用于 queued/running 行；成功后把终态回传上层，立即停止轮询。 */
    function RunCancelButton(props: { runId: string; onCanceled: (run: RunRecord) => void; onError?: (message: string) => void }): JSX.Element {
      const [busy, setBusy] = useState(false)
      const cancel = async (): Promise<void> => {
        setBusy(true)
        try {
          const data = await call(`/tp/api/runs/${encodeURIComponent(props.runId)}/cancel`, { method: 'POST' })
          props.onCanceled(data.item as RunRecord)
        } catch (err) {
          props.onError?.(toErrorMessage(err))
        } finally {
          setBusy(false)
        }
      }
      return h(
        'button',
        { type: 'button', className: 'tp-btn tp-btn-danger', disabled: busy, onClick: () => { void cancel() } },
        busy ? '取消中…' : '取消',
      )
    }

    /** 按钮前缀图标：对齐 DSH 原生（刷新 ↻ / 新建 + / 查询 🔍 / 导入 / 导出 / AI）。 */
    const { inferButtonIcon, SidebarToggleIcon, renderModuleIcon, renderSubmenuIcon } = createIconHelpers(h)

    const {
      Button,
      RowActions,
      ActionMenu,
      BatchBar,
      Select,
      Seg,
      FilterBar,
      Modal,
      Drawer,
      DrawerSection,
      Kv,
      useDialogDismiss,
      DialogClose,
    } = createUiPrimitives({
      React,
      h,
      useState,
      useEffect,
      useIsomorphicLayoutEffect,
      createPortal,
      inferButtonIcon,
      confirmDiscard: () =>
        confirmDialog('当前表单有未保存的改动，确认放弃并关闭吗？', {
          title: '放弃未保存改动',
          confirmLabel: '放弃并关闭',
          cancelLabel: '继续编辑',
          danger: true,
        }),
    })

    const {
      Empty,
      usePaged,
      Pager,
      Field,
      InfoTip,
      NavButton,
      QuickLinks,
      PageHead,
      QuickStartGrid,
      CsvImportButton,
      Skeleton,
      ErrorBanner,
      ProgressRow,
      EntityRef,
      TagInput,
    } = createCommonComponents({ React, h, useState, Button, Select, navigateWorkbench })

    const { QueryBar } = createQueryBar({
      React,
      h,
      useState,
      useEffect,
      call,
      Button,
      Select,
      Modal,
    })

    const {
      WorkspaceSwitcher,
      WorkspaceRegistrySection,
    } = createWorkspaceSwitcher({
      React,
      h,
      useState,
      useEffect,
      Modal,
      Button,
      confirmDialog,
      useHostWorkspaces,
    })

    /** 全局确认弹窗渲染宿主。 */
    function ConfirmHost(): JSX.Element | null {
      const [req, setReq] = useState<ConfirmRequest | null>(activeConfirmRequest)
      useEffect(() => {
        setReq(activeConfirmRequest)
        const onChange = (): void => setReq(activeConfirmRequest)
        confirmListeners.add(onChange)
        return () => {
          confirmListeners.delete(onChange)
        }
      }, [])
      if (!req) return null
      return h(
        Modal,
        {
          title: req.title,
          onClose: () => settleConfirm(false),
          footer: h(
            React.Fragment,
            null,
            h('button', { type: 'button', className: 'tp-btn', onClick: () => settleConfirm(false) }, req.cancelLabel),
            h(
              'button',
              {
                type: 'button',
                className: req.danger ? 'tp-btn tp-btn-danger' : 'tp-btn tp-btn-primary',
                onClick: () => settleConfirm(true),
              },
              req.confirmLabel,
            ),
          ),
        },
        h('p', { style: { margin: '4px 0 0', fontSize: 'var(--tp-fs-base)', lineHeight: 1.65, color: 'var(--tp-text-secondary)' } }, req.message),
      )
    }

    /** AI 会话联动的任务载荷：开场目的、上下文要点、具体执行要求。 */
    async function startTestModeAiTask(task: AiSessionTask): Promise<string> {
      if (!aiSessionBridge) {
        throw new Error('当前页面未检测到 DSH 会话服务，请直接在左侧新建「测试模式」会话继续操作。')
      }
      if (!workspaceSnapshot.activeId) {
        const hasRegistered = visibleWorkspaces(workspaceSnapshot).length > 0
        const ok = await confirmDialog(
          hasRegistered
            ? '使用 AI 助手需要先选择一个测试工作区（用于隔离测试数据并开启测试模式会话）。是否现在打开顶栏工作区选择器？'
            : '使用 AI 助手需要先添加并选择一个测试工作区（用于隔离测试数据并开启测试模式会话）。是否现在添加工作区？',
          {
            title: hasRegistered ? '请先选择工作区' : '请先添加工作区',
            confirmLabel: hasRegistered ? '选择工作区' : '去添加工作区',
            danger: false,
          },
        )
        if (ok && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tp:prompt-workspace', { detail: { mode: hasRegistered ? 'select' : 'add' } }))
        }
        return ''
      }
      return aiSessionBridge(task)
    }

    const { showToast, ToastHost } = createToastSystem({ h, useState, useEffect })
    const reportClientError = (payload: ErrorReportPayload): void => {
      void call('/tp/api/client-errors', {
        method: 'POST',
        body: JSON.stringify({
          code: payload.code,
          scope: payload.scope,
          moduleId: payload.moduleId,
          pageId: payload.pageId,
          message: payload.message,
        }),
      }).catch(() => undefined)
    }
    const { ErrorBoundary } = createErrorBoundaries({
      React,
      h,
      onReportError: reportClientError,
      onCopySuccess: () => showToast.info('已复制脱敏错误详情'),
      onCopyError: () => showToast.error('复制失败，请手动记录错误编号'),
    })

    /** 构造失败排查任务上下文：运行摘要、请求响应与失败断言明细。 */
    const {
      buildFailureTriageAiTask,
      buildDbSqlAiTask,
      buildPerfScenarioAiTask,
      buildWebScriptAiTask,
      buildWebScriptFromCaseAiTask,
      buildCaseRevisionAiTask,
      buildAppScriptFromCaseAiTask,
      buildBatchWebScriptsAiTask,
      buildInterfaceAiTask,
      buildScenarioAiTask,
      buildSourceAiTask,
      buildRequirementOrganizeTask,
      buildPerfAiTask,
      buildCoverageGapAiTask,
      buildDependencyToScenarioAiTask,
      buildDefectTriageAiTask,
    } = createPromptBuilders(call)








    /** 触发浏览器下载（运行报告导出：Markdown / JSON / HTML）。 */
    function downloadFile(filename: string, content: string | Blob, mime: string): void {
      const blob = content instanceof Blob ? content : new Blob([content], { type: mime })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
    }

    const formatMs = (ms: number | null | undefined): string => {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—'
      return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`
    }

    const { StatCard, RunTrendPanel, ResultDonutPanel } = createChartComponents({ h, Skeleton, Empty })
    const { DrawerNav, LiveRunsCapsule, CommandPalette } = createGlobalControls({
      React,
      h,
      useState,
      useEffect,
      call,
      useDialogDismiss,
      DialogClose,
      Badge,
      nowText,
    })
    const { AnalysisPanel, AnalysisSection, ReportExportSection } = createRunDetailSection({
      h,
      useState,
      call,
      DrawerSection,
      ErrorBanner,
      startTestModeAiTask,
      buildFailureTriageAiTask,
      confirmDialog,
      downloadFile,
    })

    const baseKit = {
      React,
      h,
      useState,
      useEffect,
      useCallback,
      call,
      fetchRaw,
      useLoad,
      useAutoRefresh,
      useRunPolling,
      usePageAction,
      usePageMemory,
      useHashEntity,
      requestPageAction,
      navigateWorkbench,
      activateImportedWorkspace,
      queueRestoreNotice,
      consumeRestoreNotice,
      startTestModeAiTask,
      showToast,
      confirmDialog,
      downloadFile,
      nowText,
      formatDate,
      formatMs,
      Badge,
      Button,
      Select,
      Seg,
      NavButton,
      InfoTip,
      PageHead,
      ErrorBanner,
      Drawer,
      DrawerSection,
      Empty,
      Field,
      StatCard,
      Kv,
      useDialogDismiss,
      DialogClose,
      FilterBar,
      Pager,
      usePaged,
      Skeleton,
      ActionMenu,
      RowActions,
      BatchBar,
      Modal,
      QuickLinks,
      QuickStartGrid,
      ProgressRow,
      EntityRef,
      TagInput,
      CsvImportButton,
      RunTrendPanel,
      ResultDonutPanel,
      QueryBar,
      TableFrame,
      RunCancelButton,
      AnalysisPanel,
      AnalysisSection,
      ReportExportSection,
      WorkspaceRegistrySection,
      DrawerNav,
      buildFailureTriageAiTask,
      buildDbSqlAiTask,
      buildPerfScenarioAiTask,
      buildWebScriptAiTask,
      buildWebScriptFromCaseAiTask,
      buildCaseRevisionAiTask,
      buildAppScriptFromCaseAiTask,
      buildBatchWebScriptsAiTask,
      buildInterfaceAiTask,
      buildScenarioAiTask,
      buildSourceAiTask,
      buildRequirementOrganizeTask,
      buildPerfAiTask,
      buildCoverageGapAiTask,
      buildDependencyToScenarioAiTask,
      buildDefectTriageAiTask,
      getCachedToken: () => cachedToken,
      activeWorkspaceId: () => workspaceSnapshot.activeId,
      useActiveWorkspaceId: () => useHostWorkspaces().activeId,
      getSharedSettingsSnap: () => sharedSettingsSnap,
      publishSharedSettings,
      settingsListeners,
      methodClass,
      jsonText,
      shortRepoPath,
      isRunActive,
      runStatusLabel,
      statusMeta,
      dayKey,
      buildWeekTrend,
    }

    let runDrawerRef: (props: { runId: string; nav?: { index: number; total: number; onPrev: () => void; onNext: () => void }; onClose: () => void; onRunChange?: () => void }) => JSX.Element = () => h('div')
    let assertionsTableRef: (props: { items: any[] }) => JSX.Element = () => h('div')
    let defectSectionRef: (props: { run: any; onChange: (run: any) => void }) => JSX.Element | null = () => h('div')
    let runArtifactsLocationRef: (props: { runId: string }) => JSX.Element = () => h('div')
    let generateCasesDrawerRef: (props: { target: 'interface' | 'scenario'; targetId: string; targetName: string; onClose: () => void }) => JSX.Element = () => h('div')

    const {
      DEFECT_ACTIONS,
      DefectStatusBadge,
      DefectPage,
    } = createDefectModule({
      ...baseKit,
      AssertionsTable: (p) => h(assertionsTableRef, p),
      DefectSection: (p) => h(defectSectionRef, p),
      RunArtifactsLocation: (p) => h(runArtifactsLocationRef, p),
      RunDrawer: (p) => h(runDrawerRef, p),
      GenerateCasesDrawer: (p) => h(generateCasesDrawerRef, p),
    })

    const { AssertionsTable, DefectSection, RunArtifactsLocation, RunDrawer } = createRunDrawerSection({
      ...baseKit,
      AssertionsTable: (p) => h(assertionsTableRef, p),
      DefectSection: (p) => h(defectSectionRef, p),
      RunArtifactsLocation: (p) => h(runArtifactsLocationRef, p),
      RunDrawer: (p) => h(runDrawerRef, p),
      GenerateCasesDrawer: (p) => h(generateCasesDrawerRef, p),
      DefectStatusBadge,
      DEFECT_ACTIONS,
    })
    runDrawerRef = RunDrawer
    assertionsTableRef = AssertionsTable
    defectSectionRef = DefectSection
    runArtifactsLocationRef = RunArtifactsLocation

    const kit = {
      ...baseKit,
      DEFECT_ACTIONS,
      DefectStatusBadge,
      AssertionsTable,
      DefectSection,
      RunArtifactsLocation,
      RunDrawer,
      GenerateCasesDrawer: (p: { target: 'interface' | 'scenario'; targetId: string; targetName: string; onClose: () => void }) => h(generateCasesDrawerRef, p),
    }

    // ---------------------------------------------------------------------
    // 统一平台 IA：左侧栏只保留一个入口「TestPilot」
    // 主面板 = 顶部模块菜单（含设置） + 模块标题区 + 左侧子菜单（随模块切换）
    // 模块/子菜单显隐由 /tp/api/settings 持久化（testsuite↔functional、api 锁定开启）
    // ---------------------------------------------------------------------

    function PlaceholderPage(): JSX.Element {
      return h('div', { className: 'tp-placeholder' }, '这个页面还没有实现，后续版本补齐。')
    }

    const { RunsTab } = createRunsSection(kit)

    const {
      InterfacesTab,
      GenerateCasesDrawer,
      EnvironmentsTab,
      ApiOverviewPage,
      CoveragePage,
      DependencyGraphPage,
      BusinessFlowsPage,
      FixturesPage,
      SuitesPage,
      PlansPage,
    } = createApiModule(kit)
    generateCasesDrawerRef = GenerateCasesDrawer
    const fullKit = { ...kit, GenerateCasesDrawer }

    // ---------------------------------------------------------------------
    // COMPOSE 用例编排：节点流（Scenario）列表 / 步骤编排抽屉 / 执行进度与结果
    // ---------------------------------------------------------------------

    const {
      ScenarioPage,
    } = createScenarioModule(fullKit)

    const ICON_PROPS = {
      width: 20,
      height: 20,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.7,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    } as const

    /** 左侧栏唯一入口图标：平台清单。 */
    function WorkbenchIcon(): JSX.Element {
      return h(
        'svg',
        ICON_PROPS,
        h('rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2 }),
        h('path', { d: 'M3.5 9.5h17' }),
        h('path', { d: 'M8 13.5h3.5M8 16.5h5.5' }),
        h('path', { d: 'm16.2 14.4 1.2 1.2 2.1-2.5' }),
      )
    }

    /**
     * 顶部菜单顺序固定（与参考视频一致）：功能测试、接口自动化、Web 自动化、
     * APP 自动化、性能测试、数据库配置、缺陷管理、设置。
     * 功能测试的二级导航按视频四组归并，额外的已实现页面放在「质量与数据」组尾。
     */
    /** 已实现页面按 `<module>:<page>` 复用现有组件；其余走占位页。 */
    /* ---------------- v1.2：接口模块资产（规范/业务流程/夹具/套件/计划）与功能测试补齐 ---------------- */

    const {
      ApiStandardsPage,
      TSuiteStandardsPage,
      DbDesignPage,
      // PlannedPage removed (no placeholder pages)
      DbQuickstartPage,
      DefectQuickstartPage,
    } = createGuidesSection(fullKit)

    /** 业务流程：从节点流（测试用例页）派生视图，按视频提供只读清单与步骤预览。 */
    const { DbConnectionsPage, DbSchemaPage, DbQueryPage, DbSharedSqlPage } = createDbModule(fullKit)

    const {
      PerfScenariosPage,
      PerfDatasetsPage,
      PerfPlansPage,
      PerfRecordsPage,
      PerfOverviewPage,
      PerfCollectorsPage,
    } = createPerfModule(fullKit)

    const {
      DevicesPage,
      AppScriptsPage,
      AppFlowsPage,
      AppSuitesPage,
      AppRegressionsPage,
      AppReportsPage,
      AppCoveragePage,
      AppQuickstartPage,
      AppDeviceWorkbenchPage,
      AppEnvSimulatorPage,
    } = createAppModule(fullKit)

    const {
      WebCasesPage,
      WebReportPage,
      WebOverviewPage,
      // WebCoveragePage merged into WebOverviewPage
      WebFlowsPage,
      WebSuitesPage,
    } = createWebModule(fullKit)

    const {
      OverviewTab,
      DocsTab,
      TestPointsTab,
      CaseSpecsPage,
      FunctionModulesPage,
      BusinessRulesPage,
      FunctionalCasesPage,
      ClarificationsPage,
      CoverageAuditPage,
      KnowledgeDataPage,
      SettingsDataPage,
      SourcePage,
      ExperiencePage,
      RequirementCoveragePage,
      TraceabilityPage,
      KnowledgePage,
      BusinessAnalysisPage,
      ChangeImpactPage,
      RegressionPage,
    } = createFunctionalModule(fullKit)

    const PAGE_RENDERERS: Record<string, () => JSX.Element> = {
      'app:quickstart': AppQuickstartPage,
      'db:quickstart': DbQuickstartPage,
      'defect:quickstart': DefectQuickstartPage,
      'testsuite:overview': OverviewTab,
      'testsuite:docs': DocsTab,
      'testsuite:testpoints': TestPointsTab,
      'testsuite:case-specs': CaseSpecsPage,
      'testsuite:function-modules': FunctionModulesPage,
      'testsuite:business-rules': BusinessRulesPage,
      'testsuite:cases': FunctionalCasesPage,
      'testsuite:standards': TSuiteStandardsPage,
      'testsuite:db-design': DbDesignPage,
      'testsuite:clarifications': ClarificationsPage,
      'testsuite:coverage': CoverageAuditPage,
      'testsuite:requirement-coverage': RequirementCoveragePage,
      'testsuite:traceability': TraceabilityPage,
      'testsuite:source': SourcePage,
      'testsuite:knowledge': KnowledgePage,
      'testsuite:business-analysis': BusinessAnalysisPage,
      'testsuite:change-impact': ChangeImpactPage,
      'testsuite:regression': RegressionPage,
      'testsuite:experience': ExperiencePage,
      'testsuite:data': KnowledgeDataPage,
      'testsuite:settings-data': SettingsDataPage,
      'api:overview': ApiOverviewPage,
      'api:interfaces': InterfacesTab,
      'api:interface-coverage': CoveragePage,
      'api:dependency-graph': DependencyGraphPage,
      'api:cases': ScenarioPage,
      'api:standards': ApiStandardsPage,
      'api:business-flows': BusinessFlowsPage,
      'api:fixtures': FixturesPage,
      'api:suites': SuitesPage,
      'api:plans': () => h(PlansPage, { moduleKind: 'scenario' }),
      'api:environments': () => h(EnvironmentsTab, { scope: 'api' }),
      'api:reports': RunsTab,
      'web:cases': WebCasesPage,
      'web:overview': WebOverviewPage,
      'web:env': () => h(EnvironmentsTab, { scope: 'web' }),
      'web:plans': () => h(PlansPage, { moduleKind: 'web' }),
      'web:suite': WebSuitesPage,
      'web:flow': WebFlowsPage,
      'web:report': WebReportPage,
      'defect:defects': DefectPage,
      'app:devices': DevicesPage,
      'app:cases': AppScriptsPage,
      'app:plans': () => h(PlansPage, { moduleKind: 'app' }),
      'perf:overview': PerfOverviewPage,
      'perf:scenarios': PerfScenariosPage,
      'perf:records': PerfRecordsPage,
      'perf:environments': () => h(EnvironmentsTab, { scope: 'perf' }),
      'db:connections': DbConnectionsPage,
      'db:schema': DbSchemaPage,
      'db:sql-query': DbQueryPage,
      'db:shared-sql': DbSharedSqlPage,
      'app:device-workbench': AppDeviceWorkbenchPage,
      'app:env-simulator': AppEnvSimulatorPage,
      'app:flows': AppFlowsPage,
      'app:serial-suites': AppSuitesPage,
      'app:regressions': AppRegressionsPage,
      'app:reports': AppReportsPage,
      'app:coverage': AppCoveragePage,
      'perf:collectors': PerfCollectorsPage,
      'perf:datasets': PerfDatasetsPage,
      'perf:plans': PerfPlansPage,
    }

    const { WorkbenchSettingsPage } = createSettingsSection(fullKit)

    function CrashProbe(props: { crashKey: string; cleared: boolean; moduleId: string; pageId?: string }): null {
      if (typeof window !== 'undefined' && !props.cleared) {
        let crashTarget = typeof window.location?.search === 'string'
          ? new URLSearchParams(window.location.search).get('tp-crash')
          : null
        if (!crashTarget) {
          try {
            crashTarget = window.sessionStorage?.getItem('tp-crash') ?? null
          } catch {
            crashTarget = null
          }
        }
        if (crashTarget && (crashTarget === props.pageId || crashTarget === `${props.moduleId}:${props.pageId ?? ''}` || crashTarget === props.moduleId)) {
          throw new Error(`Simulated page crash for ${crashTarget}`)
        }
      }
      return null
    }

    /** 主面板：单一平台入口，顶部菜单 + 左侧子菜单 + 内容区。 */
    function WorkbenchPanel(props: { t: (key: string) => string; initialView?: WorkbenchInitialView }): JSX.Element {
      const t = props.t
      const [settings, setSettings] = useState<WorkspaceSettingsData>(() => normalizeSettings(props.initialView?.settings))
      const [settingsFlash, setSettingsFlash] = useState<string | null>(null)
      const [settingsError, setSettingsError] = useState<string | null>(null)
      const lastModuleBeforeSettingsRef = React.useRef<string>('testsuite')
      const settingsQuery = useLoad<{ settings: WorkspaceSettingsData }>(() => call('/tp/api/settings'), [])
      const [activeModuleId, setActiveModuleId] = useState<string>(() => props.initialView?.moduleId ?? 'testsuite')
      const [activePageByModule, setActivePageByModule] = useState<Record<string, string>>(() => {
        const initial = props.initialView
        return initial?.moduleId && initial.pageId ? { [initial.moduleId]: initial.pageId } : {}
      })
      const [returnCrumb, setReturnCrumb] = useState<{ moduleId: string; pageId: string; label: string } | null>(null)
      const currentRouteRef = React.useRef<{ moduleId: string; pageId: string; label: string; moduleLabel: string }>({
        moduleId: 'testsuite',
        pageId: '',
        label: '',
        moduleLabel: '',
      })

      useEffect(() => {
        workbenchNavigator = (moduleId: string, pageId: string) => {
          const cur = currentRouteRef.current
          if (cur.pageId && (cur.moduleId !== moduleId || cur.pageId !== pageId)) {
            setReturnCrumb({
              moduleId: cur.moduleId,
              pageId: cur.pageId,
              label: cur.moduleId === moduleId ? cur.label : `${cur.moduleLabel} · ${cur.label}`,
            })
          }
          setInvalidHashError(null)
          setActiveModuleId(moduleId)
          setActivePageByModule((prev) => ({ ...prev, [moduleId]: pageId }))
        }
        return () => {
          workbenchNavigator = null
        }
      }, [])

      useEffect(() => {
        if (settingsQuery.data?.settings) {
          const normalized = normalizeSettings(settingsQuery.data.settings)
          setSettings(normalized)
          publishSharedSettings({ data: normalized })
        }
      }, [settingsQuery.data])
      useEffect(() => {
        if (settingsQuery.error) setSettingsError(settingsQuery.error)
      }, [settingsQuery.error])
      useEffect(() => {
        const onSync = (): void => {
          if (sharedSettingsSnap.data) setSettings(sharedSettingsSnap.data)
        }
        settingsListeners.add(onSync)
        return () => {
          settingsListeners.delete(onSync)
        }
      }, [])

      const moduleEnabled = (moduleId: string): boolean => {
        if (moduleId === 'testsuite' || moduleId === 'settings') return true
        return settings.modules[moduleHostKey(moduleId)] === true
      }

      const effectiveModuleId = MODULES.some((item) => item.id === activeModuleId && moduleEnabled(item.id)) ? activeModuleId : 'testsuite'
      const module = MODULES.find((item) => item.id === effectiveModuleId) as WorkbenchModuleDef
      // 与渲染同步，供运行详情、功能总览等跨模块入口判断是否展示缺陷相关操作。
      setDefectModuleVisible(settings.modules.defect === true)
      const [crashCleared, setCrashCleared] = useState<Record<string, boolean>>({})
      const [invalidHashError, setInvalidHashError] = useState<string | null>(null)
      const hashSyncLockRef = React.useRef(false)
      const lastRouteKeyRef = React.useRef<string | null>(null)
      const hashSyncEnabledRef = React.useRef(false)
      const hashWasInvalidRef = React.useRef(false)

      useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const applyHash = (): void => {
          const rawHash = window.location.hash
          if (!rawHash || rawHash === '#') {
            setInvalidHashError(null)
            return
          }
          const parsed = parseHashRoute(rawHash)
          if (!parsed) {
            setInvalidHashError(`链接格式无效：${rawHash}`)
            return
          }
          const targetMod = MODULES.find((m) => m.id === parsed.moduleId)
          const targetPage = targetMod?.groups.flatMap((g) => g.items).find((p) => p.id === parsed.pageId)
          if (!targetMod || !targetPage) {
            setInvalidHashError(`链接已失效：目标页面 ${parsed.moduleId}/${parsed.pageId} 不存在`)
            return
          }
          setInvalidHashError(null)
          hashSyncLockRef.current = true
          setActiveModuleId(parsed.moduleId)
          setActivePageByModule((prev) => ({ ...prev, [parsed.moduleId]: parsed.pageId }))
          if (parsed.entityId && parsed.moduleId === 'api' && parsed.pageId === 'interfaces') {
            window.setTimeout(() => requestPageAction('api', 'interfaces', 'api:open-interface', { interfaceId: parsed.entityId }), 80)
          }
          window.setTimeout(() => {
            hashSyncLockRef.current = false
          }, 0)
        }
        applyHash()
        window.addEventListener('hashchange', applyHash)
        return () => window.removeEventListener('hashchange', applyHash)
      }, [])

      useEffect(() => {
        if (typeof window === 'undefined') return
        const recent = new Map<string, number>()
        const handleGlobalError = (rawMessage: unknown): void => {
          const safe = redactErrorMessage(rawMessage).slice(0, 160)
          // 浏览器在快速布局重排（如折叠/展开侧栏）时偶发无害的 ResizeObserver loop 通知，不向用户弹红条
          if (/ResizeObserver loop/i.test(safe)) return
          const now = Date.now()
          const last = recent.get(safe) ?? 0
          if (now - last < 10_000) return
          recent.set(safe, now)
          const code = generateErrorCode()
          showToast.error(`操作异常（${code}）：${safe}`)
          reportClientError({
            code,
            scope: 'async',
            message: safe,
          })
        }
        const onWindowError = (event: ErrorEvent): void => {
          handleGlobalError(event.error ?? event.message ?? '页面脚本执行异常')
        }
        const onUnhandledRejection = (event: PromiseRejectionEvent): void => {
          handleGlobalError(event.reason ?? '异步请求未捕获异常')
        }
        window.addEventListener('error', onWindowError)
        window.addEventListener('unhandledrejection', onUnhandledRejection)
        return () => {
          window.removeEventListener('error', onWindowError)
          window.removeEventListener('unhandledrejection', onUnhandledRejection)
        }
      }, [])

      useEffect(() => {
        if (activeModuleId !== effectiveModuleId) setActiveModuleId(effectiveModuleId)
      }, [activeModuleId, effectiveModuleId])

      const groups = module.groups
        .map((group) => ({ ...group, items: group.items.filter((page) => submenuVisible(settings, module.id, page.id)) }))
        .filter((group) => group.items.length > 0)
      const visiblePages = groups.reduce<WorkbenchPageDef[]>((all, group) => all.concat(group.items), [])
      const storedPageId = activePageByModule[module.id]
      const currentPage = visiblePages.find((page) => page.id === storedPageId) ?? visiblePages[0] ?? null
      currentRouteRef.current = {
        moduleId: module.id,
        pageId: currentPage?.id ?? '',
        label: currentPage ? t(currentPage.labelKey) : '',
        moduleLabel: t(module.labelKey),
      }

      useEffect(() => {
        if (!currentPage) {
          if (storedPageId) {
            setActivePageByModule((prev) => {
              const next = { ...prev }
              delete next[module.id]
              return next
            })
          }
          return
        }
        if (currentPage.id !== storedPageId) setActivePageByModule((prev) => ({ ...prev, [module.id]: currentPage.id }))
        const routeKey = `${module.id}/${currentPage.id}`
        const previousRouteKey = lastRouteKeyRef.current
        const routeChanged = previousRouteKey !== null && previousRouteKey !== routeKey
        lastRouteKeyRef.current = routeKey
        if (hashSyncLockRef.current) return
        if (invalidHashError) {
          hashWasInvalidRef.current = true
          return
        }
        const recoveredFromInvalid = hashWasInvalidRef.current
        hashWasInvalidRef.current = false
        const rawHash = window.location.hash
        if (!rawHash || rawHash === '#') {
          // 无 hash 进入时完全保留默认行为；用户第一次导航后开始写入地址栏。
          if (routeChanged) {
            hashSyncEnabledRef.current = true
            window.history.pushState(null, '', buildHashRoute(module.id, currentPage.id))
          }
          return
        }
        const parsed = parseHashRoute(rawHash)
        if (parsed && parsed.moduleId === module.id && parsed.pageId === currentPage.id) {
          hashSyncEnabledRef.current = true
          return
        }
        if (routeChanged || hashSyncEnabledRef.current || recoveredFromInvalid) {
          hashSyncEnabledRef.current = true
          window.history.pushState(null, '', buildHashRoute(module.id, currentPage.id))
        }
      }, [module.id, currentPage, storedPageId, invalidHashError])

      const saveSettings = async (patch: { modules?: Record<string, boolean>; submenus?: Record<string, boolean> }): Promise<void> => {
        const previous = settings
        setSettings({ modules: { ...previous.modules, ...(patch.modules ?? {}) }, submenus: { ...previous.submenus, ...(patch.submenus ?? {}) } })
        setSettingsError(null)
        try {
          const data = await call('/tp/api/settings', { method: 'PATCH', body: JSON.stringify(patch) })
          if (data?.settings) setSettings(normalizeSettings(data.settings))
          setSettingsFlash('已保存')
          window.setTimeout(() => setSettingsFlash(null), 1600)
        } catch (err) {
          setSettings(previous)
          setSettingsError(toErrorMessage(err))
        }
      }

      const toggleModule = (moduleId: string): void => {
        if (moduleId === 'testsuite') return
        const mod = MODULES.find((item) => item.id === moduleId)
        const hostKey = moduleHostKey(moduleId)
        const nextOn = settings.modules[hostKey] !== true
        const submenusPatch: Record<string, boolean> = {}
        for (const page of mod?.groups.flatMap((group) => group.items) ?? []) submenusPatch[submenuKey(moduleId, page.id)] = nextOn
        void saveSettings({ modules: { [hostKey]: nextOn }, submenus: submenusPatch })
      }

      const toggleSubmenu = (moduleId: string, pageId: string): void => {
        const key = submenuKey(moduleId, pageId)
        void saveSettings({ submenus: { [key]: settings.submenus[key] === false } })
      }

      const topModules = MODULES.filter((item) => !item.settings && moduleEnabled(item.id))
      const renderKey = currentPage ? submenuKey(module.id, currentPage.id) : ''
      const PageComponent = module.settings || !currentPage ? null : PAGE_RENDERERS[renderKey] ?? PlaceholderPage
      const [subnavCollapsed, setSubnavCollapsed] = useState<boolean>(() => {
        try {
          return typeof window !== 'undefined' && window.localStorage?.getItem('dsh-testpilot:subnav-collapsed') === '1'
        } catch {
          return false
        }
      })
      const toggleSubnav = (): void => {
        const next = !subnavCollapsed
        if (!next) setSubnavRailOverride(true)
        setSubnavCollapsed(next)
        try {
          if (typeof window !== 'undefined') window.localStorage?.setItem('dsh-testpilot:subnav-collapsed', next ? '1' : '0')
        } catch {
          // 隐私模式或受限环境禁用 localStorage 时，退化为仅当前会话生效
        }
      }
      const hostWorkspaces = useHostWorkspaces()
      const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
      const toggleGroupCollapse = (key: string): void => {
        setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }))
      }
      const quickstartPage = visiblePages.find((p) => p.id === 'overview' || p.id === 'quickstart') ?? null
      const childGroups = groups
        .map((group) => ({ ...group, items: group.items.filter((p) => !quickstartPage || p.id !== quickstartPage.id) }))
        .filter((group) => group.items.length > 0)
      const hasSubnav = Boolean(quickstartPage || childGroups.length > 0)
      const pageSubtitleText = currentPage
        ? currentPage.subtitleKey
          ? t(currentPage.subtitleKey)
          : currentPage.subtitle ?? ''
        : ''
      const workspacePageKey = `${hostWorkspaces.activeId || 'default'}:${module.id}:${currentPage?.id ?? 'none'}`

      // 子菜单自动图标栏：模块宽度不足时收起文字导航，把横向空间让给内容区。
      // 以模块自身宽度判定（不受子菜单收起后的反馈影响），并用 800/820 滞回避免边界抖动；
      // 用户点「展开完整导航」后强制保持完整导航，模块宽度恢复到 820 以上时自动清除这一覆盖。
      const [subnavRailAuto, setSubnavRailAuto] = useState<boolean>(false)
      const [subnavRailOverride, setSubnavRailOverride] = useState<boolean>(false)
      // 模块实测宽度：与图标栏自动收起的观察器共用，用于判定极窄内容区（见 compactNav）。
      const [moduleWidth, setModuleWidth] = useState<number>(0)
      const moduleRef = React.useRef<HTMLDivElement | null>(null)
      useEffect(() => {
        const node = moduleRef.current
        if (!node) return
        const apply = (): void => {
          const width = node.clientWidth
          setModuleWidth(width)
          setSubnavRailAuto((prev) => {
            if (width < 800) return true
            if (width >= 820) return false
            return prev
          })
          if (width >= 820) setSubnavRailOverride(false)
        }
        apply()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(apply)
        observer.observe(node)
        return () => observer.disconnect()
      }, [])

      // 内容区宽度分档：以 .tp-content 的实测宽度（而非视口宽度）驱动窄屏样式。
      // 宿主侧边栏展开时 1024 视口只有约 515px 可用，按视口判断的 media 查询会漏判。
      const contentRef = React.useRef<HTMLElement | null>(null)
      useEffect(() => {
        if (contentRef.current) contentRef.current.scrollTop = 0
      }, [effectiveModuleId, currentPage?.id])
      useEffect(() => {
        const node = contentRef.current
        if (!node) return
        const apply = (): void => {
          const width = node.clientWidth
          const tier = width < 640 ? 'xs' : width < 900 ? 'md' : 'lg'
          if (node.dataset.tpW !== tier) node.dataset.tpW = tier
          // 供弹层（弹窗/抽屉）按内容区实测宽度取宽：窄内容区下弹层不会明显宽于所在内容，避免整块遮挡。
          node.style.setProperty('--tp-content-w', `${width}px`)
        }
        apply()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(apply)
        observer.observe(node)
        return () => observer.disconnect()
      }, [])

      // macOS 桌面端：宿主侧边栏收起后页面贴到窗口左缘，红绿灯按钮会盖住顶部菜单，需要动态让出左侧空间。
      const topRef = React.useRef<HTMLElement | null>(null)
      const [trafficInset, setTrafficInset] = useState(0)
      useIsomorphicLayoutEffect(() => {
        const node = topRef.current
        if (!node || typeof window === 'undefined') return undefined
        const ua = window.navigator?.userAgent ?? ''
        if (!/Electron/i.test(ua) || !/Macintosh|Mac OS X/i.test(ua)) return undefined
        // 最大化 / 全屏时没有红绿灯，仅需避开宿主的左侧功能图标；非最大化窗口还要再避开红绿灯。
        const measure = (): void => {
          const fullFrame = window.outerWidth >= window.screen.availWidth - 8 && window.outerHeight >= window.screen.availHeight - 8
          const maximized = fullFrame || Boolean(document.fullscreenElement)
          const avoidWidth = maximized ? 84 : 210
          const left = node.getBoundingClientRect().left
          const next = left < avoidWidth ? Math.ceil(avoidWidth - left) : 0
          setTrafficInset((prev) => (prev === next ? prev : next))
        }
        measure()
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
        observer?.observe(document.documentElement)
        if (node.parentElement) observer?.observe(node.parentElement)
        window.addEventListener('resize', measure)
        return () => {
          observer?.disconnect()
          window.removeEventListener('resize', measure)
        }
      }, [])

      const railActive = hasSubnav && !subnavCollapsed && subnavRailAuto && !subnavRailOverride
      // 极窄内容区（模块宽度 < 640 内容档 + 65px 图标栏 + 1px 边框）不保留任何常驻子菜单：
      // 完整导航与图标栏都会挤占内容，改为顶栏「模块 / 子页面」两个选择器，内容区占满宿主宽度。
      // 选择器入口高 44px，保证触控目标；当前模块名与当前子页面名始终可见。
      const compactNav = moduleWidth > 0 && moduleWidth < 706
      const tightTop = !compactNav && moduleWidth > 0 && moduleWidth < 760

      const [mobileNavOpen, setMobileNavOpen] = useState<'module' | 'page' | null>(null)
      const [cmdOpen, setCmdOpen] = useState(false)
      const [globalRunId, setGlobalRunId] = useState<string | null>(null)
      const [apkDragOverlay, setApkDragOverlay] = useState<{ title: string; desc: string; reject: boolean } | null>(null)

      useEffect(() => {
        if (!currentPage?.id || module.settings) return
        recordRecentPage(hostWorkspaces.activeId, module.id, currentPage.id)
      }, [hostWorkspaces.activeId, module.id, currentPage?.id, module.settings])

      useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const onGlobalKey = (event: KeyboardEvent): void => {
          const target = event.target as HTMLElement | null
          const tag = target?.tagName?.toLowerCase() ?? ''
          const inEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable)
          if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
            event.preventDefault()
            setCmdOpen((v) => !v)
            return
          }
          if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 's') {
            const dialogs = Array.from(document.querySelectorAll<HTMLElement>('.tp-drawer, .tp-modal')).filter(
              (el) => el.getClientRects().length > 0,
            )
            const topDialog = dialogs[dialogs.length - 1]
            if (topDialog) {
              const form = topDialog.querySelector<HTMLFormElement>('form')
              const submitBtn = topDialog.querySelector<HTMLButtonElement>('button[type="submit"]:not(:disabled)')
              if (form && submitBtn) {
                event.preventDefault()
                form.requestSubmit(submitBtn)
              }
            }
            return
          }
          if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !inEditable) {
            if (document.querySelector('.tp-modal-mask, .tp-drawer-mask')) return
            const search = contentRef.current?.querySelector<HTMLInputElement>(
              'input.tp-search-input:not(:disabled), input[placeholder*="搜索"]:not(:disabled)',
            )
            if (search) {
              event.preventDefault()
              search.focus({ preventScroll: true })
            }
          }
        }
        window.addEventListener('keydown', onGlobalKey)
        return () => window.removeEventListener('keydown', onGlobalKey)
      }, [])
      const apkDragDepthRef = React.useRef(0)

      const resolveDragOverlay = (dt: DataTransfer | null): { title: string; desc: string; reject: boolean } => {
        const files = dt?.files
        if (files && files.length > 0) {
          const name = files[0].name || ''
          if (!name.toLowerCase().endsWith('.apk')) {
            return { title: '仅支持 .apk', desc: `文件「${name}」不是 Android 安装包，松手不会发起安装。`, reject: true }
          }
        } else if (dt?.items && dt.items.length > 0) {
          const item = dt.items[0]
          if (item.kind === 'file' && item.type && item.type !== 'application/vnd.android.package-archive' && item.type !== 'application/octet-stream') {
            return { title: '仅支持 .apk', desc: '当前拖入的文件类型不受支持，松手不会发起安装。', reject: true }
          }
        }
        const selected = (window as unknown as { __tpSelectedAndroidDevice?: { serial: string; label: string } | null }).__tpSelectedAndroidDevice
        if (selected?.label) {
          return { title: `松手安装到 ${selected.label}`, desc: '将自动切换到「环境与模拟」并执行 adb install -r。', reject: false }
        }
        return { title: '请先选择目标设备', desc: '当前未连接或未选择可用设备，请先在「环境与模拟」启动模拟器或连接真机。', reject: true }
      }

      const fileToBase64 = async (file: File): Promise<string> => {
        const buf = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        const chunk = 0x8000
        for (let i = 0; i < buf.length; i += chunk) {
          binary += String.fromCharCode(...buf.subarray(i, i + chunk))
        }
        return btoa(binary)
      }

      const handlePanelDragEnter = (e: React.DragEvent<HTMLDivElement>): void => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        e.preventDefault()
        apkDragDepthRef.current += 1
        setApkDragOverlay(resolveDragOverlay(e.dataTransfer))
      }

      const handlePanelDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        if (!apkDragOverlay) setApkDragOverlay(resolveDragOverlay(e.dataTransfer))
      }

      const handlePanelDragLeave = (e: React.DragEvent<HTMLDivElement>): void => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        apkDragDepthRef.current = Math.max(0, apkDragDepthRef.current - 1)
        if (apkDragDepthRef.current === 0) setApkDragOverlay(null)
      }

      const handlePanelDrop = (e: React.DragEvent<HTMLDivElement>): void => {
        if (!e.dataTransfer?.files?.length) {
          apkDragDepthRef.current = 0
          setApkDragOverlay(null)
          return
        }
        e.preventDefault()
        e.stopPropagation()
        apkDragDepthRef.current = 0
        setApkDragOverlay(null)
        const file = e.dataTransfer.files[0]
        if (!file) return
        if (!file.name.toLowerCase().endsWith('.apk')) {
          showToast.error('仅支持 .apk')
          return
        }
        const win = window as unknown as { electron?: { webUtils?: { getPathForFile?: (f: File) => string } } }
        const rawPath = win.electron?.webUtils?.getPathForFile?.(file) ?? (file as File & { path?: string }).path ?? ''
        if (rawPath && rawPath.startsWith('/')) {
          requestPageAction('app', 'env-simulator', 'apk-drop', { fileName: file.name, apkPath: rawPath })
          return
        }
        if (file.size > 160 * 1024 * 1024) {
          showToast.error('拖拽的 APK 超过 160 MB，请在「环境与模拟」中填写本地绝对路径或 HTTPS 地址。')
          return
        }
        void fileToBase64(file)
          .then((base64) => {
            requestPageAction('app', 'env-simulator', 'apk-drop', { fileName: file.name, base64 })
          })
          .catch(() => {
            showToast.error('读取拖入的 APK 文件失败')
          })
      }

      const mobilePageLabel = currentPage ? t(currentPage.labelKey) : hasSubnav ? '选择子页面' : ''
      const mobileNavCaret = h(
        'svg',
        { className: 'tp-mobile-nav-caret', width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4.5 6.5L8 10L11.5 6.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
      const selectPageManually = (pageId: string): void => {
        setReturnCrumb(null)
        setInvalidHashError(null)
        setActivePageByModule((prev) => ({ ...prev, [module.id]: pageId }))
      }
      const goPage = (pageId: string): void => {
        selectPageManually(pageId)
        setMobileNavOpen(null)
      }

      return h(
        'div',
        {
          className: 'tp-module',
          ref: moduleRef,
          onDragEnter: handlePanelDragEnter,
          onDragOver: handlePanelDragOver,
          onDragLeave: handlePanelDragLeave,
          onDrop: handlePanelDrop,
        },
        h(ToastHost),
        h(ConfirmHost),
        apkDragOverlay
          ? h(
              'div',
              { className: 'tp-apk-drop-mask', 'data-testid': 'apk-drop-overlay' },
              h(
                'div',
                { className: 'tp-apk-drop-card' + (apkDragOverlay.reject ? ' tp-apk-drop-reject' : '') },
                h('div', { className: 'tp-apk-drop-title' }, apkDragOverlay.title),
                h('div', { className: 'tp-apk-drop-desc' }, apkDragOverlay.desc),
              ),
            )
          : null,
        h(
          'header',
          {
            ref: topRef,
            className: `tp-workbench-top${compactNav ? ' tp-workbench-top-compact' : ''}${tightTop ? ' tp-workbench-top-tight' : ''}${trafficInset > 0 ? ' tp-workbench-top-inset' : ''}`,
            style: trafficInset > 0 ? ({ '--tp-traffic-inset': `${trafficInset}px` } as React.CSSProperties) : undefined,
          },
          h(
            'div',
            { className: 'tp-workbench-top-left' },
            compactNav
              ? h(
                  React.Fragment,
                  null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-mobile-nav-btn tp-mobile-module-picker',
                      'data-tp-mobile-picker': 'module',
                      title: `切换模块（当前：${t(module.labelKey)}）`,
                      'aria-label': `切换模块（当前：${t(module.labelKey)}）`,
                      'aria-haspopup': 'dialog',
                      'aria-expanded': mobileNavOpen === 'module',
                      onClick: () => setMobileNavOpen('module'),
                    },
                    renderModuleIcon(module.id),
                    h('span', { className: 'tp-mobile-nav-btn-label' }, t(module.labelKey)),
                    mobileNavCaret,
                  ),
                  hasSubnav
                    ? h(
                        React.Fragment,
                        null,
                        h('span', { className: 'tp-mobile-nav-sep', 'aria-hidden': 'true' }, '/'),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-mobile-nav-btn tp-mobile-page-picker',
                            'data-tp-mobile-picker': 'page',
                            title: `切换子页面（当前：${mobilePageLabel}）`,
                            'aria-label': `切换子页面（当前：${mobilePageLabel}）`,
                            'aria-haspopup': 'dialog',
                            'aria-expanded': mobileNavOpen === 'page',
                            onClick: () => setMobileNavOpen('page'),
                          },
                          h('span', { className: 'tp-mobile-nav-btn-label' }, mobilePageLabel),
                          mobileNavCaret,
                        ),
                      )
                    : null,
                )
              : [
                  h(
                    'nav',
                    { key: 'topnav', className: 'tp-topnav', role: 'tablist', 'aria-label': t('navWorkbench') },
                    topModules.map((item) =>
                      h(
                        'button',
                        {
                          key: item.id,
                          type: 'button',
                          role: 'tab',
                          'aria-selected': item.id === module.id,
                          'aria-label': t(item.labelKey),
                          className: `tp-topnav-item${item.id === module.id ? ' tp-topnav-item-active' : ''}`,
                          title: t(item.labelKey),
                          onClick: () => {
                            setReturnCrumb(null)
                            setInvalidHashError(null)
                            setActiveModuleId(item.id)
                          },
                        },
                        renderModuleIcon(item.id),
                        h('span', { className: 'tp-topnav-label' }, t(item.labelKey)),
                      ),
                    ),
                  ),
                ],
          ),
          h(
            'div',
            { className: 'tp-workbench-top-right' },
            h(LiveRunsCapsule, {
              workspaceId: hostWorkspaces.activeId,
              onOpenRun: (runId: string) => setGlobalRunId(runId),
            }),
            h(
              'button',
              {
                type: 'button',
                className: `tp-cmd-trigger${compactNav || tightTop ? ' tp-cmd-trigger-icon' : ''}`,
                'data-testid': 'command-palette-trigger',
                title: '全局命令与资产搜索（⌘K / Ctrl+K）',
                'aria-label': '打开全局命令面板',
                onClick: () => setCmdOpen(true),
              },
              h(
                'svg',
                { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                h('circle', { cx: 7, cy: 7, r: 4.5, stroke: 'currentColor', strokeWidth: 1.4 }),
                h('path', { d: 'M10.5 10.5L13.5 13.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
              ),
              compactNav || tightTop
                ? null
                : h(
                    React.Fragment,
                    null,
                    h('span', { className: 'tp-cmd-trigger-label' }, '搜索 / 命令'),
                    h('kbd', { className: 'tp-cmd-kbd' }, '⌘K'),
                  ),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-help-link tp-copy-link',
                title: '复制当前页面直达链接',
                'aria-label': '复制当前页面直达链接',
                'data-testid': 'copy-page-link',
                onClick: () => {
                  if (typeof window === 'undefined' || !currentPage) return
                  const parsed = parseHashRoute(window.location.hash)
                  const hash =
                    parsed && parsed.moduleId === module.id && parsed.pageId === currentPage.id
                      ? buildHashRoute(module.id, currentPage.id, parsed.entityId)
                      : buildHashRoute(module.id, currentPage.id)
                  const url = `${window.location.origin}${window.location.pathname}${hash}`
                  void copyText(url).then((ok) => {
                    if (ok) showToast.success('已复制当前页面链接')
                    else showToast.error('复制链接失败，请检查浏览器剪贴板权限')
                  })
                },
              },
              h(
                'svg',
                { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': 'true' },
                h('path', {
                  d: 'M8.2 11.8l3.6-3.6M7.2 8.8l-1.4 1.4a3 3 0 104.2 4.2l1.4-1.4M12.8 11.2l1.4-1.4a3 3 0 10-4.2-4.2l-1.4 1.4',
                  stroke: 'currentColor',
                  strokeWidth: 1.5,
                  strokeLinecap: 'round',
                }),
              ),
            ),
            compactNav
              ? null
              : h(
                  'a',
                  {
                    className: 'tp-help-link',
                    href: 'https://github.com/koco-co/dsh-testpilot/blob/main/docs/guide/usage.md',
                    target: '_blank',
                    rel: 'noreferrer',
                    title: '使用说明',
                    'aria-label': '使用说明',
                  },
                  h(
                    'svg',
                    { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': 'true' },
                    h('path', {
                      d: 'M10 5.1C8.5 4.2 6.7 3.8 4 4v11.1c2.7-.2 4.5.2 6 1.1 1.5-.9 3.3-1.3 6-1.1V4c-2.7-.2-4.5.2-6 1.1z',
                      stroke: 'currentColor',
                      strokeWidth: 1.35,
                      strokeLinejoin: 'round',
                    }),
                    h('path', { d: 'M10 5.1v11.1', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }),
                  ),
                ),
            h(
              'button',
              {
                type: 'button',
                className: `tp-help-link tp-copy-link tp-settings-trigger${module.settings ? ' tp-help-link-active' : ''}`,
                'data-testid': 'tp-settings-trigger',
                title: module.settings ? '返回上一页面' : 'TestPilot 设置',
                'aria-label': module.settings ? '返回上一页面' : 'TestPilot 设置',
                'aria-pressed': module.settings,
                onClick: () => {
                  if (module.settings) {
                    const target = lastModuleBeforeSettingsRef.current || 'testsuite'
                    setActiveModuleId(target === 'settings' ? 'testsuite' : target)
                  } else {
                    lastModuleBeforeSettingsRef.current = module.id
                    setActiveModuleId('settings')
                  }
                },
              },
              h(
                'svg',
                { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
                h('path', {
                  d: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
                  stroke: 'currentColor',
                  strokeWidth: 1.75,
                  strokeLinecap: 'round',
                  strokeLinejoin: 'round',
                }),
                h('circle', { cx: 12, cy: 12, r: 3, stroke: 'currentColor', strokeWidth: 1.75 }),
              ),
            ),
            h(WorkspaceSwitcher, { workspaces: hostWorkspaces, compact: compactNav || tightTop }),
          ),
        ),
        // 宿主冲突告警：紧贴顶栏下方、不随页面切换卸载；无冲突或 health 失败时渲染为 null。
        h(HostConflictBanner),
        h(
          'div',
          { className: 'tp-module-body' },
          hasSubnav && !compactNav
            ? railActive || subnavCollapsed
              ? h(
                  'nav',
                  { className: 'tp-subnav tp-subnav-rail', 'aria-label': `${t(module.labelKey)}导航（图标）` },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-subnav-rail-btn',
                      onClick: subnavCollapsed ? toggleSubnav : () => setSubnavRailOverride(true),
                      title: subnavCollapsed ? '展开侧边栏' : '展开完整导航',
                      'aria-label': subnavCollapsed ? '展开侧边栏' : '展开完整导航',
                    },
                    SidebarToggleIcon(true),
                  ),
                  quickstartPage
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: `tp-subnav-rail-item${currentPage && currentPage.id === quickstartPage.id ? ' tp-subnav-item-active' : ''}`,
                          title: t(quickstartPage.labelKey),
                          'aria-label': t(quickstartPage.labelKey),
                          'aria-current': currentPage && currentPage.id === quickstartPage.id ? 'page' : undefined,
                          onClick: () => selectPageManually(quickstartPage.id),
                        },
                        renderSubmenuIcon(quickstartPage.id),
                      )
                    : null,
                  childGroups.map((group, groupIndex) =>
                    h(
                      'div',
                      { key: `${module.id}-${groupIndex}`, className: 'tp-subnav-rail-group' },
                      group.items.map((page) =>
                        h(
                          'button',
                          {
                            key: page.id,
                            type: 'button',
                            className: `tp-subnav-rail-item${currentPage && page.id === currentPage.id ? ' tp-subnav-item-active' : ''}`,
                            title: t(page.labelKey),
                            'aria-label': t(page.labelKey),
                            'aria-current': currentPage && page.id === currentPage.id ? 'page' : undefined,
                            onClick: () => selectPageManually(page.id),
                          },
                          renderSubmenuIcon(page.id),
                        ),
                      ),
                    ),
                  ),
                  subnavCollapsed
                    ? null
                    : h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-subnav-rail-btn',
                      onClick: toggleSubnav,
                      title: '收起导航',
                      'aria-label': '收起导航',
                    },
                    SidebarToggleIcon(false),
                  ),
                )
              : h(
                'nav',
                { className: 'tp-subnav', 'aria-label': `${t(module.labelKey)}导航` },
                h(
                  'div',
                  { className: 'tp-subnav-head' },
                  h('span', { className: 'tp-subnav-head-title' }, t(module.labelKey)),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-subnav-toggle',
                      onClick: toggleSubnav,
                      title: '收起侧边栏',
                      'aria-label': '收起侧边栏',
                    },
                    SidebarToggleIcon(false),
                  ),
                ),
                    quickstartPage
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: `tp-subnav-parent-link${currentPage && currentPage.id === quickstartPage.id ? ' tp-subnav-parent-link-active' : ''}`,
                            'aria-current': currentPage && currentPage.id === quickstartPage.id ? 'page' : undefined,
                            onClick: () => selectPageManually(quickstartPage.id),
                          },
                          h('span', { className: 'tp-subnav-item-label' }, t(quickstartPage.labelKey)),
                        )
                      : null,
                childGroups.map((group, groupIndex) => {
                  const groupKey = `${module.id}-${groupIndex}`
                  const isCollapsed = Boolean(collapsedGroups[groupKey])
                  return h(
                    'div',
                    { key: groupKey, className: 'tp-subnav-group' },
                    group.title
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: `tp-subnav-title${isCollapsed ? ' tp-subnav-title-collapsed' : ''}`,
                            onClick: () => toggleGroupCollapse(groupKey),
                            'aria-expanded': !isCollapsed,
                          },
                          h('span', null, group.title),
                          h(
                            'svg',
                            { className: 'tp-subnav-title-chevron', width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                            h('path', { d: 'M4.5 6.5L8 10L11.5 6.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                          ),
                        )
                      : null,
                    !isCollapsed
                      ? group.items.map((page) =>
                          h(
                            'button',
                            {
                              key: page.id,
                              type: 'button',
                              className: `tp-subnav-item${currentPage && page.id === currentPage.id ? ' tp-subnav-item-active' : ''}`,
                              'aria-current': currentPage && page.id === currentPage.id ? 'page' : undefined,
                              onClick: () => selectPageManually(page.id),
                            },
                                h(
                                  'span',
                                  { className: 'tp-subnav-item-main' },
                                  renderSubmenuIcon(page.id),
                                  h('span', { className: 'tp-subnav-item-label' }, t(page.labelKey)),
                                ),
                              ),
                        )
                      : null,
                  )
                }),
              )
            : null,
          h(
            'section',
            { className: 'tp-content', ref: contentRef },
            h(
              ErrorBoundary,
              {
                key: workspacePageKey,
                scope: 'module',
                moduleId: module.id,
                pageId: currentPage?.id,
                workspaceId: hostWorkspaces.activeId || 'default',
                onReset: () => {
                  try {
                    window.sessionStorage?.removeItem('tp-crash')
                  } catch {
                    // 隐私模式或受限环境可能禁用 sessionStorage，忽略即可
                  }
                  setCrashCleared((prev) => ({ ...prev, [workspacePageKey]: true }))
                },
                onNavigateDefault: () => {
                  setActiveModuleId('testsuite')
                  setActivePageByModule((prev) => ({ ...prev, testsuite: 'overview' }))
                },
              },
              h(CrashProbe, {
                crashKey: workspacePageKey,
                cleared: Boolean(crashCleared[workspacePageKey]),
                moduleId: module.id,
                pageId: currentPage?.id,
              }),
              module.settings
                ? h(
                    React.Fragment,
                    null,
                    h(
                      'div',
                      { className: 'tp-content-head' },
                      h(
                        'div',
                        null,
                        h(
                          'h1',
                          { className: 'tp-content-title', style: { display: 'flex', alignItems: 'center', gap: 8 } },
                          t('navSettings'),
                          h('span', { className: 'tp-exp-badge' }, '实验性'),
                          h(InfoTip, { text: '管理顶部模块与左侧子菜单显示；修改立即保存，关闭的菜单不会出现在主面板。' }),
                        ),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () => {
                            const target = lastModuleBeforeSettingsRef.current || 'testsuite'
                            setActiveModuleId(target === 'settings' ? 'testsuite' : target)
                          },
                        },
                        '返回',
                      ),
                    ),
                    h(WorkbenchSettingsPage, {
                      flash: settingsFlash, t, settings, error: settingsError, onToggleModule: toggleModule, onToggleSubmenu: toggleSubmenu,
                    }),
                  )
                : invalidHashError
                  ? h(Empty, {
                      text: invalidHashError,
                      hint: '请检查链接是否完整，或返回功能测试首页。',
                      action: h(
                        Button,
                        {
                          variant: 'default',
                          onClick: () => {
                            setInvalidHashError(null)
                            if (typeof window !== 'undefined') window.history.replaceState(null, '', '#/testsuite/overview')
                            setActiveModuleId('testsuite')
                            setActivePageByModule((prev) => ({ ...prev, testsuite: 'overview' }))
                          },
                        },
                        '返回默认页',
                      ),
                    })
                  : currentPage && PageComponent
                    ? h(
                        React.Fragment,
                        { key: workspacePageKey },
                        returnCrumb
                          ? h(
                              'div',
                              { className: 'tp-return-bar', role: 'navigation', 'aria-label': '跨页返回导航' },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-return-btn',
                                  onClick: () => {
                                    const target = returnCrumb
                                    setReturnCrumb(null)
                                    setActiveModuleId(target.moduleId)
                                    setActivePageByModule((prev) => ({ ...prev, [target.moduleId]: target.pageId }))
                                  },
                                },
                                h('span', { 'aria-hidden': 'true' }, '‹'),
                                `返回${returnCrumb.label}`,
                              ),
                              h('button', { type: 'button', className: 'tp-return-close', 'aria-label': '关闭返回提示', title: '关闭', onClick: () => setReturnCrumb(null) }, '×'),
                            )
                          : null,
                        currentPage.ownHead
                          ? null
                          : h(
                              'div',
                              { className: 'tp-content-head' },
                              h(
                                'div',
                                null,
                                h(
                                  'h1',
                                  { className: 'tp-content-title', style: { display: 'flex', alignItems: 'center', gap: 8 } },
                                  t(currentPage.labelKey),
                                  h('span', { className: 'tp-exp-badge' }, '实验性'),
                                  pageSubtitleText ? h(InfoTip, { text: pageSubtitleText }) : null,
                                ),
                              ),
                            ),
                        h(PageComponent, { key: workspacePageKey }),
                      )
                    : h(Empty, { text: '该模块下没有可见的子菜单，请在右上角「TestPilot 设置」中开启。' }),
            ),
          ),
          compactNav && mobileNavOpen === 'module'
            ? h(
                Modal,
                {
                  title: '切换模块',
                  description: '选择要进入的测试模块；进入后可在「切换子页面」中继续选择子页面。',
                  onClose: () => setMobileNavOpen(null),
                  footer: h('button', { type: 'button', className: 'tp-btn', onClick: () => setMobileNavOpen(null) }, '关闭'),
                },
                h(
                  'div',
                  { className: 'tp-mobile-nav-list', role: 'menu', 'aria-label': '模块列表' },
                  topModules.map((item) =>
                    h(
                      'button',
                      {
                        key: item.id,
                        type: 'button',
                        role: 'menuitemradio',
                        'aria-checked': item.id === module.id,
                        className: `tp-mobile-nav-option${item.id === module.id ? ' tp-mobile-nav-option-active' : ''}`,
                        onClick: () => {
                          setInvalidHashError(null)
                          setActiveModuleId(item.id)
                          setMobileNavOpen(null)
                        },
                      },
                      h(
                        'span',
                        { className: 'tp-mobile-nav-option-main' },
                        renderModuleIcon(item.id),
                        h('span', { className: 'tp-mobile-nav-option-label' }, t(item.labelKey)),
                      ),
                      item.id === module.id
                        ? h(
                            'svg',
                            { className: 'tp-mobile-nav-check', width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                            h('path', { d: 'M3.5 8.5L6.5 11.5L12.5 5', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                          )
                        : null,
                    ),
                  ),
                ),
              )
            : null,
          compactNav && mobileNavOpen === 'page'
            ? h(
                Modal,
                {
                  title: '切换子页面',
                  description: `当前模块：${t(module.labelKey)}`,
                  onClose: () => setMobileNavOpen(null),
                  footer: h('button', { type: 'button', className: 'tp-btn', onClick: () => setMobileNavOpen(null) }, '关闭'),
                },
                h(
                  'div',
                  { className: 'tp-mobile-nav-list', role: 'menu', 'aria-label': '子页面列表' },
                  quickstartPage
                    ? h(
                        'button',
                        {
                          type: 'button',
                          role: 'menuitemradio',
                          'aria-checked': currentPage ? currentPage.id === quickstartPage.id : false,
                          className: `tp-mobile-nav-option${currentPage && currentPage.id === quickstartPage.id ? ' tp-mobile-nav-option-active' : ''}`,
                          onClick: () => goPage(quickstartPage.id),
                        },
                          h(
                            'span',
                            { className: 'tp-mobile-nav-option-main' },
                            renderSubmenuIcon(quickstartPage.id),
                            h('span', { className: 'tp-mobile-nav-option-label' }, t(quickstartPage.labelKey)),
                          ),
                        )
                    : null,
                  childGroups.map((group, groupIndex) =>
                    h(
                      'div',
                      { key: `${module.id}-${groupIndex}`, className: 'tp-mobile-nav-group' },
                      group.title ? h('div', { className: 'tp-mobile-nav-group-title' }, group.title) : null,
                      group.items.map((page) =>
                        h(
                          'button',
                          {
                            key: page.id,
                            type: 'button',
                            role: 'menuitemradio',
                            'aria-checked': currentPage ? currentPage.id === page.id : false,
                            className: `tp-mobile-nav-option${currentPage && currentPage.id === page.id ? ' tp-mobile-nav-option-active' : ''}`,
                            onClick: () => goPage(page.id),
                          },
                            h(
                              'span',
                              { className: 'tp-mobile-nav-option-main' },
                              renderSubmenuIcon(page.id),
                              h('span', { className: 'tp-mobile-nav-option-label' }, t(page.labelKey)),
                            ),
                          ),
                      ),
                    ),
                  ),
                ),
              )
            : null,
        ),
        cmdOpen
          ? h(CommandPalette, {
              React,
              h,
              useState,
              useEffect,
              call,
              useDialogDismiss,
              DialogClose,
              MODULES,
              t,
              settings,
              workspaceId: hostWorkspaces.activeId,
              open: cmdOpen,
              onClose: () => setCmdOpen(false),
              navigateWorkbench: (modId: string, pageId: string) => {
                setInvalidHashError(null)
                setActiveModuleId(modId)
                if (modId !== 'settings') {
                  setActivePageByModule((prev) => ({ ...prev, [modId]: pageId }))
                }
              },
              requestPageAction,
              openRunDrawer: (runId: string) => setGlobalRunId(runId),
              copyCurrentPageLink: () => {
                if (typeof window === 'undefined' || !currentPage) return
                const parsed = parseHashRoute(window.location.hash)
                const hash =
                  parsed && parsed.moduleId === module.id && parsed.pageId === currentPage.id
                    ? buildHashRoute(module.id, currentPage.id, parsed.entityId)
                    : buildHashRoute(module.id, currentPage.id)
                const url = `${window.location.origin}${window.location.pathname}${hash}`
                void copyText(url).then((ok) => {
                  if (ok) showToast.success('已复制当前页面链接')
                  else showToast.error('复制链接失败，请检查浏览器剪贴板权限')
                })
              },
              startAiOrganize: () => {
                void buildRequirementOrganizeTask()
                  .then((task) => startTestModeAiTask(task))
                  .then(() => showToast.success('已新开测试模式会话并预填需求拆解提示词'))
                  .catch((err: unknown) => showToast.error(toErrorMessage(err)))
              },
            })
          : null,
        globalRunId
          ? h(RunDrawer, {
              runId: globalRunId,
              onClose: () => setGlobalRunId(null),
            })
          : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      /** 仅用于脚本冒烟：无副作用地导出运行状态文案/样式映射，便于断言 6 种状态覆盖。 */
      __tpTest: { statusMeta, runStatusLabel },
      apply(ctx: any): void {
        try {
          ensureStyle(document)
          ctx.effect(() => ctx.locale.register('testpilot', dictionaries))
          const t = ctx.locale.bind('testpilot')
          // AI 会话联动：宿主提供 uiWorkspace / sessions 时，点击 AI 按钮可新开「测试模式」会话
          // 并自动预填提示词草稿（不自动发送，由用户确认或补充后再发送）。
          const ctxBridge = ctx as unknown as {
            inject?: (deps: string[], callback: (scope: {
              sessions?: { create?: (opts?: Record<string, unknown>) => Promise<string> }
              uiWorkspace?: {
                startSession?: (workspaceId: string | undefined, opts: Record<string, unknown>) => Promise<unknown> | unknown
                openSession?: (id: string) => Promise<unknown> | unknown
                selectSession?: (id: string) => void
                setDraft?: (id: string, text: string) => void
              }
              workspaces?: {
                list?: { getSnapshot?: () => { items?: Array<Record<string, unknown>> }; subscribe?: (fn: () => void) => () => void }
              }
            }) => unknown) => void
          }
          if (typeof ctxBridge.inject === 'function') {
            ctxBridge.inject(['sessions', 'uiWorkspace'], (scope) => {
              try {
                const sessions = scope.sessions
                const uiWorkspace = scope.uiWorkspace
                aiSessionBridge = async (task: AiSessionTask): Promise<string> => {
                  const text = aiTaskPrompt(task)
                  const targetWorkspaceId = workspaceSnapshot.activeId || undefined
                  if (typeof uiWorkspace?.startSession === 'function') {
                    try {
                      // DSH 的 startSession 会在目标工作区创建并打开带预设的会话，同时预填草稿。
                      // 若宿主版本不支持该预设或创建失败，则回退到显式 create，避免落到标准模式。
                      await Promise.resolve(uiWorkspace.startSession(targetWorkspaceId, {
                        agentPreset: 'test-mode',
                        prompt: text,
                        whenDraftExists: 'replace',
                      }))
                      return 'test-mode-draft'
                    } catch (error) {
                      console.warn('[dsh-testpilot] startSession failed, fallback to explicit create:', error)
                    }
                  }
                  const sessionId = await sessions?.create?.({
                    agentPreset: 'test-mode',
                    ...(targetWorkspaceId ? { workspaceId: targetWorkspaceId } : {}),
                  })
                  if (sessionId) await uiWorkspace?.openSession?.(sessionId)
                  return String(sessionId ?? '')
                }
              } catch (error) {
                aiSessionBridge = null
                console.error('[dsh-testpilot] ai session bridge unavailable:', error)
              }
              return () => {
                aiSessionBridge = null
              }
            })
            ctxBridge.inject(['workspaces'], (scope) => {
              const workspaces = scope.workspaces
              const syncWorkspaces = (): void => {
                try {
                  const snap = workspaces?.list?.getSnapshot?.()
                  const rawItems = Array.isArray(snap?.items) ? snap.items : []
                  const items: WorkspaceOption[] = rawItems.map((row: any) => ({
                    workspaceId: String(row.workspaceId ?? ''),
                    title: String(row.title || row.name || row.path || row.workspaceId || '未命名工作区'),
                    path: typeof row.path === 'string' ? row.path : undefined,
                  })).filter((row: WorkspaceOption) => row.workspaceId.length > 0)
                  // 合并本地 overlay：DSH workspaces 列表快照可能晚于恢复响应，未同步前不得丢掉刚导入的新工作区。
                  const rawIds = new Set(items.map((item) => item.workspaceId))
                  const withLocal: WorkspaceOption[] = items.slice()
                  for (const [id, option] of locallyAddedWorkspaces) {
                    if (rawIds.has(id)) {
                      locallyAddedWorkspaces.delete(id)
                      continue
                    }
                    withLocal.push(option)
                  }
                  workspaceSnapshot = reconcileWorkspaceSnapshot({ ...workspaceSnapshot, items: withLocal })
                  notifyWorkspaceListeners()
                  void seedWorkspaceRegistryIfNeeded()
                } catch {
                  // 宿主工作区快照瞬时不可读时保持当前列表，等待下次订阅推送
                }
              }
              syncWorkspaces()
              void loadWorkspaceRegistry()
              const unsub = typeof workspaces?.list?.subscribe === 'function' ? workspaces.list.subscribe(syncWorkspaces) : null
              return () => {
                if (typeof unsub === 'function') unsub()
              }
            })
          }
          ctx.effect(() => {
            const disposers: Array<() => void> = []
            const track = (value: unknown): void => {
              if (typeof value === 'function') disposers.push(value as () => void)
            }
            // main 插槽允许宿主传入 initialView（SSR 冒烟 / 深链预置）：不影响真实运行时的默认视图。
            const MainPanel = (slotProps?: { initialView?: WorkbenchInitialView }): JSX.Element =>
              h(
                ErrorBoundary,
                { scope: 'app' },
                h(WorkbenchPanel, { t, initialView: slotProps?.initialView }),
              )
            // 槽位由父 entry 的 children 表声明（main 由 client-ui-layout 在 root 声明，
            // sidebar.panellist 同理）。插件条目是 immediately 激活的，不能在 apply 里直接
            // register：声明尚未建立会抛 "slot is not declared" 并拖垮整条 boot 链。
            // 官方写法：slots.inject(slotKey, () => disposer) —— 槽位被声明时才注册。
            track(ctx.slots.inject('main', () =>
              ctx.slots.register({ name: 'main', key: 'tp-workbench', locale: 'testpilot' }, MainPanel),
            ))
            track(ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                { name: 'sidebar.panellist', id: 'tp-workbench', order: -70, locale: 'testpilot', label: () => t('navWorkbench') },
                WorkbenchIcon,
              ),
            ))
            return () => {
              for (const dispose of disposers) dispose()
            }
          })
        } catch (error) {
          // 任何 client factory 抛错都会拖垮整个 app（factory 在 boot path 上执行），
          // 这里降级本插件并留下诊断信息，而不是让 DSH 整页白屏。
          console.error('[dsh-testpilot] client apply failed:', error)
        }
      },
    }
  },
})

export {}
