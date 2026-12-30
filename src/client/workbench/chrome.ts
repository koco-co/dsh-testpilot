/**
 * TestPilot 工作台壳层 UI 辅助：顶栏（模块导航/命令面板/复制链接/设置/工作区切换）、
 * 左侧子导航（展开态与图标窄轨态）以及全局 APK 拖拽投放蒙层与处理器。
 * 从 src/client/client.tsx 拆出，降低主壳层文件体积与改动冲突面。
 */
import type React from 'react'
import { copyText } from '../ui/clipboard.js'
import { buildHashRoute, parseHashRoute } from '../ui/hash-route.js'
import type { WorkbenchGroupDef, WorkbenchModuleDef, WorkbenchPageDef } from '../workbench-config.js'

declare global {
  interface Window {
    __tpSelectedAndroidDevice?: { serial: string; label: string } | null
    electron?: { webUtils?: { getPathForFile?: (f: File) => string } }
  }
}

export interface ApkDragOverlayState {
  title: string
  desc: string
  reject: boolean
}

export function resolveApkDragOverlay(dt: DataTransfer | null): ApkDragOverlayState {
  const files = dt?.files
  if (files && files.length > 0) {
    const name = files[0].name || ''
    if (!name.toLowerCase().endsWith('.apk')) {
      return { title: '仅支持 .apk', desc: `文件「${name}」不是 Android 安装包，松手不会发起安装。`, reject: true }
    }
  } else if (dt?.items && dt.items.length > 0) {
    const item = dt.items[0]
    if (
      item.kind === 'file' &&
      item.type &&
      item.type !== 'application/vnd.android.package-archive' &&
      item.type !== 'application/octet-stream'
    ) {
      return { title: '仅支持 .apk', desc: '当前拖入的文件类型不受支持，松手不会发起安装。', reject: true }
    }
  }
  const selected = window.__tpSelectedAndroidDevice
  if (selected?.label) {
    return {
      title: `松手安装到 ${selected.label}`,
      desc: '将自动切换到「环境与模拟」并执行 adb install -r。',
      reject: false,
    }
  }
  return {
    title: '请先选择目标设备',
    desc: '当前未连接或未选择可用设备，请先在「环境与模拟」启动模拟器或连接真机。',
    reject: true,
  }
}

async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < buf.length; i += chunk) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function createApkDragHandlers(deps: {
  apkDragDepthRef: React.MutableRefObject<number>
  apkDragOverlay: ApkDragOverlayState | null
  setApkDragOverlay: (next: ApkDragOverlayState | null) => void
  showToast: { error: (msg: string) => void }
  requestPageAction: (moduleId: string, pageId: string, action: string, payload?: unknown) => void
}) {
  const { apkDragDepthRef, apkDragOverlay, setApkDragOverlay, showToast, requestPageAction } = deps

  const handlePanelDragEnter = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    apkDragDepthRef.current += 1
    setApkDragOverlay(resolveApkDragOverlay(e.dataTransfer))
  }

  const handlePanelDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    if (!apkDragOverlay) setApkDragOverlay(resolveApkDragOverlay(e.dataTransfer))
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
    const rawPath = window.electron?.webUtils?.getPathForFile?.(file) ?? (file as File & { path?: string }).path ?? ''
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

  return { handlePanelDragEnter, handlePanelDragOver, handlePanelDragLeave, handlePanelDrop }
}

export interface WorkbenchHeaderProps {
  React: typeof React
  h: typeof React.createElement
  t: (key: string) => string
  topRef: React.RefObject<HTMLElement>
  compactNav: boolean
  tightTop: boolean
  trafficInset: number
  module: WorkbenchModuleDef
  topModules: WorkbenchModuleDef[]
  hasSubnav: boolean
  mobileNavOpen: 'module' | 'page' | null
  setMobileNavOpen: (next: 'module' | 'page' | null) => void
  mobilePageLabel: string
  mobileNavCaret: JSX.Element
  renderModuleIcon: (moduleId: string) => JSX.Element
  setReturnCrumb: (v: any) => void
  setInvalidHashError: (v: string | null) => void
  setActiveModuleId: (id: string) => void
  lastModuleBeforeSettingsRef: React.MutableRefObject<string>
  currentPage: WorkbenchPageDef | null
  setCmdOpen: (open: boolean) => void
  showToast: { success: (msg: string) => void; error: (msg: string) => void }
  LiveRunsCapsule: (props: { workspaceId: string; onOpenRun: (runId: string) => void }) => JSX.Element | null
  WorkspaceSwitcher: (props: { workspaces: any; compact: boolean }) => JSX.Element
  hostWorkspaces: any
  setGlobalRunId: (id: string | null) => void
}

export function renderWorkbenchHeader(p: WorkbenchHeaderProps): JSX.Element {
  const { React, h, t, module, currentPage } = p
  return h(
    'header',
    {
      ref: p.topRef,
      className: `tp-workbench-top${p.compactNav ? ' tp-workbench-top-compact' : ''}${p.tightTop ? ' tp-workbench-top-tight' : ''}${p.trafficInset > 0 ? ' tp-workbench-top-inset' : ''}`,
      style: p.trafficInset > 0 ? ({ '--tp-traffic-inset': `${p.trafficInset}px` } as React.CSSProperties) : undefined,
    },
    h(
      'div',
      { className: 'tp-workbench-top-left' },
      p.compactNav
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
                'aria-expanded': p.mobileNavOpen === 'module',
                onClick: () => p.setMobileNavOpen('module'),
              },
              p.renderModuleIcon(module.id),
              h('span', { className: 'tp-mobile-nav-btn-label' }, t(module.labelKey)),
              p.mobileNavCaret,
            ),
            p.hasSubnav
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
                      title: `切换子页面（当前：${p.mobilePageLabel}）`,
                      'aria-label': `切换子页面（当前：${p.mobilePageLabel}）`,
                      'aria-haspopup': 'dialog',
                      'aria-expanded': p.mobileNavOpen === 'page',
                      onClick: () => p.setMobileNavOpen('page'),
                    },
                    h('span', { className: 'tp-mobile-nav-btn-label' }, p.mobilePageLabel),
                    p.mobileNavCaret,
                  ),
                )
              : null,
          )
        : [
            h(
              'nav',
              { key: 'topnav', className: 'tp-topnav', role: 'tablist', 'aria-label': t('navWorkbench') },
              p.topModules.map((item) =>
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
                      p.setReturnCrumb(null)
                      p.setInvalidHashError(null)
                      p.setActiveModuleId(item.id)
                    },
                  },
                  p.renderModuleIcon(item.id),
                  h('span', { className: 'tp-topnav-label' }, t(item.labelKey)),
                ),
              ),
            ),
          ],
    ),
    h(
      'div',
      { className: 'tp-workbench-top-right' },
      h(p.LiveRunsCapsule, {
        workspaceId: p.hostWorkspaces.activeId,
        onOpenRun: (runId: string) => p.setGlobalRunId(runId),
      }),
      h(
        'button',
        {
          type: 'button',
          className: `tp-cmd-trigger${p.compactNav || p.tightTop ? ' tp-cmd-trigger-icon' : ''}`,
          'data-testid': 'command-palette-trigger',
          title: '全局命令与资产搜索（⌘K / Ctrl+K）',
          'aria-label': '打开全局命令面板',
          onClick: () => p.setCmdOpen(true),
        },
        h(
          'svg',
          { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('circle', { cx: 7, cy: 7, r: 4.5, stroke: 'currentColor', strokeWidth: 1.4 }),
          h('path', { d: 'M10.5 10.5L13.5 13.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
        ),
        p.compactNav || p.tightTop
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
              if (ok) p.showToast.success('已复制当前页面链接')
              else p.showToast.error('复制链接失败，请检查浏览器剪贴板权限')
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
      p.compactNav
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
              const target = p.lastModuleBeforeSettingsRef.current || 'testsuite'
              p.setActiveModuleId(target === 'settings' ? 'testsuite' : target)
            } else {
              p.lastModuleBeforeSettingsRef.current = module.id
              p.setActiveModuleId('settings')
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
      h(p.WorkspaceSwitcher, { workspaces: p.hostWorkspaces, compact: p.compactNav || p.tightTop }),
    ),
  )
}

export interface WorkbenchSubnavProps {
  h: typeof React.createElement
  t: (key: string) => string
  module: WorkbenchModuleDef
  currentPage: WorkbenchPageDef | null
  quickstartPage: WorkbenchPageDef | null
  childGroups: WorkbenchGroupDef[]
  railActive: boolean
  subnavCollapsed: boolean
  toggleSubnav: () => void
  setSubnavRailOverride: (v: boolean) => void
  collapsedGroups: Record<string, boolean>
  toggleGroupCollapse: (key: string) => void
  selectPageManually: (pageId: string) => void
  renderSubmenuIcon: (pageId: string) => JSX.Element
  SidebarToggleIcon: (expand: boolean) => JSX.Element
}

export function renderWorkbenchSubnav(p: WorkbenchSubnavProps): JSX.Element {
  const { h, t, module, currentPage, quickstartPage, childGroups } = p
  if (p.railActive || p.subnavCollapsed) {
    return h(
      'nav',
      { className: 'tp-subnav tp-subnav-rail', 'aria-label': `${t(module.labelKey)}导航（图标）` },
      h(
        'button',
        {
          type: 'button',
          className: 'tp-subnav-rail-btn',
          onClick: p.subnavCollapsed ? p.toggleSubnav : () => p.setSubnavRailOverride(true),
          title: p.subnavCollapsed ? '展开侧边栏' : '展开完整导航',
          'aria-label': p.subnavCollapsed ? '展开侧边栏' : '展开完整导航',
        },
        p.SidebarToggleIcon(true),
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
              onClick: () => p.selectPageManually(quickstartPage.id),
            },
            p.renderSubmenuIcon(quickstartPage.id),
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
                onClick: () => p.selectPageManually(page.id),
              },
              p.renderSubmenuIcon(page.id),
            ),
          ),
        ),
      ),
      p.subnavCollapsed
        ? null
        : h(
            'button',
            {
              type: 'button',
              className: 'tp-subnav-rail-btn',
              onClick: p.toggleSubnav,
              title: '收起导航',
              'aria-label': '收起导航',
            },
            p.SidebarToggleIcon(false),
          ),
    )
  }

  return h(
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
          onClick: p.toggleSubnav,
          title: '收起侧边栏',
          'aria-label': '收起侧边栏',
        },
        p.SidebarToggleIcon(false),
      ),
    ),
    quickstartPage
      ? h(
          'button',
          {
            type: 'button',
            className: `tp-subnav-parent-link${currentPage && currentPage.id === quickstartPage.id ? ' tp-subnav-parent-link-active' : ''}`,
            'aria-current': currentPage && currentPage.id === quickstartPage.id ? 'page' : undefined,
            onClick: () => p.selectPageManually(quickstartPage.id),
          },
          h('span', { className: 'tp-subnav-item-label' }, t(quickstartPage.labelKey)),
        )
      : null,
    childGroups.map((group, groupIndex) => {
      const groupKey = `${module.id}-${groupIndex}`
      const isCollapsed = Boolean(p.collapsedGroups[groupKey])
      const groupTitle = group.titleKey ? t(group.titleKey) : group.title
      return h(
        'div',
        { key: groupKey, className: 'tp-subnav-group' },
        groupTitle
          ? h(
              'button',
              {
                type: 'button',
                className: `tp-subnav-title${isCollapsed ? ' tp-subnav-title-collapsed' : ''}`,
                onClick: () => p.toggleGroupCollapse(groupKey),
                'aria-expanded': !isCollapsed,
              },
              h('span', null, groupTitle),
              h(
                'svg',
                {
                  className: 'tp-subnav-title-chevron',
                  width: 13,
                  height: 13,
                  viewBox: '0 0 16 16',
                  fill: 'none',
                  'aria-hidden': 'true',
                },
                h('path', {
                  d: 'M4.5 6.5L8 10L11.5 6.5',
                  stroke: 'currentColor',
                  strokeWidth: 1.5,
                  strokeLinecap: 'round',
                  strokeLinejoin: 'round',
                }),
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
                  onClick: () => p.selectPageManually(page.id),
                },
                h(
                  'span',
                  { className: 'tp-subnav-item-main' },
                  p.renderSubmenuIcon(page.id),
                  h('span', { className: 'tp-subnav-item-label' }, t(page.labelKey)),
                ),
              ),
            )
          : null,
      )
    }),
  )
}
