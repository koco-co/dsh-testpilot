/**
 * 全局操控底座组件：
 * - DrawerNav：详情抽屉头部通用上下条切换控件（支持 Alt+↑ / Alt+↓ 快捷键）
 * - LiveRunsCapsule：顶栏实时运行状态胶囊（仅在有运行中/排队任务时占宽并轮询）
 * - CommandPalette：⌘K / Ctrl+K 全局命令面板（最近访问、快捷动作、页面直达、跨模块资产检索）
 */
import type React from 'react'
import type { WorkbenchModuleDef, WorkspaceSettingsData } from '../workbench-config.js'
import {
  isDefectModuleVisible,
  isRunActive,
  moduleHostKey,
  runStatusLabel,
  submenuVisible,
} from '../workbench-config.js'

export interface CommandPaletteDeps {
  React: typeof React
  h: typeof React.createElement
  useState: typeof React.useState
  useEffect: typeof React.useEffect
  call: (path: string, init?: RequestInit) => Promise<any>
  useDialogDismiss: (onClose: () => void, containerRef?: React.RefObject<HTMLElement | null>) => void
  DialogClose: (props: { onClick: () => void }) => JSX.Element
  MODULES: WorkbenchModuleDef[]
  t: (key: string) => string
  settings: WorkspaceSettingsData
  workspaceId: string
  navigateWorkbench: (moduleId: string, pageId: string) => void
  requestPageAction: (moduleId: string, pageId: string, action: string, payload?: unknown) => void
  openRunDrawer: (runId: string) => void
  copyCurrentPageLink: () => void
  startAiOrganize: () => void
}

interface PaletteItem {
  id: string
  group: 'recent' | 'action' | 'page' | 'asset'
  groupLabel: string
  title: string
  subtitle?: string
  badge?: string
  keywords?: string
  onSelect: () => void
}

interface AssetSummary {
  id: string
  kind: 'case' | 'api' | 'scenario' | 'web' | 'defect' | 'run'
  kindLabel: string
  title: string
  subtitle?: string
  moduleId: string
  pageId: string
  action?: string
  payload?: unknown
  runId?: string
}

const RECENT_PAGES_KEY = 'dsh-testpilot:recent-pages:v1'

export function recordRecentPage(workspaceId: string, moduleId: string, pageId: string): void {
  if (typeof window === 'undefined' || !moduleId || !pageId) return
  try {
    const raw = window.localStorage?.getItem(RECENT_PAGES_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, Array<{ moduleId: string; pageId: string }>>) : {}
    const wsKey = workspaceId || 'default'
    const list = Array.isArray(map[wsKey]) ? map[wsKey] : []
    const next = [
      { moduleId, pageId },
      ...list.filter((item) => !(item.moduleId === moduleId && item.pageId === pageId)),
    ].slice(0, 6)
    map[wsKey] = next
    window.localStorage?.setItem(RECENT_PAGES_KEY, JSON.stringify(map))
  } catch {
    // 隐私模式或存储受限时忽略
  }
}

function readRecentPages(workspaceId: string): Array<{ moduleId: string; pageId: string }> {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage?.getItem(RECENT_PAGES_KEY)
    if (!raw) return []
    const map = JSON.parse(raw) as Record<string, Array<{ moduleId: string; pageId: string }>>
    const list = map[workspaceId || 'default']
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function createGlobalControls(deps: {
  React: typeof React
  h: typeof React.createElement
  useState: typeof React.useState
  useEffect: typeof React.useEffect
  call: (path: string, init?: RequestInit) => Promise<any>
  useDialogDismiss: (onClose: () => void, containerRef?: React.RefObject<HTMLElement | null>) => void
  DialogClose: (props: { onClick: () => void }) => JSX.Element
  Badge: (props: { status: string }) => JSX.Element
  nowText: (iso: string | undefined) => string
}) {
  const { React, h, useState, useEffect, call, useDialogDismiss, DialogClose, Badge, nowText } = deps

  /** 抽屉头部通用上下条切换控件（支持按钮与 Alt+↑/↓ 键盘流）。 */
  function DrawerNav(props: {
    index: number
    total: number
    onPrev: () => void
    onNext: () => void
    label?: string
  }): JSX.Element | null {
    const hasPrev = props.index > 0
    const hasNext = props.index >= 0 && props.index < props.total - 1
    const prevRef = React.useRef(props.onPrev)
    const nextRef = React.useRef(props.onNext)
    prevRef.current = props.onPrev
    nextRef.current = props.onNext

    useEffect(() => {
      if (props.total <= 1) return undefined
      const onKey = (event: KeyboardEvent): void => {
        if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        const target = event.target as HTMLElement | null
        const tag = target?.tagName?.toLowerCase() ?? ''
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return
        if (event.key === 'ArrowUp' && hasPrev) {
          event.preventDefault()
          prevRef.current()
        } else if (event.key === 'ArrowDown' && hasNext) {
          event.preventDefault()
          nextRef.current()
        }
      }
      document.addEventListener('keydown', onKey)
      return () => document.removeEventListener('keydown', onKey)
    }, [props.total, hasPrev, hasNext])

    if (props.total <= 1 || props.index < 0) return null
    return h(
      'div',
      { className: 'tp-drawer-nav', role: 'group', 'aria-label': props.label ?? '切换记录' },
      h(
        'button',
        {
          type: 'button',
          className: 'tp-btn tp-btn-sm',
          disabled: !hasPrev,
          title: '上一条（Alt + ↑）',
          'aria-label': '上一条',
          onClick: props.onPrev,
        },
        '↑',
      ),
      h('span', { className: 'tp-drawer-nav-pos' }, `${props.index + 1} / ${props.total}`),
      h(
        'button',
        {
          type: 'button',
          className: 'tp-btn tp-btn-sm',
          disabled: !hasNext,
          title: '下一条（Alt + ↓）',
          'aria-label': '下一条',
          onClick: props.onNext,
        },
        '↓',
      ),
    )
  }

  /** 顶栏实时运行状态胶囊：空闲态占 0px、零网络轮询；运行态显示脉冲徽标并支持弹出浮层直达 RunDrawer。 */
  function LiveRunsCapsule(props: { workspaceId: string; onOpenRun: (runId: string) => void }): JSX.Element | null {
    const [runs, setRuns] = useState<
      Array<{ id: string; kind: string; status: string; targetName?: string; startedAt?: string }>
    >([])
    const [open, setOpen] = useState(false)
    const [recentDoneCount, setRecentDoneCount] = useState(0)
    const prevActiveIdsRef = React.useRef<Set<string>>(new Set())
    const wrapRef = React.useRef<HTMLDivElement | null>(null)

    const refresh = React.useCallback(async () => {
      try {
        const res = await call('/tp/api/runs?limit=12')
        const items = Array.isArray(res?.items) ? res.items : []
        const active = items.filter((item: any) => isRunActive(item?.status))
        const prevIds = prevActiveIdsRef.current
        const nextIds = new Set<string>(active.map((item: any) => String(item.id)))
        if (prevIds.size > 0 && active.length === 0) {
          setRecentDoneCount(prevIds.size)
          window.setTimeout(() => setRecentDoneCount(0), 4000)
        }
        prevActiveIdsRef.current = nextIds
        setRuns(items.slice(0, 8))
      } catch {
        // 网络瞬时失败静默跳过
      }
    }, [])

    useEffect(() => {
      prevActiveIdsRef.current = new Set()
      setRecentDoneCount(0)
      void refresh()
    }, [props.workspaceId, refresh])

    useEffect(() => {
      const onActivity = (): void => {
        void refresh()
      }
      window.addEventListener('tp:run-activity', onActivity)
      return () => window.removeEventListener('tp:run-activity', onActivity)
    }, [refresh])

    const activeRuns = runs.filter((r) => isRunActive(r.status))
    useEffect(() => {
      if (activeRuns.length === 0) return undefined
      const timer = window.setInterval(() => {
        void refresh()
      }, 2500)
      return () => window.clearInterval(timer)
    }, [activeRuns.length, refresh])

    useEffect(() => {
      if (!open) return undefined
      const onDocClick = (event: MouseEvent): void => {
        if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false)
      }
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') setOpen(false)
      }
      document.addEventListener('mousedown', onDocClick)
      document.addEventListener('keydown', onKey)
      return () => {
        document.removeEventListener('mousedown', onDocClick)
        document.removeEventListener('keydown', onKey)
      }
    }, [open])

    if (activeRuns.length === 0 && recentDoneCount === 0 && !open) return null

    const isRunning = activeRuns.length > 0
    return h(
      'div',
      { className: 'tp-live-runs-wrap', ref: wrapRef },
      h(
        'button',
        {
          type: 'button',
          className: `tp-live-runs-pill${isRunning ? ' tp-live-runs-pill-active' : ' tp-live-runs-pill-done'}`,
          'data-testid': 'live-runs-capsule',
          'aria-expanded': open,
          title: isRunning ? `${activeRuns.length} 项任务正在执行，点击查看` : '最近运行已完成',
          onClick: () => setOpen((v) => !v),
        },
        h('span', { className: 'tp-live-runs-dot', 'aria-hidden': 'true' }),
        h(
          'span',
          { className: 'tp-live-runs-text' },
          isRunning ? `${activeRuns.length} 项运行中` : `已完成 ${recentDoneCount} 项`,
        ),
      ),
      open
        ? h(
            'div',
            { className: 'tp-live-runs-pop', role: 'dialog', 'aria-label': '实时运行状态' },
            h(
              'div',
              { className: 'tp-live-runs-pop-head' },
              h('span', null, isRunning ? `进行中任务（${activeRuns.length}）` : '近期运行记录'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-link',
                  onClick: () => {
                    void refresh()
                  },
                },
                '刷新',
              ),
            ),
            runs.length === 0
              ? h('div', { className: 'tp-hint tp-px-3 tp-py-2' }, '暂无运行记录')
              : h(
                  'div',
                  { className: 'tp-live-runs-list' },
                  runs.slice(0, 6).map((run) =>
                    h(
                      'button',
                      {
                        key: run.id,
                        type: 'button',
                        className: 'tp-live-runs-row',
                        onClick: () => {
                          setOpen(false)
                          props.onOpenRun(run.id)
                        },
                      },
                      h(
                        'div',
                        { className: 'tp-live-runs-row-main' },
                        h('span', { className: 'tp-mono' }, run.id),
                        h('span', { className: 'tp-ellipsis' }, run.targetName || run.kind),
                      ),
                      h(
                        'div',
                        { className: 'tp-live-runs-row-meta' },
                        h(Badge, { status: run.status }),
                        run.startedAt ? h('span', { className: 'tp-hint' }, nowText(run.startedAt)) : null,
                      ),
                    ),
                  ),
                ),
          )
        : null,
    )
  }

  /** ⌘K / Ctrl+K 全局命令与跨模块资产检索面板。 */
  function CommandPalette(props: CommandPaletteDeps & { open: boolean; onClose: () => void }): JSX.Element | null {
    const [query, setQuery] = useState('')
    const [activeIdx, setActiveIdx] = useState(0)
    const [assets, setAssets] = useState<AssetSummary[]>([])
    const [loadingAssets, setLoadingAssets] = useState(false)
    const dialogRef = React.useRef<HTMLDivElement | null>(null)
    const inputRef = React.useRef<HTMLInputElement | null>(null)
    const listRef = React.useRef<HTMLDivElement | null>(null)

    useDialogDismiss(props.onClose, dialogRef)

    useEffect(() => {
      if (!props.open) return
      setQuery('')
      setActiveIdx(0)
      window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 0)

      let alive = true
      setLoadingAssets(true)
      const fetchJson = (path: string) => call(path).catch(() => ({ items: [] }))
      const tasks: Array<Promise<any>> = [
        fetchJson('/tp/api/cases?limit=150'),
        fetchJson('/tp/api/interfaces'),
        fetchJson('/tp/api/scenarios'),
        fetchJson('/tp/api/webscripts?limit=80'),
        fetchJson('/tp/api/runs?limit=25'),
        isDefectModuleVisible() ? fetchJson('/tp/api/defects?limit=100') : Promise.resolve({ items: [] }),
      ]
      void Promise.all(tasks).then(([casesRes, apiRes, scnRes, webRes, runRes, defRes]) => {
        if (!alive) return
        const next: AssetSummary[] = []
        for (const c of casesRes?.items ?? []) {
          next.push({
            id: c.id,
            kind: 'case',
            kindLabel: '功能用例',
            title: `${c.id} · ${c.title}`,
            subtitle: c.priority ? `${c.priority}` : undefined,
            moduleId: 'testsuite',
            pageId: 'cases',
            action: 'functional:filter-cases',
            payload: { openId: c.id },
          })
        }
        for (const api of apiRes?.items ?? []) {
          next.push({
            id: api.id,
            kind: 'api',
            kindLabel: '接口',
            title: `${api.method ?? 'GET'} ${api.path ?? ''}`,
            subtitle: `${api.id} · ${api.name ?? ''}`,
            moduleId: 'api',
            pageId: 'interfaces',
            action: 'api:open-interface',
            payload: { interfaceId: api.id },
          })
        }
        for (const scn of scnRes?.items ?? []) {
          next.push({
            id: scn.id,
            kind: 'scenario',
            kindLabel: '节点流',
            title: `${scn.id} · ${scn.name}`,
            moduleId: 'api',
            pageId: 'cases',
          })
        }
        for (const web of webRes?.items ?? []) {
          next.push({
            id: web.id,
            kind: 'web',
            kindLabel: 'Web 脚本',
            title: `${web.id} · ${web.name}`,
            moduleId: 'web',
            pageId: 'cases',
          })
        }
        for (const def of defRes?.items ?? []) {
          next.push({
            id: def.id,
            kind: 'defect',
            kindLabel: '缺陷',
            title: `${def.id} · ${def.title}`,
            subtitle: def.severity,
            moduleId: 'defect',
            pageId: 'defects',
            payload: { defectId: def.id },
          })
        }
        for (const run of runRes?.items ?? []) {
          next.push({
            id: run.id,
            kind: 'run',
            kindLabel: '运行记录',
            title: `${run.id} · ${run.targetName || run.kind}`,
            subtitle: runStatusLabel(run.status),
            moduleId: 'api',
            pageId: 'reports',
            runId: run.id,
          })
        }
        setAssets(next)
        setLoadingAssets(false)
      })
      return () => {
        alive = false
      }
    }, [props.open, props.workspaceId])

    useEffect(() => {
      if (!props.open) return
      const target = listRef.current?.querySelector<HTMLElement>('.tp-cmd-item-active')
      target?.scrollIntoView({ block: 'nearest' })
    }, [props.open, activeIdx, query])

    if (!props.open) return null

    const moduleEnabled = (moduleId: string): boolean => {
      if (moduleId === 'testsuite' || moduleId === 'settings') return true
      return props.settings.modules[moduleHostKey(moduleId)] === true
    }

    const pageEntries: PaletteItem[] = []
    const pageLookup = new Map<string, PaletteItem>()
    for (const mod of props.MODULES) {
      if (!moduleEnabled(mod.id)) continue
      if (mod.settings) {
        const entry: PaletteItem = {
          id: `page:${mod.id}:settings`,
          group: 'page',
          groupLabel: '页面导航',
          title: props.t(mod.labelKey),
          subtitle: '菜单显隐与工作台设置',
          badge: '设置',
          keywords: '设置 settings 菜单 显隐',
          onSelect: () => {
            props.onClose()
            props.navigateWorkbench(mod.id, 'settings')
          },
        }
        pageEntries.push(entry)
        pageLookup.set(`${mod.id}:settings`, entry)
        continue
      }
      for (const group of mod.groups) {
        for (const page of group.items) {
          if (!submenuVisible(props.settings, mod.id, page.id)) continue
          const modLabel = props.t(mod.labelKey)
          const pageLabel = props.t(page.labelKey)
          const entry: PaletteItem = {
            id: `page:${mod.id}:${page.id}`,
            group: 'page',
            groupLabel: '页面导航',
            title: `${modLabel} / ${pageLabel}`,
            subtitle: page.subtitleKey ? props.t(page.subtitleKey) : page.subtitle,
            badge: modLabel,
            keywords: `${mod.id} ${page.id} ${modLabel} ${pageLabel}`,
            onSelect: () => {
              props.onClose()
              props.navigateWorkbench(mod.id, page.id)
            },
          }
          pageEntries.push(entry)
          pageLookup.set(`${mod.id}:${page.id}`, entry)
        }
      }
    }

    const rawQuickActions: Array<PaletteItem | null> = [
      {
        id: 'act:new-case',
        group: 'action',
        groupLabel: '快捷动作',
        title: '新建功能测试用例',
        subtitle: '跳转到功能用例列表并打开新建抽屉',
        badge: '动作',
        keywords: '新建 用例 case create',
        onSelect: () => {
          props.onClose()
          props.requestPageAction('testsuite', 'cases', 'functional:create-case')
        },
      },
      moduleEnabled('api')
        ? {
            id: 'act:import-api',
            group: 'action',
            groupLabel: '快捷动作',
            title: '导入接口文档 / cURL / Postman',
            subtitle: '跳转到接口管理并打开导入弹窗',
            badge: '动作',
            keywords: '导入 接口 curl openapi swagger postman',
            onSelect: () => {
              props.onClose()
              props.requestPageAction('api', 'interfaces', 'api:import')
            },
          }
        : null,
      moduleEnabled('db')
        ? {
            id: 'act:sql-query',
            group: 'action',
            groupLabel: '快捷动作',
            title: '打开 SQL 查询工作台',
            subtitle: '三栏一体只读数据库查询与公共 SQL 模板',
            badge: '动作',
            keywords: 'sql 数据库 查询',
            onSelect: () => {
              props.onClose()
              props.navigateWorkbench('db', 'sql-query')
            },
          }
        : null,
      {
        id: 'act:ai-organize',
        group: 'action',
        groupLabel: '快捷动作',
        title: 'AI 整理需求（测试模式）',
        subtitle: '新开测试模式会话并预填需求拆解提示词',
        badge: 'AI',
        keywords: 'ai 整理 需求 测试模式',
        onSelect: () => {
          props.onClose()
          props.startAiOrganize()
        },
      },
      {
        id: 'act:copy-link',
        group: 'action',
        groupLabel: '快捷动作',
        title: '复制当前页面直达链接',
        subtitle: '将当前模块与页面链接复制到剪贴板',
        badge: '动作',
        keywords: '复制 链接 share url',
        onSelect: () => {
          props.onClose()
          props.copyCurrentPageLink()
        },
      },
      {
        id: 'act:docs',
        group: 'action',
        groupLabel: '快捷动作',
        title: '打开使用说明文档',
        subtitle: '在新标签页打开 TestPilot 完整使用指南',
        badge: '文档',
        keywords: '文档 帮助 usage help',
        onSelect: () => {
          props.onClose()
          window.open('https://github.com/koco-co/dsh-testpilot/blob/main/docs/guide/usage.md', '_blank', 'noreferrer')
        },
      },
    ]
    const quickActions: PaletteItem[] = rawQuickActions.filter((x): x is PaletteItem => Boolean(x))

    const kw = query.trim().toLowerCase()
    const matchText = (item: { title: string; subtitle?: string; keywords?: string; badge?: string }): boolean => {
      if (!kw) return true
      const hay = `${item.title} ${item.subtitle ?? ''} ${item.keywords ?? ''} ${item.badge ?? ''}`.toLowerCase()
      return kw.split(/\s+/).every((part) => hay.includes(part))
    }

    const items: PaletteItem[] = []
    if (!kw) {
      for (const recent of readRecentPages(props.workspaceId).slice(0, 5)) {
        const found = pageLookup.get(`${recent.moduleId}:${recent.pageId}`)
        if (found)
          items.push({
            ...found,
            id: `recent:${recent.moduleId}:${recent.pageId}`,
            group: 'recent',
            groupLabel: '最近访问',
          })
      }
      items.push(...quickActions)
      items.push(...pageEntries.slice(0, 12))
    } else {
      items.push(...quickActions.filter(matchText))
      items.push(...pageEntries.filter(matchText).slice(0, 10))
      const matchedAssets = assets
        .filter((asset) => matchText({ title: asset.title, subtitle: asset.subtitle, badge: asset.kindLabel }))
        .slice(0, 16)
        .map<PaletteItem>((asset) => ({
          id: `asset:${asset.kind}:${asset.id}`,
          group: 'asset',
          groupLabel: '匹配资产',
          title: asset.title,
          subtitle: asset.subtitle,
          badge: asset.kindLabel,
          onSelect: () => {
            props.onClose()
            if (asset.runId) {
              props.openRunDrawer(asset.runId)
              return
            }
            if (asset.action) {
              props.requestPageAction(asset.moduleId, asset.pageId, asset.action, asset.payload)
              return
            }
            props.navigateWorkbench(asset.moduleId, asset.pageId)
            if (asset.kind === 'defect' || asset.kind === 'scenario') {
              window.setTimeout(() => {
                window.location.hash = `#/${asset.moduleId}/${asset.pageId}/${encodeURIComponent(asset.id)}`
              }, 30)
            }
          },
        }))
      items.push(...matchedAssets)
    }

    const safeIdx = items.length > 0 ? Math.min(activeIdx, items.length - 1) : -1

    const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        if (items.length > 0) setActiveIdx((prev) => (prev + 1) % items.length)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        if (items.length > 0) setActiveIdx((prev) => (prev - 1 + items.length) % items.length)
      } else if (event.key === 'Enter' && safeIdx >= 0 && items[safeIdx]) {
        event.preventDefault()
        items[safeIdx].onSelect()
      }
    }

    const groupsRendered: React.ReactNode[] = []
    let lastGroup = ''
    items.forEach((item, idx) => {
      if (item.groupLabel !== lastGroup) {
        lastGroup = item.groupLabel
        groupsRendered.push(h('div', { key: `grp-${item.groupLabel}`, className: 'tp-cmd-group' }, item.groupLabel))
      }
      const isActive = idx === safeIdx
      groupsRendered.push(
        h(
          'button',
          {
            key: item.id,
            type: 'button',
            role: 'option',
            'aria-selected': isActive,
            className: `tp-cmd-item${isActive ? ' tp-cmd-item-active' : ''}`,
            onMouseEnter: () => setActiveIdx(idx),
            onClick: item.onSelect,
          },
          h(
            'div',
            { className: 'tp-cmd-item-main' },
            h('span', { className: 'tp-cmd-item-title' }, item.title),
            item.subtitle ? h('span', { className: 'tp-cmd-item-sub' }, item.subtitle) : null,
          ),
          item.badge ? h('span', { className: 'tp-cmd-item-badge' }, item.badge) : null,
        ),
      )
    })

    return h(
      'div',
      {
        className: 'tp-modal-mask tp-cmd-mask',
        onClick: (event: React.MouseEvent) => {
          if (event.target === event.currentTarget) props.onClose()
        },
      },
      h(
        'div',
        {
          ref: dialogRef,
          tabIndex: -1,
          className: 'tp-cmd-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '全局命令面板',
          'data-testid': 'command-palette',
          onClick: (event: React.MouseEvent) => event.stopPropagation(),
        },
        h(
          'div',
          { className: 'tp-cmd-search-bar' },
          h('input', {
            ref: inputRef,
            className: 'tp-cmd-input',
            value: query,
            placeholder: '搜索页面、功能用例、接口路径、缺陷或运行记录…',
            'aria-label': '搜索命令或资产',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
              setQuery(event.target.value)
              setActiveIdx(0)
            },
            onKeyDown: onInputKeyDown,
          }),
          h(DialogClose, { onClick: props.onClose }),
        ),
        h(
          'div',
          { className: 'tp-cmd-list', role: 'listbox', ref: listRef },
          items.length === 0
            ? h(
                'div',
                { className: 'tp-cmd-empty' },
                loadingAssets ? '正在检索工作区资产…' : '未找到匹配的页面、动作或资产',
              )
            : groupsRendered,
        ),
        h(
          'div',
          { className: 'tp-cmd-foot' },
          h('span', null, '↑↓ 选择 · ↵ 打开 · Esc 关闭'),
          h(
            'span',
            { className: 'tp-hint' },
            loadingAssets ? '正在同步工作区资产…' : `${assets.length} 条工作区资产可检索`,
          ),
        ),
      ),
    )
  }

  return { DrawerNav, LiveRunsCapsule, CommandPalette }
}
