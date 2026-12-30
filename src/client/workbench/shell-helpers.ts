/**
 * Workbench 外壳通用辅助：异步数据加载 Hook（useLoad）、文件下载、耗时格式化与移动端导航选择弹窗。
 * 由 src/client/client.tsx 按职责拆分。
 */
import type React from 'react'
import { toErrorDetail, toErrorMessage } from '../../shared/utils.js'

export interface AsyncState<T> {
  data: T | null
  error: string | null
  errorDetail: string | null
  loading: boolean
  reload: () => void
}

export const USE_LOAD_TIMEOUT_MS = 30_000

/** 触发浏览器下载（运行报告导出：Markdown / JSON / HTML）。 */
export function downloadFile(filename: string, content: string | Blob, mime: string): void {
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

export function formatMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—'
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`
}

export function createShellHelpers(deps: {
  React: typeof import('react')
  h: typeof import('react').createElement
  useState: typeof import('react').useState
  useEffect: typeof import('react').useEffect
  useCallback: typeof import('react').useCallback
}) {
  const { h, useState, useEffect, useCallback } = deps

  function useLoad<T>(loader: () => Promise<T>, loadDeps: unknown[]): AsyncState<T> {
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
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('请求超时，请检查宿主是否在线后点击「刷新」重试')),
          USE_LOAD_TIMEOUT_MS,
        )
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
    }, [tick, ...loadDeps])
    return { data, error, errorDetail, loading, reload }
  }

  function MobileNavModals(props: {
    Modal: (p: {
      title: string
      description?: string
      onClose: () => void
      footer?: React.ReactNode
      children?: React.ReactNode
    }) => JSX.Element
    mobileNavOpen: 'module' | 'page' | null
    setMobileNavOpen: (v: 'module' | 'page' | null) => void
    topModules: Array<{ id: string; labelKey: string }>
    currentModule: { id: string; labelKey: string }
    currentPage: { id: string; labelKey: string } | null
    quickstartPage: { id: string; labelKey: string } | null
    childGroups: Array<{ title?: string; titleKey?: string; items: Array<{ id: string; labelKey: string }> }>
    t: (key: string) => string
    renderModuleIcon: (id: string) => React.ReactNode
    renderSubmenuIcon: (id: string) => React.ReactNode
    onSelectModule: (id: string) => void
    onSelectPage: (id: string) => void
  }): JSX.Element | null {
    const {
      Modal,
      mobileNavOpen,
      setMobileNavOpen,
      topModules,
      currentModule,
      currentPage,
      quickstartPage,
      childGroups,
      t,
    } = props
    if (mobileNavOpen === 'module') {
      return h(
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
                'aria-checked': item.id === currentModule.id,
                className: `tp-mobile-nav-option${item.id === currentModule.id ? ' tp-mobile-nav-option-active' : ''}`,
                onClick: () => props.onSelectModule(item.id),
              },
              h(
                'span',
                { className: 'tp-mobile-nav-option-main' },
                props.renderModuleIcon(item.id),
                h('span', { className: 'tp-mobile-nav-option-label' }, t(item.labelKey)),
              ),
              item.id === currentModule.id
                ? h(
                    'svg',
                    {
                      className: 'tp-mobile-nav-check',
                      width: 14,
                      height: 14,
                      viewBox: '0 0 16 16',
                      fill: 'none',
                      'aria-hidden': 'true',
                    },
                    h('path', {
                      d: 'M3.5 8.5L6.5 11.5L12.5 5',
                      stroke: 'currentColor',
                      strokeWidth: 1.7,
                      strokeLinecap: 'round',
                      strokeLinejoin: 'round',
                    }),
                  )
                : null,
            ),
          ),
        ),
      )
    }
    if (mobileNavOpen === 'page') {
      return h(
        Modal,
        {
          title: '切换子页面',
          description: `当前模块：${t(currentModule.labelKey)}`,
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
                  onClick: () => props.onSelectPage(quickstartPage.id),
                },
                h(
                  'span',
                  { className: 'tp-mobile-nav-option-main' },
                  props.renderSubmenuIcon(quickstartPage.id),
                  h('span', { className: 'tp-mobile-nav-option-label' }, t(quickstartPage.labelKey)),
                ),
              )
            : null,
          childGroups.map((group, groupIndex) =>
            h(
              'div',
              { key: `${currentModule.id}-${groupIndex}`, className: 'tp-mobile-nav-group' },
              group.titleKey
                ? h('div', { className: 'tp-mobile-nav-group-title' }, t(group.titleKey))
                : group.title
                  ? h('div', { className: 'tp-mobile-nav-group-title' }, group.title)
                  : null,
              group.items.map((page) =>
                h(
                  'button',
                  {
                    key: page.id,
                    type: 'button',
                    role: 'menuitemradio',
                    'aria-checked': currentPage ? currentPage.id === page.id : false,
                    className: `tp-mobile-nav-option${currentPage && currentPage.id === page.id ? ' tp-mobile-nav-option-active' : ''}`,
                    onClick: () => props.onSelectPage(page.id),
                  },
                  h(
                    'span',
                    { className: 'tp-mobile-nav-option-main' },
                    props.renderSubmenuIcon(page.id),
                    h('span', { className: 'tp-mobile-nav-option-label' }, t(page.labelKey)),
                  ),
                ),
              ),
            ),
          ),
        ),
      )
    }
    return null
  }

  return { useLoad, MobileNavModals }
}
