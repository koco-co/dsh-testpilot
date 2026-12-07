/**
 * testpilot client：DSH Web GUI 内的「TestPilot」单入口。
 *
 * 单文件产物：ModuleLoader factory 内 require('react')，不打包 React。
 * IA：左侧栏只注册一个入口；主面板顶部为模块菜单（功能测试 / 接口自动化 /
 *     Web 自动化 / APP 自动化 / 性能测试 / 数据库配置 / 缺陷管理 / 设置），
 *     左侧子菜单随激活模块切换；模块与子菜单显隐由 /qa/api/settings 持久化。
 * 数据来自 /qa/api（loopback + 本机令牌）。
 */

import { STYLE_ID, CSS_TEXT } from './styles.js'
import { dictionaries } from './locale.js'
import { createIconHelpers } from './icons.js'
import { createTableFrame } from './table.js'
import { type AiSessionTask, aiTaskPrompt, DEFAULT_IMPORT_PROMPT, createPromptBuilders } from './prompts.js'
import { STATUS_LABEL, RUN_STATUS_CLASS, statusMeta, runStatusLabel, isRunActive, RUN_STATUS_FILTERS, SOURCE_LABEL, CATEGORY_LABEL, KIND_LABEL, resolveErrorAction, DEFAULT_SETTINGS, moduleHostKey, normalizeSettings, submenuKey, submenuVisible, setDefectModuleVisible, MODULES, type WorkbenchPageDef, type WorkbenchInitialView, type WorkbenchGroupDef, type WorkbenchModuleDef, type WorkspaceSettingsData } from './workbench-config.js'
import { createDefectModule } from './modules/defect.js'
import { createDbModule, type DbConnectionItem } from './modules/db.js'
import { createScenarioModule, emptyStepDraft, stepDraftPayload, WAIT_MAX_MS, type StepDraft, type ScenarioStepRecord, type ScenarioRecord, type ScenarioRunStep, type ScenarioRunRecord, type ScenarioResultData } from './modules/scenario.js'
import { createPerfModule, type PerfResultData } from './modules/perf.js'
import { createAppModule } from './modules/app.js'
import { createWebModule } from './modules/web.js'
import { createApiModule } from './modules/api.js'
import { createFunctionalModule } from './modules/functional.js'
import { createRunDetailSection } from './modules/run-detail.js'
import { createRunsSection } from './modules/runs.js'
import type { RunAnalysis, RunAssertion, RunRecord, RunStepResult } from './modules/run-types.js'
import { createCommandPalette, recordRecentAsset, clearRecentAssets, type CommandPaletteItem, type RecentAssetEntry } from './ui/command-palette.js'
import { parseHashRoute, buildHashRoute, copyHashLink } from './ui/hash-route.js'
import { createQueryBar } from './ui/query-bar.js'
import { createToastSystem } from './ui/toast.js'
import { createErrorBoundaries, generateErrorCode, redactErrorMessage, type ErrorReportPayload } from './ui/error-boundary.js'
import { createRunDrawerSection } from './ui/run-drawer.js'
import { createAiReviewDrawer } from './ui/ai-review-drawer.js'
import { createUiPrimitives, type QaRowAction } from './ui/primitives.js'
import { createWorkspaceSwitcher, type WorkspaceOption } from './ui/workspace-switcher.js'
import { createGuidesSection } from './modules/guides.js'
import { createSettingsSection } from './modules/settings.js'

interface QaModuleLoader {
  load(mod: { id: string; factory: (req: (id: string) => unknown) => unknown }): void
}

declare global {
  interface Window {
    __ModuleLoader__: QaModuleLoader
  }
}

window.__ModuleLoader__.load({
  id: 'dsh-testpilot',
  factory(req) {
    const React = req('react') as typeof import('react')
    const { useEffect, useState, useCallback } = React
    const useIsomorphicLayoutEffect =
      typeof document !== 'undefined' && typeof document.createElement === 'function' ? React.useLayoutEffect : useEffect
    const rawH = React.createElement
    // 全局表单包装：统一设置 noValidate 屏蔽浏览器原生校验气泡，并在提交时按 [required] 渲染输入框下方的行内红字。
    // 因此 JSX 里的 required 仅作为行内校验的锚点（同时保留无障碍语义），不会再触发原生气泡；
    // 新增表单请继续使用 required 而不是自造校验，才能复用这套行内提示。
    const h = ((type: any, props: any, ...children: any[]) => {
      if (type === 'form' && props) {
        const origSubmit = props.onSubmit
        const wrappedSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
          const formEl = event.currentTarget
          formEl.querySelectorAll('.qa-auto-field-err').forEach((n) => n.remove())
          formEl.querySelectorAll('.qa-input-err').forEach((n) => n.classList.remove('qa-input-err'))
          const requiredEls = Array.from(formEl.querySelectorAll('input[required], textarea[required], select[required]')) as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
          let firstInvalid: HTMLElement | null = null
          for (const el of requiredEls) {
            if (el.disabled) continue
            if (String(el.value ?? '').trim() === '') {
              const targetVisual = el.closest('.qa-select-wrap')?.querySelector('.qa-select-trigger') as HTMLElement | null
              const errTarget = targetVisual ?? el
              errTarget.classList.add('qa-input-err')
              const fieldWrap = el.closest('.qa-field') ?? el.closest('label') ?? el.parentElement
              const labelText = fieldWrap?.querySelector('label')?.textContent?.replace(/[（(].*?[）)]/g, '').trim() || el.getAttribute('aria-label') || '此项'
              const errDiv = document.createElement('div')
              errDiv.className = 'qa-field-err qa-auto-field-err'
              errDiv.textContent = `请填写${labelText}`
              const anchor = el.closest('.qa-select-wrap') ?? el.closest('.qa-search-wrap') ?? el
              anchor.insertAdjacentElement('afterend', errDiv)
              const clearOnce = (): void => {
                errTarget.classList.remove('qa-input-err')
                errDiv.remove()
                el.removeEventListener('input', clearOnce)
                el.removeEventListener('change', clearOnce)
              }
              el.addEventListener('input', clearOnce)
              el.addEventListener('change', clearOnce)
              if (!firstInvalid) firstInvalid = errTarget
            }
          }
          if (firstInvalid) {
            event.preventDefault()
            firstInvalid.focus?.()
            return
          }
          if (typeof origSubmit === 'function') origSubmit(event)
        }
        return rawH(type, { noValidate: true, ...props, onSubmit: wrappedSubmit }, ...children)
      }
      if (
        type === 'button' &&
        props &&
        typeof props.className === 'string' &&
        props.className.includes('qa-btn') &&
        children.length === 1 &&
        typeof children[0] === 'string'
      ) {
        const icon = inferButtonIcon(children[0])
        if (icon) return rawH(type, props, icon, children[0])
      }
      if (
        type === 'table' &&
        props &&
        typeof props.className === 'string' &&
        props.className.includes('qa-table') &&
        !props['data-no-scroll-wrap']
      ) {
        // 宽表格：整表折叠开关与显式列清单从表格属性透传给 QaTableFrame（契约见 docs/architecture/narrow-screen.md）。
        const noFold = props['data-qa-no-fold'] === true || props['data-qa-no-fold'] === ''
        const optionalCols = typeof props['data-optional-cols'] === 'string' ? props['data-optional-cols'] : ''
        const tableId = typeof props['data-qa-table-id'] === 'string' ? props['data-qa-table-id'] : ''
        return rawH(QaTableFrame, { noFold, optionalCols, tableId }, rawH(type, props, ...children))
      }
      if (
        type === 'input' &&
        props &&
        !props['data-no-search-icon'] &&
        (!props.type || props.type === 'text' || props.type === 'search') &&
        ((typeof props.className === 'string' && props.className.includes('qa-filter-search')) ||
          (typeof props.placeholder === 'string' && /搜索|查询/.test(props.placeholder)))
      ) {
        const outerStyle: React.CSSProperties = {}
        const innerStyle = props.style ? { ...props.style } : undefined
        if (innerStyle) {
          if (innerStyle.flex !== undefined) { outerStyle.flex = innerStyle.flex; delete innerStyle.flex }
          if (innerStyle.width !== undefined) { outerStyle.width = innerStyle.width; innerStyle.width = '100%' }
          if (innerStyle.minWidth !== undefined) { outerStyle.minWidth = innerStyle.minWidth; delete innerStyle.minWidth }
          if (innerStyle.maxWidth !== undefined) { outerStyle.maxWidth = innerStyle.maxWidth; delete innerStyle.maxWidth }
        }
        const wrapClass = `qa-search-wrap${typeof props.className === 'string' && props.className.includes('qa-filter-search') ? ' qa-search-wrap-grow' : ''}`
        const searchIcon = rawH(
          'svg',
          { className: 'qa-search-ico', width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          rawH('circle', { cx: 7, cy: 7, r: 4.5, stroke: 'currentColor', strokeWidth: 1.4 }),
          rawH('path', { d: 'M10.5 10.5L13.5 13.5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        )
        return rawH(
          'span',
          { className: wrapClass, style: Object.keys(outerStyle).length > 0 ? outerStyle : undefined },
          searchIcon,
          rawH(type, { ...props, className: `${props.className ?? ''} qa-search-input`.trim(), style: innerStyle }),
        )
      }
      return rawH(type, props, ...children)
    }) as typeof React.createElement
    // 宽表格外框抽到 ./table.ts：声明式 columns 用法由页面直接调用，兼容写法仍由 h 工厂自动包裹。
    const QaTableFrame = createTableFrame(h, React, QaInfoTip)

    /** 全局自定义确认弹窗桥：替代所有浏览器原生 window.confirm，必须点击内部按钮才能关闭。 */
    interface ConfirmRequest {
      title: string
      message: string
      confirmLabel: string
      danger: boolean
      resolve: (ok: boolean) => void
    }
    let activeConfirmRequest: ConfirmRequest | null = null
    const confirmListeners = new Set<() => void>()
    function qaConfirm(message: string, options?: { title?: string; confirmLabel?: string; danger?: boolean }): Promise<boolean> {
      return new Promise<boolean>((resolve) => {
        activeConfirmRequest = {
          title: options?.title ?? '确认操作',
          message,
          confirmLabel: options?.confirmLabel ?? '确定删除',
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
      const data = await call('/qa/api/workspace-registry', { method: 'PUT', body: JSON.stringify({ workspaceIds }) })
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
        const data = await call('/qa/api/workspace-registry')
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
    /** 跨面板共享的平台菜单开关状态：DSH 系统设置「TestPilot」与主面板实时同步。 */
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
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('qa:navigate', { detail: { moduleId, pageId } }))
    }
    /** 概览快捷按钮的跨页动作：导航到目标页后，由目标页消费 action 打开导入/新建模态。 */
    let pendingPageAction: { action: string; payload?: unknown; deadline: number } | null = null
    function requestPageAction(moduleId: string, pageId: string, action: string, payload?: unknown): void {
      pendingPageAction = { action, payload, deadline: Date.now() + 5000 }
      navigateWorkbench(moduleId, pageId)
      if (typeof window === 'undefined') return
      const notify = (): void => {
        window.dispatchEvent(new CustomEvent('qa:page-action', { detail: { action, payload } }))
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
        window.addEventListener('qa:page-action', onPageAction)
        return () => window.removeEventListener('qa:page-action', onPageAction)
      }, [action])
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

    async function fetchRaw(path: string, init: RequestInit = {}): Promise<Response> {
      if (!cachedToken) {
        const boot = await fetch('/qa/api/bootstrap')
        const data = await boot.json()
        if (!boot.ok || !data?.token) throw new Error(data?.error ?? '无法获取本机令牌（请通过 127.0.0.1 打开）')
        cachedToken = data.token as string
      }
      const activeWsId = workspaceSnapshot.activeId || ''
      const activeWsName = workspaceSnapshot.items.find((w) => w.workspaceId === activeWsId)?.title ?? ''
      return fetch(path, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          'x-qa-token': cachedToken as string,
          ...(activeWsId ? { 'x-qa-workspace': activeWsId } : {}),
          ...(activeWsName ? { 'x-qa-workspace-name': encodeURIComponent(activeWsName) } : {}),
        },
      })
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
      if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`)
      return data
    }

    interface AsyncState<T> {
      data: T | null
      error: string | null
      loading: boolean
      reload: () => void
    }

    function useLoad<T>(loader: () => Promise<T>, deps: unknown[]): AsyncState<T> {
      const [data, setData] = useState<T | null>(null)
      const [error, setError] = useState<string | null>(null)
      const [loading, setLoading] = useState(true)
      const [tick, setTick] = useState(0)
      const reload = useCallback(() => setTick((v) => v + 1), [])
      useEffect(() => {
        let alive = true
        setLoading(true)
        setError(null)
        loader()
          .then((value) => {
            if (alive) setData(value)
          })
          .catch((err: unknown) => {
            if (alive) setError(err instanceof Error ? err.message : String(err))
          })
          .finally(() => {
            if (alive) setLoading(false)
          })
        return () => {
          alive = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [tick, ...deps])
      return { data, error, loading, reload }
    }

    const pad2 = (value: number): string => String(value).padStart(2, '0')
    /**
     * 全站统一日期格式：日期 `YYYY/MM/DD`，日期时间 `YYYY/MM/DD HH:mm`（补零、不含秒）。
     * 兼容后端返回的 `YYYY-MM-DD` 纯日期与 ISO 时间串；非法值原样返回。
     */
    const formatDate = (value: string | undefined, options?: { withTime?: boolean }): string => {
      if (!value) return '-'
      const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
      const date = new Date(dateOnly ? `${value}T00:00:00` : value)
      if (Number.isNaN(date.getTime())) return value
      const text = `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`
      return options?.withTime && !dateOnly ? `${text} ${pad2(date.getHours())}:${pad2(date.getMinutes())}` : text
    }
    const nowText = (iso: string | undefined): string => formatDate(iso, { withTime: true })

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
     * 实时追踪未结束的运行：优先通过 SSE（GET /qa/api/runs/:id/events）接收实时步骤与压测指标流，
     * 不可用或断流时自动降级为 1.5s 轮询，直到上层把 id 移出列表（终态）或超时。
     */
    function useRunPolling<T extends RunRecord = RunRecord>(runIds: string[], onUpdate: (run: T) => void, options?: RunPollingOptions): void {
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
                const data = await call(`/qa/api/runs/${encodeURIComponent(id)}`)
                if (!alive || stopped) return
                const item = data.item as T | undefined
                if (item) {
                  latestById.set(id, item)
                  onUpdateRef.current(item)
                }
              } catch (err) {
                if (!alive || stopped) return
                onErrorRef.current?.(err instanceof Error ? err.message : String(err))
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
              const boot = await fetch('/qa/api/bootstrap')
              const data = await boot.json()
              if (boot.ok && data?.token) cachedToken = data.token as string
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
            const es = new EventSource(`/qa/api/runs/${encodeURIComponent(id)}/events?${qs.toString()}`)
            sources.set(id, es)
            es.addEventListener('snapshot', (ev) => {
              if (!alive || stopped) return
              try {
                const payload = JSON.parse((ev as MessageEvent).data) as { run?: T }
                if (payload.run) {
                  latestById.set(id, payload.run)
                  onUpdateRef.current(payload.run)
                }
              } catch { /* ignore malformed */ }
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
              } catch { /* ignore */ }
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
              } catch { /* ignore */ }
            })
            es.addEventListener('done', (ev) => {
              if (!alive || stopped) return
              try {
                const payload = JSON.parse((ev as MessageEvent).data) as { run?: T }
                if (payload.run) {
                  latestById.set(id, payload.run)
                  onUpdateRef.current(payload.run)
                }
              } catch { /* ignore */ }
              es.close()
              sources.delete(id)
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
          const data = await call(`/qa/api/runs/${encodeURIComponent(props.runId)}/cancel`, { method: 'POST' })
          props.onCanceled(data.item as RunRecord)
        } catch (err) {
          props.onError?.(err instanceof Error ? err.message : String(err))
        } finally {
          setBusy(false)
        }
      }
      return h(
        'button',
        { type: 'button', className: 'qa-btn qa-btn-danger', disabled: busy, onClick: () => { void cancel() } },
        busy ? '取消中…' : '取消',
      )
    }

    /** 空态：图标 + 标题 + 可选说明/CTA，几何对齐内置「自动化任务」空态。 */
    function Empty(props: { text: string; hint?: string; action?: React.ReactNode }): JSX.Element {
      return h(
        'div',
        { className: 'qa-empty' },
        h(
          'div',
          { className: 'qa-empty-icon', 'aria-hidden': 'true' },
          h(
            'svg',
            { width: 44, height: 44, viewBox: '0 0 44 44', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' },
            h('rect', { x: 9.5, y: 12.5, width: 25, height: 19, rx: 4, stroke: 'currentColor', strokeWidth: 1.4 }),
            h('path', { d: 'M14.5 20h15M14.5 25h9', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
            h('circle', { cx: 31, cy: 31, r: 7, fill: 'var(--dsw-alias-bg-base, #fff)', stroke: 'currentColor', strokeWidth: 1.4 }),
            h('path', { d: 'M31 27.5v3.6l2.6 1.6', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
          ),
        ),
        h('div', { className: 'qa-empty-title' }, props.text),
        props.hint ? h('div', { className: 'qa-empty-desc' }, props.hint) : null,
        props.action ? h('div', { className: 'qa-empty-action' }, props.action) : null,
      )
    }

    /** 长列表分页（#62）：每页 20 条，筛选结果变化时回到第 1 页。 */
    function usePaged<T>(items: T[], pageSize = 20): { page: number; setPage: (page: number) => void; items: T[]; pageCount: number } {
      const [page, setPage] = React.useState(1)
      const pageCount = Math.max(1, Math.ceil(items.length / pageSize))
      React.useEffect(() => {
        setPage((prev) => (prev > pageCount ? pageCount : prev))
      }, [pageCount])
      React.useEffect(() => {
        setPage(1)
      }, [items.length])
      const safePage = Math.min(Math.max(1, page), pageCount)
      return { page: safePage, setPage, items: items.slice((safePage - 1) * pageSize, safePage * pageSize), pageCount }
    }

    function QaPager(props: { page: number; total: number; pageSize?: number; onPage: (page: number) => void }): JSX.Element | null {
      const pageSize = props.pageSize ?? 20
      const pageCount = Math.max(1, Math.ceil(props.total / pageSize))
      const [jumpInput, setJumpInput] = React.useState('')
      if (props.total <= pageSize) return null
      const page = Math.min(Math.max(1, props.page), pageCount)
      return h(
        'div',
        { className: 'qa-pager' },
        h('span', { className: 'qa-hint' }, `第 ${page} / ${pageCount} 页 · 共 ${props.total} 条`),
        h('button', { type: 'button', className: 'qa-btn qa-btn-sm', disabled: page <= 1, onClick: () => props.onPage(page - 1) }, '上一页'),
        h('button', { type: 'button', className: 'qa-btn qa-btn-sm', disabled: page >= pageCount, onClick: () => props.onPage(page + 1) }, '下一页'),
        pageCount > 10
          ? h(
              'form',
              {
                className: 'qa-pager-jump',
                style: { display: 'inline-flex', alignItems: 'center', gap: 4 },
                onSubmit: (e: React.FormEvent) => {
                  e.preventDefault()
                  const num = Number.parseInt(jumpInput, 10)
                  if (Number.isFinite(num) && num >= 1 && num <= pageCount) {
                    props.onPage(num)
                    setJumpInput('')
                  }
                },
              },
              h('input', {
                type: 'number',
                min: 1,
                max: pageCount,
                placeholder: '页码',
                value: jumpInput,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setJumpInput(e.target.value),
                style: { width: 56, padding: '2px 6px', fontSize: 12 },
              }),
              h('button', { type: 'submit', className: 'qa-btn qa-btn-sm' }, '跳转'),
            )
          : null,
      )
    }

    function Field(props: { label: string; children?: React.ReactNode }): JSX.Element {
      return h('div', { className: 'qa-field' }, h('label', null, props.label), props.children)
    }

    /** 按钮前缀图标：对齐 DSH 原生（刷新 ↻ / 新建 + / 查询 🔍 / 导入 / 导出 / AI）。 */
    const { inferButtonIcon, SidebarToggleIcon, renderModuleIcon, renderSubmenuIcon } = createIconHelpers(h)

    const {
      QaButton,
      QaRowActions,
      QaActionMenu,
      QaBatchBar,
      QaSelect,
      QaSeg,
      QaFilterBar,
      useDialogDismiss,
      DialogClose,
      QaModal,
      Drawer,
      DrawerSection,
      Kv,
    } = createUiPrimitives({
      React,
      h,
      useState,
      useEffect,
      useIsomorphicLayoutEffect,
      inferButtonIcon,
    })

    const { QueryBar } = createQueryBar({
      React,
      h,
      useState,
      useEffect,
      call,
      QaButton,
      QaSelect,
      QaModal,
    })

    const {
      AddWorkspaceModal,
      WorkspaceSwitcher,
      WorkspaceRegistrySection,
    } = createWorkspaceSwitcher({
      React,
      h,
      useState,
      useEffect,
      QaModal,
      QaButton,
      qaConfirm,
      useHostWorkspaces,
    })

    /** 全局确认弹窗渲染宿主。 */
    function QaConfirmHost(): JSX.Element | null {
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
        QaModal,
        {
          title: req.title,
          onClose: () => settleConfirm(false),
          footer: h(
            React.Fragment,
            null,
            h('button', { type: 'button', className: 'qa-btn', onClick: () => settleConfirm(false) }, '取消'),
            h(
              'button',
              {
                type: 'button',
                className: req.danger ? 'qa-btn qa-btn-danger' : 'qa-btn qa-btn-primary',
                onClick: () => settleConfirm(true),
              },
              req.confirmLabel,
            ),
          ),
        },
        h('p', { style: { margin: '4px 0 0', fontSize: 13.5, lineHeight: 1.65, color: 'var(--dsw-alias-label-secondary,#555)' } }, req.message),
      )
    }

    /** DSH 风格信息提示气泡（简洁文案 + i 图标，悬停展示详细说明）。
     * 气泡采用 fixed 定位并在展开时按视口夹取坐标：内容区较窄时靠近右缘的提示不会再被 overflow 裁掉。 */
    function QaInfoTip(props: { text: string; label?: string }): JSX.Element {
      const placePop = (event: React.FocusEvent<HTMLSpanElement> | React.MouseEvent<HTMLSpanElement>): void => {
        const host = event.currentTarget
        const pop = host.lastElementChild as HTMLElement | null
        if (!pop || typeof window === 'undefined') return
        const hostRect = host.getBoundingClientRect()
        const popRect = pop.getBoundingClientRect()
        const maxLeft = Math.max(8, window.innerWidth - popRect.width - 8)
        const left = Math.min(Math.max(hostRect.left, 8), maxLeft)
        const below = hostRect.bottom + 8
        const top = below + popRect.height > window.innerHeight - 8 ? Math.max(8, hostRect.top - popRect.height - 8) : below
        pop.style.left = `${Math.round(left)}px`
        pop.style.top = `${Math.round(top)}px`
      }
      return h(
        'span',
        { className: 'qa-info-tip', tabIndex: 0, 'aria-label': props.label ?? '详细说明', onMouseEnter: placePop, onFocus: placePop },
        h(
          'span',
          { className: 'qa-info-tip-btn', 'aria-hidden': 'true' },
          h(
            'svg',
            { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none' },
            h('circle', { cx: 8, cy: 8, r: 6.25, stroke: 'currentColor', strokeWidth: 1.3 }),
            h('path', { d: 'M8 7.2v3.6', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
            h('circle', { cx: 8, cy: 5.1, r: 0.85, fill: 'currentColor' }),
          ),
        ),
        h('span', { className: 'qa-info-tip-pop', role: 'tooltip' }, props.text),
      )
    }

    /** 组件层：加载态（spinner + 文案），供异步面板统一使用。 */
    function QaLoading(props: { text?: string }): JSX.Element {
      return h('div', { className: 'qa-loading' }, h('span', { className: 'qa-spinner' }), props.text ?? '加载中…')
    }


    /** 极简 CSV 解析：第一行为表头，每行输出一组 {{变量}}；支持引号包裹与 "" 转义。 */
    /** 平台内部跳转按钮：把新手从概览/只读页直接带到可操作页面。 */
    function QaNavButton(props: {
      children?: React.ReactNode
      moduleId: string
      pageId: string
      variant?: 'default' | 'primary'
      size?: 'sm' | 'md'
    }): JSX.Element {
      const variant = props.variant ?? 'default'
      const classes = 'qa-btn' + (variant === 'primary' ? ' qa-btn-primary' : '') + (props.size === 'sm' ? ' qa-btn-sm' : '')
      return h(
        'button',
        { type: 'button', className: classes, onClick: () => navigateWorkbench(props.moduleId, props.pageId) },
        props.children ?? '打开',
      )
    }

    /** 只读页的下一步入口：把新手引到可以真正修改/执行数据的页面。 */
    function QaQuickLinks(props: {
      links: Array<{ label: string; moduleId: string; pageId: string }>
      hint?: string
    }): JSX.Element {
      return h(
        'div',
        { className: 'qa-quick-links' },
        props.hint ? h('span', { className: 'qa-hint' }, props.hint) : null,
        props.links.map((link) => h(QaNavButton, { key: link.moduleId + ':' + link.pageId, moduleId: link.moduleId, pageId: link.pageId, size: 'sm' }, link.label)),
      )
    }

    /** 页面级头部：自带标题 + 实验性标签 + 简洁副标题（长说明自动收敛为 i Tooltip）+ 右侧快捷按钮组。 */
    function PageHead(props: { title: string; subtitle?: string; tooltip?: string; actions?: React.ReactNode }): JSX.Element {
      const rawSub = props.subtitle ?? ''
      const tipText = props.tooltip ?? ''
      return h(
        'div',
        { className: 'qa-content-head qa-page-head' },
        h(
          'div',
          { className: 'qa-page-head-text' },
          h('h1', { className: 'qa-major-heading' }, props.title, h('span', { className: 'qa-exp-badge' }, '实验性')),
          rawSub
            ? h(
                'p',
                { className: 'qa-content-sub' },
                h('span', { className: 'qa-content-sub-text' }, rawSub),
                tipText ? h(QaInfoTip, { text: tipText }) : null,
              )
            : null,
        ),
        props.actions ? h('div', { className: 'qa-page-actions' }, props.actions) : null,
      )
    }

    /** 通用快速开始大方框步骤引导（单一大方框包裹全部步骤，带序号、说明、操作入口与箭头指引）。 */
    interface QuickStartCardDef {
      title: string
      tag?: string
      desc: string
      status?: string
      cta: string
      extraAction?: { label: string; onClick: () => void; disabled?: boolean }
      disabled?: boolean
      onClick: () => void
    }
    function QuickStartGrid(props: { cards: QuickStartCardDef[]; title?: string; subtitle?: string }): JSX.Element {
      const [collapsed, setCollapsed] = useState(false)
      const useThreeCols = props.cards.length === 3 || props.cards.length >= 5
      const firstTitle = props.cards[0]?.title ?? '第一步'
      return h(
        'div',
        { className: 'qa-qs-box', 'aria-label': '快速开始引导' },
        h(
          'div',
          { className: 'qa-qs-box-head' },
          h(
            'div',
            null,
            h('h3', { className: 'qa-qs-box-title' }, props.title ?? '推荐路径'),
            h('p', { className: 'qa-qs-box-sub' }, props.subtitle ?? `首次使用，从「${firstTitle}」开始。`),
          ),
          h(
            'button',
            { type: 'button', className: 'qa-qs-box-toggle', onClick: () => setCollapsed((v) => !v) },
            collapsed ? '展开' : '收起',
          ),
        ),
        !collapsed
          ? h(
              'div',
              { className: `qa-qs-steps-grid${useThreeCols ? ' qa-qs-steps-grid-3' : ''}`, role: 'list' },
              props.cards.map((card, idx) =>
                h(
                  'div',
                  { key: idx, className: `qa-qs-step-item${idx === 0 ? ' qa-qs-step-item-first' : ''}`, role: 'listitem' },
                  h(
                    'div',
                    { className: 'qa-qs-step-main' },
                    h('span', { className: 'qa-qs-step-badge' }, String(idx + 1)),
                    h(
                      'div',
                      { className: 'qa-qs-step-body' },
                      h('div', { className: 'qa-qs-step-title' }, card.title),
                      h('div', { className: 'qa-qs-step-desc' }, card.desc),
                      card.status ? h('div', { className: 'qa-qs-step-status' }, card.status) : null,
                      h(
                        'div',
                        { className: 'qa-qs-step-actions' },
                        idx === 0
                          ? h(QaButton, { size: 'sm', variant: 'primary', disabled: card.disabled, onClick: card.onClick }, card.cta.replace(/\s*→$/, ''))
                          : h('button', { type: 'button', className: 'qa-qs-step-link', disabled: card.disabled, onClick: card.onClick }, card.cta.replace(/\s*→$/, '')),
                        card.extraAction
                          ? h('button', { type: 'button', className: 'qa-qs-step-link', disabled: card.extraAction.disabled, onClick: card.extraAction.onClick }, card.extraAction.label)
                          : null,
                      ),
                    ),
                  ),
                  idx < props.cards.length - 1
                    ? h(
                        'svg',
                        { className: 'qa-qs-step-chevron', width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                        h('path', { d: 'M6 4l4 4-4 4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                      )
                    : null,
                ),
              ),
            )
          : null,
      )
    }

    /** 仓库绝对路径对使用者是噪音：展示末两级并保留完整路径到 title。 */
    function shortRepoPath(value: string): string {
      const parts = String(value).split('/').filter(Boolean)
      return parts.length > 2 ? '…/' + parts.slice(-2).join('/') : value
    }

    function parseCsvRows(text: string): Array<Record<string, string>> {
      const content = text.replace(/^\uFEFF/, '')
      const rows: string[][] = []
      let row: string[] = []
      let field = ''
      let quoted = false
      for (let index = 0; index < content.length; index += 1) {
        const char = content[index]
        if (quoted) {
          if (char === '"') {
            if (content[index + 1] === '"') {
              field += '"'
              index += 1
            } else {
              quoted = false
            }
          } else {
            field += char
          }
        } else if (char === '"') {
          quoted = true
        } else if (char === ',') {
          row.push(field)
          field = ''
        } else if (char === '\n') {
          row.push(field)
          rows.push(row)
          row = []
          field = ''
        } else if (char !== '\r') {
          field += char
        }
      }
      row.push(field)
      rows.push(row)
      const useful = rows.filter((entry) => entry.some((cell) => cell.trim() !== ''))
      if (useful.length < 2) throw new Error('CSV 至少需要一行表头和一行数据')
      const headers = useful[0].map((cell, column) => cell.trim() || 'column_' + String(column + 1))
      return useful.slice(1).map((cells) => {
        const record: Record<string, string> = {}
        headers.forEach((header, column) => {
          record[header] = (cells[column] ?? '').trim()
        })
        return record
      })
    }

    /** 组件层：CSV 导入按钮（隐藏 file input，解析成数据行后交给调用方填充 JSON）。 */
    function CsvImportButton(props: { onRows: (rows: Array<Record<string, string>>) => void; onError: (message: string | null) => void; disabled?: boolean }): JSX.Element {
      return h(
        'label',
        { className: 'qa-btn qa-btn-sm qa-file-btn', title: '导入 CSV：第一行是表头，每行生成一组 {{变量}}' },
        '导入 CSV',
        h('input', {
          type: 'file',
          accept: '.csv,text/csv',
          disabled: props.disabled,
          style: { display: 'none' },
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            void file
              .text()
              .then((content) => {
                props.onRows(parseCsvRows(content))
                props.onError(null)
              })
              .catch((err: unknown) => props.onError(err instanceof Error ? err.message : String(err)))
          },
        }),
      )
    }

    /** AI 会话联动的任务载荷：开场目的、上下文要点、具体执行要求。 */
    async function startTestModeAiTask(task: AiSessionTask): Promise<string> {
      if (!aiSessionBridge) {
        throw new Error('当前页面未检测到 DSH 会话服务，请直接在左侧新建「测试模式」会话继续操作。')
      }
      return aiSessionBridge(task)
    }

    const { CommandPalette } = createCommandPalette({ React, h, useState, useEffect })
    const { qaToast, QaToastHost } = createToastSystem({ h, useState, useEffect })
    const reportClientError = (payload: ErrorReportPayload): void => {
      void call('/qa/api/client-errors', {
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
    const { QaErrorBoundary } = createErrorBoundaries({
      React,
      h,
      onReportError: reportClientError,
      onCopySuccess: () => qaToast.info('已复制脱敏错误详情'),
      onCopyError: () => qaToast.error('复制失败，请手动记录错误编号'),
    })

    /** Shimmer 骨架屏：用于图表与面板加载态，避免显示空态时钟图标；保留屏幕阅读器「加载中…」文本。 */
    function QaSkeleton(props: { rows?: number; label?: string }): JSX.Element {
      const count = props.rows ?? 3
      const widths = ['68%', '92%', '54%', '82%']
      return h(
        'div',
        { className: 'qa-skeleton-wrap', role: 'status', 'aria-busy': 'true' },
        h('span', { className: 'qa-sr-only' }, props.label ?? '加载中…'),
        Array.from({ length: count }, (_, idx) =>
          h('div', { key: idx, className: 'qa-skeleton-bar', style: { width: widths[idx % widths.length] } }),
        ),
      )
    }

    /** 构造失败排查任务上下文：运行摘要、请求响应与失败断言明细。 */
    const {
      buildFailureTriageAiTask,
      buildDbSqlAiTask,
      buildPerfScenarioAiTask,
      buildWebScriptAiTask,
      buildWebScriptFromCaseAiTask,
      buildAppScriptFromCaseAiTask,
      buildBatchWebScriptsAiTask,
      buildInterfaceAiTask,
      buildScenarioAiTask,
      buildSourceAiTask,
      buildRequirementOrganizeTask,
      buildPerfAiTask,
      buildCoverageGapAiTask,
      buildScenarioDebugAiTask,
      buildDependencyToScenarioAiTask,
      buildDefectTriageAiTask,
    } = createPromptBuilders(call)

    function ErrorBanner({ error, action }: { error: string | null; action?: { label: string; moduleId: string; pageId: string } | null }): JSX.Element | null {
      if (!error) return null
      const jump = action ?? resolveErrorAction(error)
      return h(
        'div',
        { className: `qa-alert-bar${jump ? ' qa-alert-actionable' : ''}`, role: 'alert' },
        h(
          'div',
          { className: 'qa-alert-main' },
          h(
            'svg',
            { className: 'qa-alert-ico', width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
            h('circle', { cx: 8, cy: 8, r: 6.5, stroke: 'currentColor', strokeWidth: 1.4 }),
            h('path', { d: 'M8 4.8v3.8', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
            h('circle', { cx: 8, cy: 11.2, r: 0.9, fill: 'currentColor' }),
          ),
          h('span', { className: 'qa-alert-text' }, error),
        ),
        jump
          ? h(
              'button',
              {
                type: 'button',
                className: 'qa-alert-jump',
                onClick: () => navigateWorkbench(jump.moduleId, jump.pageId),
              },
              `${jump.label} →`,
            )
          : null,
      )
    }

    interface ApiAssertion {
      type: string
      path?: string
      expected?: unknown
      message?: string
    }

    interface ApiExtract {
      name: string
      from: string
      expr: string
    }

    type DefectStatus = 'open' | 'in_progress' | 'resolved' | 'closed'

    interface DefectRecord {
      id: string
      runId: string | null
      title: string
      severity: string
      status: DefectStatus
      description: string
      expected: string
      actual: string
      steps: string[]
      assignee: string
      createdAt: string
      updatedAt: string
    }

    /** JSON.stringify 的展示兜底：undefined / 循环引用不抛错。 */
    const jsonText = (value: unknown): string => {
      if (value === undefined) return 'undefined'
      try {
        const text = JSON.stringify(value)
        return text === undefined ? String(value) : text
      } catch {
        return String(value)
      }
    }

    interface OverviewData {
      project: { id: string; key: string; name: string } | null
      counts: {
        docs: number
        testpoints: number
        cases: number
        projects: number
        interfaces: number
        environments: number
        runs: number
        functionModules: number
        businessRules: number
        defects: number
        openDefects: number
        clarifications?: number
        openClarifications?: number
      }
      progress: {
        rules: { total: number; confirmed: number }
        testpoints: { total: number; confirmed: number }
        cases: { total: number; confirmed: number }
      }
      modules: Array<{ id: string; name: string; status: string; ruleCount: number; caseCount: number; testpointCount?: number; openClarificationCount?: number; updatedAt: string }>
      recentDocs: Array<{ id: string; title: string; status: string; updatedAt: string }>
      recentRuns: Array<{ id: string; kind: string; status: string; startedAt: string }>
      runsTrend: Array<{ date: string; passed: number; failed: number }>
      defectSeverity: Record<string, number>
    }

    function ProgressRow(props: { label: string; current: number; total: number }): JSX.Element {
      const percent = props.total > 0 ? Math.round((props.current / props.total) * 100) : 0
      return h(
        'div',
        { className: 'qa-progress-row' },
        h(
          'div',
          { className: 'qa-progress-label' },
          h('span', null, props.label),
          h('span', { className: 'qa-mono' }, `${props.current} / ${props.total}`),
        ),
        h('div', { className: 'qa-progress' }, h('div', { className: 'qa-progress-fill', style: { width: `${percent}%` } })),
      )
    }

    interface ApiItem {
      id: string
      name: string
      method: string
      path: string
      module: string
      summary: string
      status: string
      source: string
      headers: Record<string, string>
      assertions: ApiAssertion[]
      extracts: ApiExtract[]
      /** OpenAPI 参数定义：调试时按 in=body 预填请求体模板。 */
      params?: Array<{ name: string; in: string }>
      updatedAt: string
    }

    /** 接口列表卡片行：请求方法色标（沿用现有色板），未知方法回退灰色。 */
    const methodClass = (method: string): string => {
      const value = method.toLowerCase()
      return ['get', 'post', 'put', 'patch', 'delete'].includes(value) ? value : 'other'
    }

    interface EnvItem {
      id: string
      name: string
      baseUrl: string
      variables: Array<{ key: string; value: string; secret: boolean; masked?: string | null }>
      updatedAt: string
    }

    interface GitCommitItem {
      hash: string
      date: string
      author: string
      subject: string
    }

    interface SourceOverviewItem {
      repo: string
      branch: string
      status: string[]
      commits: GitCommitItem[]
      sourceDir?: string
      baseline?: string
      baselineAt?: string
      range?: string
    }

    interface ExperienceItem {
      id: string
      title: string
      content: string
      tags: string[]
      meta: { createdAt: string; updatedAt: string; createdBy?: string }
    }

    type RunItem = RunRecord


    const {
      DEFECT_STATUS_LABEL,
      DEFECT_STATUS_CLASS,
      DEFECT_ACTIONS,
      DEFECT_SEVERITY_LABEL,
      DEFECT_SEVERITY_CLASS,
      DefectStatusBadge,
      DefectSeverityBadge,
      DefectPage,
      DefectDrawer,
    } = createDefectModule({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
      formatMs: (ms) => (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`) : '—'),
      StatCard: (p: any) => h(StatCard, p),
      QaButton,
      QaRowActions,
      QaSelect,
      QueryBar,
      QaSeg,
      ErrorBanner,
      Drawer,
      DrawerSection,
      Kv,
      Empty,
      Field,
      RunDrawer: (p: any) => h(RunDrawer, p),
      QaTableFrame,
      QaPager,
      usePaged,
    })

    const { AnalysisSection, ReportExportSection } = createRunDetailSection({
      h,
      useState,
      call,
      DrawerSection,
      ErrorBanner,
      startTestModeAiTask,
      buildFailureTriageAiTask,
      downloadFile,
    })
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

    const { AssertionsTable, DefectSection, RunDrawer } = createRunDrawerSection({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatMs: (ms) => formatMs(ms),
      jsonText,
      getCachedToken: () => cachedToken,
      activeWorkspaceId: () => workspaceSnapshot.activeId,
      Drawer,
      DrawerSection,
      Kv,
      Empty,
      Badge,
      QaButton,
      QaModal,
      ErrorBanner,
      AnalysisSection,
      ReportExportSection,
      DefectStatusBadge,
      DEFECT_ACTIONS,
    })

    // ---------------------------------------------------------------------
    // 统一平台 IA：左侧栏只保留一个入口「TestPilot」
    // 主面板 = 顶部模块菜单（含设置） + 模块标题区 + 左侧子菜单（随模块切换）
    // 模块/子菜单显隐由 /qa/api/settings 持久化（testsuite↔functional、api 锁定开启）
    // ---------------------------------------------------------------------

    function PlaceholderPage(): JSX.Element {
      return h('div', { className: 'qa-placeholder' }, '这个页面还没有实现，后续版本补齐。')
    }

    function StatCard(props: { label: string; value: string | number; hint?: string }): JSX.Element {
      return h(
        'div',
        { className: 'qa-card' },
        h('h3', null, props.label),
        h('div', { className: 'qa-num' }, props.value),
        props.hint ? h('div', { className: 'qa-hint' }, props.hint) : null,
      )
    }

    const formatMs = (ms: number | null | undefined): string => {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—'
      return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`
    }

    const { RunsTab } = createRunsSection({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
      formatMs,
      isRunActive,
      Badge,
      QaSelect,
      Field,
      ErrorBanner,
      Empty,
      RunCancelButton,
      RunDrawer,
      QaModal,
      QaTableFrame,
      QaPager,
      usePaged,
      QueryBar,
    })

    interface TrendDay {
      key: string
      label: string
      passed: number
      failed: number
    }

    const dayKey = (date: Date): string =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

    /** 最近 N 天（含今天，默认 7）按 startedAt 日期分组的回放次数。 */
    function buildWeekTrend(items: RunItem[], spanDays = 7): TrendDay[] {
      const days: TrendDay[] = []
      const today = new Date()
      today.setHours(0, 0, 0, 0)
      for (let offset = spanDays - 1; offset >= 0; offset -= 1) {
        const date = new Date(today)
        date.setDate(today.getDate() - offset)
        const key = dayKey(date)
        days.push({ key, label: key.slice(5), passed: 0, failed: 0 })
      }
      for (const item of items) {
        const date = new Date(item.startedAt)
        if (Number.isNaN(date.getTime())) continue
        const bucket = days.find((day) => day.key === dayKey(date))
        if (!bucket) continue
        if (item.status === 'passed') bucket.passed += 1
        else if (item.status === 'failed' || item.status === 'error') bucket.failed += 1
      }
      return days
    }

    function RunTrendPanel(props: { title: string; days: TrendDay[]; loading: boolean; emptyText: string; spanDays: number }): JSX.Element {
      const { days, loading } = props
      const trendTotal = days.reduce((sum, day) => sum + day.passed + day.failed, 0)
      const trendMax = Math.max(1, ...days.map((day) => day.passed + day.failed))
      return h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, props.title), h('span', { className: 'qa-hint' }, '按开始日期统计')),
        loading
          ? h(QaSkeleton, { rows: 4, label: '加载中…' })
          : trendTotal === 0
            ? h(Empty, { text: props.emptyText })
            : h(
                'div',
                { className: 'qa-chart-body' },
                h(
                  'div',
                  { className: 'qa-legend' },
                  h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-pass' }), `通过 ${days.reduce((sum, day) => sum + day.passed, 0)}`),
                  h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-fail' }), `失败 ${days.reduce((sum, day) => sum + day.failed, 0)}`),
                ),
                h(
                  'div',
                  { className: 'qa-bars' },
                  days.map((day) => {
                    const total = day.passed + day.failed
                    const stackPx = total > 0 ? Math.max(4, Math.round((total / trendMax) * 130)) : 0
                    const passPx = total > 0 ? Math.round((day.passed / total) * stackPx) : 0
                    const failPx = Math.max(0, stackPx - passPx)
                    return h(
                      'div',
                      { key: day.key, className: 'qa-bar-col', title: `${day.key}：通过 ${day.passed}，失败 ${day.failed}` },
                      h('div', { className: 'qa-bar-total' }, total > 0 ? String(total) : ''),
                      h(
                        'div',
                        { className: 'qa-bar-track' },
                        total > 0
                          ? h(
                              'div',
                              { className: 'qa-bar-stack', style: { height: stackPx } },
                              passPx > 0 ? h('div', { className: 'qa-bar-pass', style: { height: passPx } }) : null,
                              failPx > 0 ? h('div', { className: 'qa-bar-fail', style: { height: failPx } }) : null,
                            )
                          : null,
                      ),
                      h('div', { className: 'qa-bar-label' }, day.label),
                    )
                  }),
                ),
              ),
      )
    }

    /** 结果分布 donut：通过/失败占比，接口概览与 Web 概览共用。 */
    function ResultDonutPanel(props: { title: string; total: number; passed: number; failed: number; loading: boolean; emptyText: string; unitLabel?: string }): JSX.Element {
      const { total, passed, failed } = props
      const passRatio = total > 0 ? passed / total : 0
      const failRatio = total > 0 ? failed / total : 0
      const donutRadius = 44
      const donutCircumference = 2 * Math.PI * donutRadius
      return h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, props.title), h('span', { className: 'qa-hint' }, '通过率 = 通过 ÷ (通过+失败)')),
        props.loading
          ? h(QaSkeleton, { rows: 3, label: '加载中…' })
          : total === 0
            ? h(Empty, { text: props.emptyText })
            : h(
                'div',
                { className: 'qa-donut-body' },
                h(
                  'svg',
                  { width: 132, height: 132, viewBox: '0 0 132 132', role: 'img', 'aria-label': props.title },
                  h('circle', { cx: 66, cy: 66, r: donutRadius, fill: 'none', stroke: 'var(--dsw-alias-border-l1,#eef0f3)', strokeWidth: 14 }),
                  failed > 0
                    ? h('circle', {
                        cx: 66,
                        cy: 66,
                        r: donutRadius,
                        fill: 'none',
                        stroke: 'var(--dsw-alias-state-error-primary,#ef4444)',
                        strokeWidth: 14,
                        strokeDasharray: `${donutCircumference * failRatio} ${donutCircumference}`,
                        transform: 'rotate(-90 66 66)',
                      })
                    : null,
                  passed > 0
                    ? h('circle', {
                        cx: 66,
                        cy: 66,
                        r: donutRadius,
                        fill: 'none',
                        stroke: 'var(--dsw-alias-state-success-primary,#34a86b)',
                        strokeWidth: 14,
                        strokeDasharray: `${donutCircumference * passRatio} ${donutCircumference}`,
                        transform: 'rotate(-90 66 66)',
                      })
                    : null,
                  h('text', { x: 66, y: 64, textAnchor: 'middle', fontSize: 22, fontWeight: 600, fill: 'var(--dsw-alias-label-primary,#1f2328)' }, String(total)),
                  h('text', { x: 66, y: 82, textAnchor: 'middle', fontSize: 11, fill: 'var(--dsw-alias-label-secondary,#6b7280)' }, props.unitLabel ?? '已完成回放'),
                ),
                h(
                  'div',
                  { className: 'qa-donut-legend' },
                  h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-pass' }), `通过 ${passed}`),
                  h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-fail' }), `失败 ${failed}`),
                  h('div', { className: 'qa-hint' }, `通过率 ${(passRatio * 100).toFixed(1)}%`),
                ),
              ),
      )
    }

    const {
      InterfacesTab,
      InterfaceInlineDebug,
      InterfaceDrawer,
      GenerateCasesDrawer,
      EnvironmentsTab,
      ApiOverviewPage,
      CoveragePage,
      DependencyGraphPage,
      BusinessFlowsPage,
      FixturesPage,
      SuitesPage,
      PlansPage,
    } = createApiModule({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
      formatMs,
      methodClass,
      jsonText,
      runStatusLabel,
      statusMeta,
      isRunActive,
      dayKey,
      buildWeekTrend,
      Badge,
      QaButton,
      QaRowActions,
      QaSelect,
      QueryBar,
      QaSeg,
      QaModal,
      QaInfoTip,
      QaNavButton,
      QaQuickLinks,
      QuickStartGrid,
      PageHead,
      ErrorBanner,
      Drawer,
      DrawerSection,
      Kv,
      Empty,
      Field,
      StatCard,
      QaFilterBar,
      AssertionsTable,
      CsvImportButton,
      RunCancelButton,
      RunTrendPanel,
      ResultDonutPanel,
      RunDrawer,
      buildInterfaceAiTask,
      buildScenarioAiTask,
      QaTableFrame,
      QaPager,
      usePaged,
    })

    // ---------------------------------------------------------------------
    // COMPOSE 用例编排：节点流（Scenario）列表 / 步骤编排抽屉 / 执行进度与结果
    // ---------------------------------------------------------------------

    const {
      ScenarioResultView,
      ScenarioHistory,
      ScenarioExecuteDrawer,
      ScenarioResultDrawer,
      ScenarioEditor,
      ScenarioPage,
    } = createScenarioModule({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
      formatMs,
      Badge,
      StatCard,
      QaButton,
      QaRowActions,
      QaSelect,
      QueryBar,
      QaInfoTip,
      ErrorBanner,
      Drawer,
      DrawerSection,
      Kv,
      Empty,
      Field,
      AssertionsTable,
      RunCancelButton,
      CsvImportButton,
      GenerateCasesDrawer,
      QaActionMenu,
      QaBatchBar,
    })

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
      PlannedPage,
      DbQuickstartPage,
      DefectQuickstartPage,
    } = createGuidesSection({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatMs,
      buildDbSqlAiTask,
      QaInfoTip,
      QaNavButton,
      QaButton,
      PageHead,
      ErrorBanner,
      QuickStartGrid,
      StatCard,
    })

    /** 业务流程：从节点流（测试用例页）派生视图，按视频提供只读清单与步骤预览。 */
    const { DbConnectionsPage, DbSchemaPage, DbQueryPage, DbSharedSqlPage } = createDbModule({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
      formatMs,
      QaButton,
      QaRowActions,
      QaSelect,
      QueryBar,
      QaModal,
      QaInfoTip,
      QaNavButton,
      PageHead,
      ErrorBanner,
      Drawer,
      Empty,
      Field,
      StatCard,
      buildDbSqlAiTask,
    })

    const {
      PerfScenariosPage,
      PerfDatasetsPage,
      PerfPlansPage,
      PerfRecordsPage,
      PerfOverviewPage,
      PerfCollectorsPage,
    } = createPerfModule({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
      formatMs,
      Badge,
      QaButton,
      QaRowActions,
      QaSelect,
      QueryBar,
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
      CsvImportButton,
      RunCancelButton,
      isRunActive,
      buildPerfScenarioAiTask,
      buildPerfAiTask,
      QaTableFrame,
      QaPager,
      usePaged,
    })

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
    } = createAppModule({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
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
    })

    const {
      WebCasesPage,
      WebReportPage,
      WebOverviewPage,
      WebCoveragePage,
      WebFlowsPage,
      WebSuitesPage,
    } = createWebModule({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
      formatMs,
      runStatusLabel,
      statusMeta,
      isRunActive,
      dayKey,
      buildWeekTrend,
      Badge,
      QaButton,
      QaRowActions,
      QaSelect,
      QueryBar,
      QaSeg,
      QaModal,
      QaInfoTip,
      QaNavButton,
      QaQuickLinks,
      QuickStartGrid,
      PageHead,
      ErrorBanner,
      Drawer,
      DrawerSection,
      Kv,
      Empty,
      Field,
      StatCard,
      RunCancelButton,
      RunTrendPanel,
      ResultDonutPanel,
      RunDrawer,
      AnalysisSection,
      DefectSection,
      ReportExportSection,
      buildWebScriptAiTask,
      buildWebScriptFromCaseAiTask,
      buildAppScriptFromCaseAiTask,
    })

    const {
      OverviewTab,
      DocsTab,
      TestPointsTab,
      CaseSpecsPage,
      CasesTab,
      ReviewBadge,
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
    } = createFunctionalModule({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
      formatMs,
      shortRepoPath,
      runStatusLabel,
      statusMeta,
      Badge,
      QaButton,
      QaRowActions,
      QaSelect,
      QueryBar,
      QaSeg,
      QaModal,
      QaInfoTip,
      QaNavButton,
      QaQuickLinks,
      QuickStartGrid,
      PageHead,
      ErrorBanner,
      Drawer,
      DrawerSection,
      Kv,
      Empty,
      Field,
      StatCard,
      ProgressRow,
      RunDrawer,
      QaTableFrame,
      QaPager,
      usePaged,
      QaFilterBar,
      buildRequirementOrganizeTask,
      buildFailureTriageAiTask,
      buildSourceAiTask,
      buildWebScriptFromCaseAiTask,
      buildAppScriptFromCaseAiTask,
      buildBatchWebScriptsAiTask,
    })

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
      'api:plans': PlansPage,
      'api:environments': EnvironmentsTab,
      'api:reports': RunsTab,
      'web:cases': WebCasesPage,
      'web:overview': WebOverviewPage,
      'web:env': EnvironmentsTab,
      'web:coverage': WebCoveragePage,
      'web:explore': () => h(PlannedPage, {
        title: '探索测试',
        reason: 'AI 探索测试需要浏览器视觉理解与自主操作能力，属于计划中的外部能力。当前版本不内置视觉模型，因此不提供可能误导的「自动探索」按钮。',
        now: ['自动化用例（Playwright 脚本）可执行，并留存截图与 trace 证据', '覆盖率分析与测试报告可查看每次回放结果', '公共流程与状态可沉淀可复用的页面步骤'],
        links: [{ label: '去自动化用例', moduleId: 'web', pageId: 'cases' }, { label: '看测试报告', moduleId: 'web', pageId: 'report' }],
      }),
      'web:suite': WebSuitesPage,
      'web:flow': WebFlowsPage,
      'web:report': WebReportPage,
      'defect:defects': DefectPage,
      'app:devices': DevicesPage,
      'app:cases': AppScriptsPage,
      'perf:overview': PerfOverviewPage,
      'perf:scenarios': PerfScenariosPage,
      'perf:records': PerfRecordsPage,
      'perf:environments': EnvironmentsTab,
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

    const { AiReviewDrawer } = createAiReviewDrawer({
      React,
      h,
      useState,
      call,
      useLoad,
      nowText,
      Drawer,
      DrawerSection,
      Badge,
      ErrorBanner,
      Empty,
    })
    const { WorkbenchSettingsPage, SystemSettingsSection } = createSettingsSection({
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
      requestPageAction,
      navigateWorkbench,
      startTestModeAiTask,
      qaConfirm,
      downloadFile,
      nowText,
      formatDate,
      formatMs,
      QaButton,
      ErrorBanner,
      Empty,
      WorkspaceRegistrySection,
      getSharedSettingsSnap: () => sharedSettingsSnap,
      publishSharedSettings,
      settingsListeners,
    })

    function QaCrashProbe(props: { crashKey: string; cleared: boolean; moduleId: string; pageId?: string }): null {
      if (typeof window !== 'undefined' && !props.cleared) {
        let crashTarget = typeof window.location?.search === 'string'
          ? new URLSearchParams(window.location.search).get('qa-crash')
          : null
        if (!crashTarget) {
          try {
            crashTarget = window.sessionStorage?.getItem('qa-crash') ?? null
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
      const settingsQuery = useLoad<{ settings: WorkspaceSettingsData }>(() => call('/qa/api/settings'), [])
      const [activeModuleId, setActiveModuleId] = useState<string>(() => props.initialView?.moduleId ?? 'testsuite')
      const [activePageByModule, setActivePageByModule] = useState<Record<string, string>>(() => {
        const initial = props.initialView
        return initial?.moduleId && initial.pageId ? { [initial.moduleId]: initial.pageId } : {}
      })

      useEffect(() => {
        workbenchNavigator = (moduleId: string, pageId: string) => {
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
          const now = Date.now()
          const last = recent.get(safe) ?? 0
          if (now - last < 10_000) return
          recent.set(safe, now)
          const code = generateErrorCode()
          qaToast.error(`操作异常（${code}）：${safe}`)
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

      useEffect(() => {
        if (module.blank) return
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
        if (typeof window !== 'undefined' && !hashSyncLockRef.current && window.location.hash) {
          const nextHash = buildHashRoute(module.id, currentPage.id)
          if (window.location.hash !== nextHash && !window.location.hash.startsWith(`${nextHash}?`)) {
            window.history.replaceState(null, '', nextHash)
          }
        }
      }, [module.id, module.blank, currentPage, storedPageId])

      const saveSettings = async (patch: { modules?: Record<string, boolean>; submenus?: Record<string, boolean> }): Promise<void> => {
        const previous = settings
        setSettings({ modules: { ...previous.modules, ...(patch.modules ?? {}) }, submenus: { ...previous.submenus, ...(patch.submenus ?? {}) } })
        setSettingsError(null)
        try {
          const data = await call('/qa/api/settings', { method: 'PATCH', body: JSON.stringify(patch) })
          if (data?.settings) setSettings(normalizeSettings(data.settings))
          setSettingsFlash('已保存')
          window.setTimeout(() => setSettingsFlash(null), 1600)
        } catch (err) {
          setSettings(previous)
          setSettingsError(err instanceof Error ? err.message : String(err))
        }
      }

      const toggleModule = (moduleId: string): void => {
        if (moduleId === 'testsuite') return
        const hostKey = moduleHostKey(moduleId)
        void saveSettings({ modules: { [hostKey]: settings.modules[hostKey] !== true } })
      }

      const toggleSubmenu = (moduleId: string, pageId: string): void => {
        const key = submenuKey(moduleId, pageId)
        void saveSettings({ submenus: { [key]: settings.submenus[key] === false } })
      }

      const topModules = MODULES.filter((item) => !item.settings && moduleEnabled(item.id))
      const renderKey = currentPage ? submenuKey(module.id, currentPage.id) : ''
      const PageComponent = module.settings || module.blank || !currentPage ? null : PAGE_RENDERERS[renderKey] ?? PlaceholderPage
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
          // ignore storage errors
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

      // 内容区宽度分档：以 .qa-content 的实测宽度（而非视口宽度）驱动窄屏样式。
      // 宿主侧边栏展开时 1024 视口只有约 515px 可用，按视口判断的 media 查询会漏判。
      const contentRef = React.useRef<HTMLElement | null>(null)
      useEffect(() => {
        const node = contentRef.current
        if (!node) return
        const apply = (): void => {
          const width = node.clientWidth
          const tier = width < 640 ? 'xs' : width < 900 ? 'md' : 'lg'
          if (node.dataset.qaW !== tier) node.dataset.qaW = tier
          // 供弹层（弹窗/抽屉）按内容区实测宽度取宽：窄内容区下弹层不会明显宽于所在内容，避免整块遮挡。
          node.style.setProperty('--qa-content-w', `${width}px`)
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
      const [cmdkOpen, setCmdkOpen] = useState(false)
      const [aiReviewOpen, setAiReviewOpen] = useState(false)

      useEffect(() => {
        const onKeyDown = (event: KeyboardEvent): void => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
            event.preventDefault()
            setCmdkOpen((prev) => !prev)
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [])

      const launchContextAi = (): void => {
        const runTask = async () => {
          try {
            let task: AiSessionTask
            if (module.id === 'testsuite') {
              task =
                currentPage?.id === 'coverage' || currentPage?.id === 'requirement-coverage' || currentPage?.id === 'traceability'
                  ? await buildCoverageGapAiTask()
                  : currentPage?.id === 'change-impact' || currentPage?.id === 'source'
                    ? await buildSourceAiTask()
                    : await buildRequirementOrganizeTask()
            } else if (module.id === 'api') {
              task =
                currentPage?.id === 'cases'
                  ? await buildScenarioAiTask('请根据当前接口资产编排或优化接口节点流')
                  : currentPage?.id === 'dependency-graph'
                    ? await buildDependencyToScenarioAiTask('请读取当前工作区接口依赖图谱并编排核心业务流')
                    : await buildScenarioAiTask('请结合当前工作区已导入的接口定义，补全单接口断言、提取变量与核心业务流草稿')
            } else if (module.id === 'web') {
              task = buildWebScriptAiTask(0)
            } else if (module.id === 'perf') {
              task = currentPage?.id === 'records' ? await buildPerfAiTask() : buildPerfScenarioAiTask(0)
            } else if (module.id === 'db') {
              task = buildDbSqlAiTask(null, '')
            } else if (module.id === 'defect') {
              task = await buildDefectTriageAiTask({ id: '当前工作区', title: '缺陷台账分析与回归建议' })
            } else {
              task = await buildRequirementOrganizeTask()
            }
            await startTestModeAiTask(task)
          } catch (error) {
            qaToast.error(error instanceof Error ? error.message : '启动 AI 副驾失败')
          }
        }
        void runTask()
      }

      const cmdkItems: CommandPaletteItem[] = cmdkOpen
        ? [
            {
              id: 'ai:context',
              group: 'ai',
              label: `在「${t(module.labelKey)}」启动 AI 副驾`,
              subtitle: '根据当前模块上下文自动注入技能与资产摘要',
              keywords: 'ai copilot 副驾 智能',
              badge: '当前上下文',
              onSelect: launchContextAi,
            },
            {
              id: 'action:clear-recent-assets',
              group: 'action',
              label: '清除当前工作区最近访问资产',
              subtitle: '清空命令面板中记录的最近访问资产历史',
              keywords: 'recent clear 清除 最近',
              onSelect: () => clearRecentAssets(hostWorkspaces.activeId),
            },
            {
              id: 'ai:req',
              group: 'ai',
              label: 'AI 整理需求文档与测试点',
              subtitle: 'qa-requirement-design · 拆解业务规则、测试点与待澄清',
              keywords: '需求 规则 测试点 requirement',
              badge: 'AI 技能',
              onSelect: () => {
                void buildRequirementOrganizeTask().then((task) => startTestModeAiTask(task))
              },
            },
            {
              id: 'ai:coverage',
              group: 'ai',
              label: 'AI 补全覆盖缺口（规则 / 测试点 / 用例）',
              subtitle: 'qa-requirement-design · 扫描未覆盖项并按团队规范生成草稿',
              keywords: '覆盖 缺口 用例 coverage gap',
              badge: 'AI 技能',
              onSelect: () => {
                void buildCoverageGapAiTask().then((task) => startTestModeAiTask(task))
              },
            },
            {
              id: 'ai:api',
              group: 'ai',
              label: 'AI 生成接口测试与节点流编排',
              subtitle: 'qa-api-case-orchestration · 串联接口依赖、提取变量与断言',
              keywords: '接口 节点流 api scenario',
              badge: 'AI 技能',
              onSelect: () => {
                void buildScenarioAiTask('请结合当前工作区接口资产编排节点流与断言草稿').then((task) => startTestModeAiTask(task))
              },
            },
            {
              id: 'ai:web',
              group: 'ai',
              label: 'AI 编写或修复 Playwright Web 脚本',
              subtitle: 'qa-web-automation · 生成可执行脚本草稿并验证',
              keywords: 'web playwright 脚本 自动化',
              badge: 'AI 技能',
              onSelect: () => {
                void startTestModeAiTask(buildWebScriptAiTask(0))
              },
            },
            {
              id: 'ai:sql',
              group: 'ai',
              label: 'AI 编写只读 SQL 查询',
              subtitle: 'qa-db-sql-assistant · 结合表结构生成只读 SQL 模板',
              keywords: 'sql db 数据库 查询',
              badge: 'AI 技能',
              onSelect: () => {
                void startTestModeAiTask(buildDbSqlAiTask(null, ''))
              },
            },
            {
              id: 'ai:review-center',
              group: 'ai',
              label: '打开 AI 生成统一审阅中心',
              subtitle: '集中审阅 10 类资产的 AI 生成批次，支持采纳、废弃与撤销',
              keywords: '审阅 采纳 ai review generation draft',
              badge: '审阅闭环',
              onSelect: () => setAiReviewOpen(true),
            },
            {
              id: 'ai:perf',
              group: 'ai',
              label: 'AI 设计压测方案与性能分析',
              subtitle: 'qa-perf-analysis · 评估 TPS/P95/SLA 阈值',
              keywords: '性能 压测 perf sla',
              badge: 'AI 技能',
              onSelect: () => {
                void buildPerfAiTask().then((task) => startTestModeAiTask(task))
              },
            },
            {
              id: 'ai:triage',
              group: 'ai',
              label: 'AI 排查运行失败',
              subtitle: 'qa-failure-triage · 定位运行失败根因、断言差异与缺陷草稿',
              keywords: '失败 归因 排查 缺陷 triage run error',
              badge: 'AI 技能',
              onSelect: () => {
                void startTestModeAiTask({
                  skill: 'qa-failure-triage',
                  title: '排查最近一次失败运行',
                  context: `当前工作区：${hostWorkspaces.activeId || 'default'}；当前页面：${module.id}/${currentPage?.id ?? 'unknown'}`,
                  instruction: '先调用 qa_list_runs 与 qa_get_run 读取最近失败记录的请求、响应与断言明细，再定位根因并给出修复建议。',
                })
              },
            },
            {
              id: 'ai:case-spec',
              group: 'ai',
              label: 'AI 提炼用例规范',
              subtitle: 'qa-case-spec · 从团队样例提炼可执行用例规范草案',
              keywords: '用例 规范 模板 spec case',
              badge: 'AI 技能',
              onSelect: () => {
                void startTestModeAiTask({
                  skill: 'qa-case-spec',
                  title: '提炼团队用例规范草案',
                  context: `当前工作区：${hostWorkspaces.activeId || 'default'}；当前页面：${module.id}/${currentPage?.id ?? 'unknown'}`,
                  instruction: '调用 qa_list_case_specs 查看现有规范，并基于当前工作区或用户提供的样例用例提炼十字段规范草案。',
                })
              },
            },
            ...topModules.flatMap((mod) =>
              mod.groups.flatMap((grp) =>
                grp.items
                  .filter((p) => submenuVisible(settings, mod.id, p.id))
                  .map((p) => ({
                    id: `page:${mod.id}:${p.id}`,
                    group: 'page' as const,
                    label: t(p.labelKey),
                    subtitle: `${t(mod.labelKey)}${grp.title ? ` / ${grp.title}` : ''}`,
                    keywords: `${mod.id} ${p.id} ${t(mod.labelKey)} ${grp.title ?? ''}`,
                    badge: t(mod.labelKey),
                    onSelect: () => navigateWorkbench(mod.id, p.id),
                  })),
              ),
            ),
            ...hostWorkspaces.items.map((ws) => ({
              id: `ws:${ws.workspaceId}`,
              group: 'workspace' as const,
              label: ws.title,
              subtitle: ws.path || ws.workspaceId,
              keywords: `workspace 工作区 ${ws.title}`,
              badge: ws.workspaceId === hostWorkspaces.activeId ? '当前' : '切换',
              onSelect: () => {
                setActiveWorkspaceId(ws.workspaceId)
                qaToast.info(`已切换工作区：${ws.title}`)
              },
            })),
            {
              id: 'act:sidebar',
              group: 'action',
              label: subnavCollapsed ? '展开左侧子菜单' : '收起左侧子菜单',
              subtitle: '切换侧边栏与紧凑图标栏',
              keywords: 'sidebar 侧边栏 折叠 展开',
              onSelect: toggleSubnav,
            },
          ]
        : []

      const [mobileNavOpen, setMobileNavOpen] = useState<'module' | 'page' | null>(null)
      const [apkDragOverlay, setApkDragOverlay] = useState<{ title: string; desc: string; reject: boolean } | null>(null)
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
        const selected = (window as unknown as { __qaSelectedAndroidDevice?: { serial: string; label: string } | null }).__qaSelectedAndroidDevice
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
          qaToast.error('仅支持 .apk')
          return
        }
        const win = window as unknown as { electron?: { webUtils?: { getPathForFile?: (f: File) => string } } }
        const rawPath = win.electron?.webUtils?.getPathForFile?.(file) ?? (file as File & { path?: string }).path ?? ''
        if (rawPath && rawPath.startsWith('/')) {
          requestPageAction('app', 'env-simulator', 'apk-drop', { fileName: file.name, apkPath: rawPath })
          return
        }
        if (file.size > 160 * 1024 * 1024) {
          qaToast.error('拖拽的 APK 超过 160 MB，请在「环境与模拟」中填写本地绝对路径或 HTTPS 地址。')
          return
        }
        void fileToBase64(file)
          .then((base64) => {
            requestPageAction('app', 'env-simulator', 'apk-drop', { fileName: file.name, base64 })
          })
          .catch(() => {
            qaToast.error('读取拖入的 APK 文件失败')
          })
      }

      const mobilePageLabel = currentPage ? t(currentPage.labelKey) : hasSubnav ? '选择子页面' : ''
      const mobileNavCaret = h(
        'svg',
        { className: 'qa-mobile-nav-caret', width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4.5 6.5L8 10L11.5 6.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
      const goPage = (pageId: string): void => {
        setActivePageByModule((prev) => ({ ...prev, [module.id]: pageId }))
        setMobileNavOpen(null)
      }

      return h(
        'div',
        {
          className: 'qa-module',
          ref: moduleRef,
          onDragEnter: handlePanelDragEnter,
          onDragOver: handlePanelDragOver,
          onDragLeave: handlePanelDragLeave,
          onDrop: handlePanelDrop,
        },
        h(CommandPalette, {
          open: cmdkOpen,
          items: cmdkItems,
          workspaceId: hostWorkspaces.activeId,
          onOpenRecentAsset: (entry: RecentAssetEntry) => {
            navigateWorkbench(entry.route.moduleId, entry.route.pageId)
            if (entry.route.action) {
              window.setTimeout(() => requestPageAction(entry.route.moduleId, entry.route.pageId, entry.route.action!, entry.route.payload), 60)
            }
          },
          onSearchAssets: async (q: string) => {
            const data = await call(`/qa/api/search?q=${encodeURIComponent(q)}&limit=20`)
            const rows = Array.isArray(data?.items) ? data.items : []
            return rows.map((r: any) => ({
              id: `asset:${r.type}:${r.id}`,
              group: 'asset' as const,
              label: `${r.id} ${r.title}`,
              subtitle: `${r.module}${r.subtitle ? ` · ${r.subtitle}` : ''}`,
              badge: r.type,
              onSelect: () => {
                recordRecentAsset(hostWorkspaces.activeId, {
                  id: r.id,
                  type: r.type,
                  title: r.title,
                  subtitle: r.subtitle,
                  module: r.module,
                  route: r.route,
                  at: Date.now(),
                })
                navigateWorkbench(r.route.moduleId, r.route.pageId)
                if (r.route.action) {
                  window.setTimeout(() => requestPageAction(r.route.moduleId, r.route.pageId, r.route.action, r.route.payload), 60)
                }
              },
            }))
          },
          onClose: () => setCmdkOpen(false),
        }),
        aiReviewOpen ? h(AiReviewDrawer, { onClose: () => setAiReviewOpen(false) }) : null,
        h(QaToastHost),
        h(QaConfirmHost),
        apkDragOverlay
          ? h(
              'div',
              { className: 'qa-apk-drop-mask', 'data-testid': 'apk-drop-overlay' },
              h(
                'div',
                { className: 'qa-apk-drop-card' + (apkDragOverlay.reject ? ' qa-apk-drop-reject' : '') },
                h('div', { className: 'qa-apk-drop-title' }, apkDragOverlay.title),
                h('div', { className: 'qa-apk-drop-desc' }, apkDragOverlay.desc),
              ),
            )
          : null,
        h(
          'header',
          {
            ref: topRef,
            className: `qa-workbench-top${compactNav ? ' qa-workbench-top-compact' : ''}${tightTop ? ' qa-workbench-top-tight' : ''}${trafficInset > 0 ? ' qa-workbench-top-inset' : ''}`,
            style: trafficInset > 0 ? ({ '--qa-traffic-inset': `${trafficInset}px` } as React.CSSProperties) : undefined,
          },
          h(
            'div',
            { className: 'qa-workbench-top-left' },
            compactNav
              ? h(
                  React.Fragment,
                  null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'qa-mobile-nav-btn qa-mobile-module-picker',
                      'data-qa-mobile-picker': 'module',
                      title: `切换模块（当前：${t(module.labelKey)}）`,
                      'aria-label': `切换模块（当前：${t(module.labelKey)}）`,
                      'aria-haspopup': 'dialog',
                      'aria-expanded': mobileNavOpen === 'module',
                      onClick: () => setMobileNavOpen('module'),
                    },
                    renderModuleIcon(module.id),
                    h('span', { className: 'qa-mobile-nav-btn-label' }, t(module.labelKey)),
                    mobileNavCaret,
                  ),
                  hasSubnav
                    ? h(
                        React.Fragment,
                        null,
                        h('span', { className: 'qa-mobile-nav-sep', 'aria-hidden': 'true' }, '/'),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'qa-mobile-nav-btn qa-mobile-page-picker',
                            'data-qa-mobile-picker': 'page',
                            title: `切换子页面（当前：${mobilePageLabel}）`,
                            'aria-label': `切换子页面（当前：${mobilePageLabel}）`,
                            'aria-haspopup': 'dialog',
                            'aria-expanded': mobileNavOpen === 'page',
                            onClick: () => setMobileNavOpen('page'),
                          },
                          h('span', { className: 'qa-mobile-nav-btn-label' }, mobilePageLabel),
                          mobileNavCaret,
                        ),
                      )
                    : null,
                )
              : [
                  h(
                    'nav',
                    { key: 'topnav', className: 'qa-topnav', role: 'tablist', 'aria-label': t('navWorkbench') },
                    topModules.map((item) =>
                      h(
                        'button',
                        {
                          key: item.id,
                          type: 'button',
                          role: 'tab',
                          'aria-selected': item.id === module.id,
                          'aria-label': t(item.labelKey),
                          className: `qa-topnav-item${item.id === module.id ? ' qa-topnav-item-active' : ''}`,
                          title: t(item.labelKey),
                          onClick: () => setActiveModuleId(item.id),
                        },
                        renderModuleIcon(item.id),
                        h('span', { className: 'qa-topnav-label' }, t(item.labelKey)),
                      ),
                    ),
                  ),
                ],
          ),
          h(
            'div',
            { className: 'qa-workbench-top-right' },
            !compactNav && !tightTop && (moduleWidth === 0 || moduleWidth >= 900)
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'qa-btn qa-btn-sm',
                    onClick: () => {
                      if (currentPage) {
                        const targetHash = buildHashRoute(module.id, currentPage.id)
                        if (typeof window !== 'undefined') window.history.replaceState(null, '', targetHash)
                        copyHashLink(module.id, currentPage.id)
                        qaToast.success('已复制当前页面深链')
                      }
                    },
                    title: '复制当前页面直达链接',
                    style: { marginRight: 6 },
                  },
                  '复制链接',
                )
              : null,
            !compactNav && !tightTop && (moduleWidth === 0 || moduleWidth >= 900)
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'qa-btn qa-btn-sm',
                    onClick: () => setAiReviewOpen(true),
                    title: '打开 AI 生成统一审阅中心',
                    style: { marginRight: 6 },
                  },
                  'AI 审阅',
                )
              : null,
            !compactNav && !tightTop && (moduleWidth === 0 || moduleWidth >= 900)
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'qa-cmdk-trigger',
                    onClick: () => setCmdkOpen(true),
                    title: '打开命令面板（⌘K / Ctrl+K）',
                    'aria-label': '打开命令面板',
                  },
                  '命令',
                  h('kbd', { className: 'qa-kbd' }, '⌘K'),
                )
              : null,
            h(
              'a',
              {
                className: 'qa-help-link',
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
            h(WorkspaceSwitcher, { workspaces: hostWorkspaces, compact: compactNav || tightTop }),
          ),
        ),
        h(
          'div',
          { className: 'qa-module-body' },
          hasSubnav && !compactNav
            ? railActive || subnavCollapsed
              ? h(
                  'nav',
                  { className: 'qa-subnav qa-subnav-rail', 'aria-label': `${t(module.labelKey)}导航（图标）` },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'qa-subnav-rail-btn',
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
                          className: `qa-subnav-rail-item${currentPage && currentPage.id === quickstartPage.id ? ' qa-subnav-item-active' : ''}`,
                          title: t(quickstartPage.labelKey),
                          'aria-label': t(quickstartPage.labelKey),
                          'aria-current': currentPage && currentPage.id === quickstartPage.id ? 'page' : undefined,
                          onClick: () => setActivePageByModule((prev) => ({ ...prev, [module.id]: quickstartPage.id })),
                        },
                        renderSubmenuIcon(quickstartPage.id),
                      )
                    : null,
                  childGroups.map((group, groupIndex) =>
                    h(
                      'div',
                      { key: `${module.id}-${groupIndex}`, className: 'qa-subnav-rail-group' },
                      group.items.map((page) =>
                        h(
                          'button',
                          {
                            key: page.id,
                            type: 'button',
                            className: `qa-subnav-rail-item${currentPage && page.id === currentPage.id ? ' qa-subnav-item-active' : ''}`,
                            title: t(page.labelKey),
                            'aria-label': t(page.labelKey),
                            'aria-current': currentPage && page.id === currentPage.id ? 'page' : undefined,
                            onClick: () => setActivePageByModule((prev) => ({ ...prev, [module.id]: page.id })),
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
                      className: 'qa-subnav-rail-btn',
                      onClick: toggleSubnav,
                      title: '收起导航',
                      'aria-label': '收起导航',
                    },
                    SidebarToggleIcon(false),
                  ),
                )
              : h(
                'nav',
                { className: 'qa-subnav', 'aria-label': `${t(module.labelKey)}导航` },
                h(
                  'div',
                  { className: 'qa-subnav-head' },
                  h('span', { className: 'qa-subnav-head-title' }, t(module.labelKey)),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'qa-subnav-toggle',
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
                        className: `qa-subnav-parent-link${currentPage && currentPage.id === quickstartPage.id ? ' qa-subnav-parent-link-active' : ''}`,
                        'aria-current': currentPage && currentPage.id === quickstartPage.id ? 'page' : undefined,
                        onClick: () => setActivePageByModule((prev) => ({ ...prev, [module.id]: quickstartPage.id })),
                      },
                      h('span', { className: 'qa-subnav-item-label' }, t(quickstartPage.labelKey)),
                      h('span', { className: 'qa-exp-badge' }, '实验性'),
                    )
                  : null,
                childGroups.map((group, groupIndex) => {
                  const groupKey = `${module.id}-${groupIndex}`
                  const isCollapsed = Boolean(collapsedGroups[groupKey])
                  return h(
                    'div',
                    { key: groupKey, className: 'qa-subnav-group' },
                    group.title
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: `qa-subnav-title${isCollapsed ? ' qa-subnav-title-collapsed' : ''}`,
                            onClick: () => toggleGroupCollapse(groupKey),
                            'aria-expanded': !isCollapsed,
                          },
                          h('span', null, group.title),
                          h(
                            'svg',
                            { className: 'qa-subnav-title-chevron', width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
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
                              className: `qa-subnav-item${currentPage && page.id === currentPage.id ? ' qa-subnav-item-active' : ''}`,
                              'aria-current': currentPage && page.id === currentPage.id ? 'page' : undefined,
                              onClick: () => setActivePageByModule((prev) => ({ ...prev, [module.id]: page.id })),
                            },
                            h(
                              'span',
                              { className: 'qa-subnav-item-main' },
                              renderSubmenuIcon(page.id),
                              h('span', { className: 'qa-subnav-item-label' }, t(page.labelKey)),
                            ),
                            h('span', { className: 'qa-exp-badge' }, '实验性'),
                          ),
                        )
                      : null,
                  )
                }),
              )
            : null,
          h(
            'section',
            { className: `qa-content${module.blank ? ' qa-content-blank' : ''}`, ref: contentRef },
            h(
              QaErrorBoundary,
              {
                key: workspacePageKey,
                scope: 'module',
                moduleId: module.id,
                pageId: currentPage?.id,
                workspaceId: hostWorkspaces.activeId || 'default',
                onReset: () => {
                  try {
                    window.sessionStorage?.removeItem('qa-crash')
                  } catch {
                    // ignore
                  }
                  setCrashCleared((prev) => ({ ...prev, [workspacePageKey]: true }))
                },
                onNavigateDefault: () => {
                  setActiveModuleId('testsuite')
                  setActivePageByModule((prev) => ({ ...prev, testsuite: 'quickstart' }))
                },
              },
              h(QaCrashProbe, {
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
                      { className: 'qa-content-head' },
                      h(
                        'div',
                        null,
                        h('h1', { className: 'qa-content-title' }, t('navSettings')),
                        h(
                          'p',
                          { className: 'qa-content-sub' },
                          h('span', { className: 'qa-content-sub-text' }, '管理顶部模块与左侧子菜单显示'),
                          h(QaInfoTip, { text: '修改立即保存，关闭的菜单不会出现在主面板。' }),
                        ),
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
                        QaButton,
                        {
                          variant: 'primary',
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
                : module.blank
                  ? h(DefectPage, { key: `${hostWorkspaces.activeId || 'default'}:defect` })
                  : currentPage && PageComponent
                    ? h(
                        React.Fragment,
                        { key: workspacePageKey },
                        currentPage.ownHead
                          ? null
                          : h(
                              'div',
                              { className: 'qa-content-head' },
                              h(
                                'div',
                                null,
                                h(
                                  'h1',
                                  { className: 'qa-content-title', style: { display: 'flex', alignItems: 'center', gap: 8 } },
                                  t(currentPage.labelKey),
                                  h('span', { className: 'qa-exp-badge' }, '实验性'),
                                ),
                                pageSubtitleText
                                  ? h(
                                      'p',
                                      { className: 'qa-content-sub' },
                                      h('span', { className: 'qa-content-sub-text' }, pageSubtitleText),
                                      pageSubtitleText.length > 26 ? h(QaInfoTip, { text: pageSubtitleText }) : null,
                                    )
                                  : null,
                              ),
                            ),
                        h(PageComponent, { key: workspacePageKey }),
                      )
                    : h(Empty, { text: '该模块下没有可见的子菜单，请在系统设置「TestPilot」中开启。' }),
            ),
          ),
          compactNav && mobileNavOpen === 'module'
            ? h(
                QaModal,
                {
                  title: '切换模块',
                  description: '选择要进入的测试模块；进入后可在「切换子页面」中继续选择子页面。',
                  onClose: () => setMobileNavOpen(null),
                  footer: h('button', { type: 'button', className: 'qa-btn', onClick: () => setMobileNavOpen(null) }, '关闭'),
                },
                h(
                  'div',
                  { className: 'qa-mobile-nav-list', role: 'menu', 'aria-label': '模块列表' },
                  topModules.map((item) =>
                    h(
                      'button',
                      {
                        key: item.id,
                        type: 'button',
                        role: 'menuitemradio',
                        'aria-checked': item.id === module.id,
                        className: `qa-mobile-nav-option${item.id === module.id ? ' qa-mobile-nav-option-active' : ''}`,
                        onClick: () => {
                          setActiveModuleId(item.id)
                          setMobileNavOpen(null)
                        },
                      },
                      h(
                        'span',
                        { className: 'qa-mobile-nav-option-main' },
                        renderModuleIcon(item.id),
                        h('span', { className: 'qa-mobile-nav-option-label' }, t(item.labelKey)),
                      ),
                      item.id === module.id
                        ? h(
                            'svg',
                            { className: 'qa-mobile-nav-check', width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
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
                QaModal,
                {
                  title: '切换子页面',
                  description: `当前模块：${t(module.labelKey)}`,
                  onClose: () => setMobileNavOpen(null),
                  footer: h('button', { type: 'button', className: 'qa-btn', onClick: () => setMobileNavOpen(null) }, '关闭'),
                },
                h(
                  'div',
                  { className: 'qa-mobile-nav-list', role: 'menu', 'aria-label': '子页面列表' },
                  quickstartPage
                    ? h(
                        'button',
                        {
                          type: 'button',
                          role: 'menuitemradio',
                          'aria-checked': currentPage ? currentPage.id === quickstartPage.id : false,
                          className: `qa-mobile-nav-option${currentPage && currentPage.id === quickstartPage.id ? ' qa-mobile-nav-option-active' : ''}`,
                          onClick: () => goPage(quickstartPage.id),
                        },
                        h(
                          'span',
                          { className: 'qa-mobile-nav-option-main' },
                          renderSubmenuIcon(quickstartPage.id),
                          h('span', { className: 'qa-mobile-nav-option-label' }, t(quickstartPage.labelKey)),
                        ),
                        h('span', { className: 'qa-exp-badge' }, '实验性'),
                      )
                    : null,
                  childGroups.map((group, groupIndex) =>
                    h(
                      'div',
                      { key: `${module.id}-${groupIndex}`, className: 'qa-mobile-nav-group' },
                      group.title ? h('div', { className: 'qa-mobile-nav-group-title' }, group.title) : null,
                      group.items.map((page) =>
                        h(
                          'button',
                          {
                            key: page.id,
                            type: 'button',
                            role: 'menuitemradio',
                            'aria-checked': currentPage ? currentPage.id === page.id : false,
                            className: `qa-mobile-nav-option${currentPage && currentPage.id === page.id ? ' qa-mobile-nav-option-active' : ''}`,
                            onClick: () => goPage(page.id),
                          },
                          h(
                            'span',
                            { className: 'qa-mobile-nav-option-main' },
                            renderSubmenuIcon(page.id),
                            h('span', { className: 'qa-mobile-nav-option-label' }, t(page.labelKey)),
                          ),
                          h('span', { className: 'qa-exp-badge' }, '实验性'),
                        ),
                      ),
                    ),
                  ),
                ),
              )
            : null,
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      /** 仅用于脚本冒烟：无副作用地导出运行状态文案/样式映射，便于断言 6 种状态覆盖。 */
      __qaTest: { statusMeta, runStatusLabel },
      apply(ctx: any): void {
        try {
          ensureStyle(document)
          ctx.effect(() => ctx.locale.register('testpilot', dictionaries))
          const t = ctx.locale.bind('testpilot')
          // AI 会话联动：宿主提供 uiWorkspace / sessions 时，点击 AI 按钮可新开「测试模式」会话
          // 并自动预填提示词草稿（不自动发送，由用户确认或补充后再发送）。
          const ctxAny = ctx as any
          if (typeof ctxAny.inject === 'function') {
            ctxAny.inject(['sessions', 'uiWorkspace'], (scope: any) => {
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
                  const sessionId = await sessions.create({
                    agentPreset: 'test-mode',
                    ...(targetWorkspaceId ? { workspaceId: targetWorkspaceId } : {}),
                  })
                  await uiWorkspace.openSession(sessionId)
                  return String(sessionId)
                }
              } catch (error) {
                aiSessionBridge = null
                console.error('[dsh-testpilot] ai session bridge unavailable:', error)
              }
              return () => {
                aiSessionBridge = null
              }
            })
            ctxAny.inject(['workspaces'], (scope: any) => {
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
                  workspaceSnapshot = reconcileWorkspaceSnapshot({ ...workspaceSnapshot, items })
                  notifyWorkspaceListeners()
                  void seedWorkspaceRegistryIfNeeded()
                } catch {
                  // ignore workspace snapshot errors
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
                QaErrorBoundary,
                { scope: 'app' },
                h(WorkbenchPanel, { t, initialView: slotProps?.initialView }),
              )
            // 槽位由父 entry 的 children 表声明（main 由 client-ui-layout 在 root 声明，
            // sidebar.panellist 同理）。插件条目是 immediately 激活的，不能在 apply 里直接
            // register：声明尚未建立会抛 "slot is not declared" 并拖垮整条 boot 链。
            // 官方写法：slots.inject(slotKey, () => disposer) —— 槽位被声明时才注册。
            track(ctx.slots.inject('main', () =>
              ctx.slots.register({ name: 'main', key: 'qa-workbench', locale: 'testpilot' }, MainPanel),
            ))
            track(ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                { name: 'sidebar.panellist', id: 'qa-workbench', order: -70, locale: 'testpilot', label: () => t('navWorkbench') },
                WorkbenchIcon,
              ),
            ))
            const SettingsPanel = (): JSX.Element => h(SystemSettingsSection, { t })
            track(ctx.slots.inject('settings.section', () =>
              ctx.slots.register(
                { name: 'settings.section', id: 'qa-workbench-settings', order: 60, locale: 'testpilot', label: () => t('navWorkbench') },
                SettingsPanel,
              ),
            ))
            track(ctx.slots.inject('settings.section.icon', () =>
              ctx.slots.register(
                { name: 'settings.section.icon', id: 'qa-workbench-settings', order: 60, locale: 'testpilot' },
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
