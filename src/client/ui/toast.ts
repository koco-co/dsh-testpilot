import type React from 'react'

export interface ToastItem {
  id: number
  kind: 'success' | 'error' | 'info'
  text: string
}

export function createToastSystem(deps: {
  h: (...args: any[]) => JSX.Element
  useState: typeof React.useState
  useEffect: typeof React.useEffect
}) {
  const { h, useState, useEffect } = deps
  let nextId = 1
  let items: ToastItem[] = []
  const listeners = new Set<() => void>()

  const notify = (): void => {
    for (const listener of listeners) listener()
  }

  const dismiss = (id: number): void => {
    items = items.filter((item) => item.id !== id)
    notify()
  }

  const push = (kind: ToastItem['kind'], text: string, durationMs = 2600): void => {
    const id = nextId++
    items = [...items.slice(-3), { id, kind, text }]
    notify()
    if (typeof window !== 'undefined') {
      window.setTimeout(() => dismiss(id), durationMs)
    }
  }

  const showToast = {
    success: (text: string) => push('success', text),
    error: (text: string) => push('error', text, 4000),
    info: (text: string) => push('info', text),
  }

  function ToastHost(): JSX.Element | null {
    const [list, setList] = useState<ToastItem[]>(items)
    useEffect(() => {
      const sync = () => setList(items)
      listeners.add(sync)
      return () => {
        listeners.delete(sync)
      }
    }, [])
    if (list.length === 0) return null
    return h(
      'div',
      { className: 'tp-toast-host', role: 'status', 'aria-live': 'polite' },
      list.map((item) =>
        h(
          'div',
          { key: item.id, className: `tp-toast-item tp-toast-item-${item.kind}` },
          h('span', { className: 'tp-toast-dot', 'aria-hidden': 'true' }),
          h('span', { className: 'tp-toast-text' }, item.text),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-toast-close',
              'aria-label': '关闭提示',
              onClick: () => dismiss(item.id),
            },
            '×',
          ),
        ),
      ),
    )
  }

  return { showToast, ToastHost }
}
