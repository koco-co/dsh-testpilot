/**
 * 全局 React.createElement 包装器：从 client.tsx 拆出以降低壳层体积。
 *
 * 统一处理：
 * - `<form>` 禁用浏览器原生校验气泡，按 `[required]` 渲染行内红字提示；
 * - `.tp-btn` 纯文本按钮自动推导图标；
 * - `.tp-table` 自动套用 `TableFrame` 横向滚动与窄屏折叠标注；
 * - 搜索/查询 `<input>` 自动补齐前置放大镜图标包裹层。
 */
import type React from 'react'

export interface ElementWrapperDeps {
  rawH: typeof React.createElement
  inferButtonIcon: (label: string) => React.ReactNode
  TableFrame: React.ComponentType<any>
}

export function createElementWrapper(deps: ElementWrapperDeps): typeof React.createElement {
  const { rawH, inferButtonIcon, TableFrame } = deps
  return ((type: any, props: any, ...children: any[]) => {
    if (type === 'form' && props) {
      const origSubmit = props.onSubmit
      const wrappedSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
        const formEl = event.currentTarget
        formEl.querySelectorAll('.tp-auto-field-err').forEach((n) => n.remove())
        formEl.querySelectorAll('.tp-input-err').forEach((n) => n.classList.remove('tp-input-err'))
        const requiredEls = Array.from(
          formEl.querySelectorAll('input[required], textarea[required], select[required]'),
        ) as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
        let firstInvalid: HTMLElement | null = null
        for (const el of requiredEls) {
          if (el.disabled) continue
          if (String(el.value ?? '').trim() === '') {
            const targetVisual = el
              .closest('.tp-select-wrap')
              ?.querySelector('.tp-select-trigger') as HTMLElement | null
            const errTarget = targetVisual ?? el
            errTarget.classList.add('tp-input-err')
            const fieldWrap = el.closest('.tp-field') ?? el.closest('label') ?? el.parentElement
            const labelText =
              fieldWrap
                ?.querySelector('label')
                ?.textContent?.replace(/[（(].*?[）)]/g, '')
                .trim() ||
              el.getAttribute('aria-label') ||
              '此项'
            const errDiv = document.createElement('div')
            errDiv.className = 'tp-field-err tp-auto-field-err'
            errDiv.textContent = `请填写${labelText}`
            const anchor = el.closest('.tp-select-wrap') ?? el.closest('.tp-search-wrap') ?? el
            anchor.insertAdjacentElement('afterend', errDiv)
            const clearOnce = (): void => {
              errTarget.classList.remove('tp-input-err')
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
      props.className.includes('tp-btn') &&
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
      props.className.includes('tp-table') &&
      !props['data-no-scroll-wrap']
    ) {
      const noFold = props['data-tp-no-fold'] === true || props['data-tp-no-fold'] === ''
      const optionalCols = typeof props['data-optional-cols'] === 'string' ? props['data-optional-cols'] : ''
      const tableId = typeof props['data-tp-table-id'] === 'string' ? props['data-tp-table-id'] : ''
      return rawH(TableFrame, { noFold, optionalCols, tableId }, rawH(type, props, ...children))
    }
    if (
      type === 'input' &&
      props &&
      !props['data-no-search-icon'] &&
      (!props.type || props.type === 'text' || props.type === 'search') &&
      ((typeof props.className === 'string' && props.className.includes('tp-filter-search')) ||
        (typeof props.placeholder === 'string' && /搜索|查询/.test(props.placeholder)))
    ) {
      const outerStyle: React.CSSProperties = {}
      const innerStyle = props.style ? { ...props.style } : undefined
      if (innerStyle) {
        if (innerStyle.flex !== undefined) {
          outerStyle.flex = innerStyle.flex
          delete innerStyle.flex
        }
        if (innerStyle.width !== undefined) {
          outerStyle.width = innerStyle.width
          innerStyle.width = '100%'
        }
        if (innerStyle.minWidth !== undefined) {
          outerStyle.minWidth = innerStyle.minWidth
          delete innerStyle.minWidth
        }
        if (innerStyle.maxWidth !== undefined) {
          outerStyle.maxWidth = innerStyle.maxWidth
          delete innerStyle.maxWidth
        }
      }
      const wrapClass = `tp-search-wrap${typeof props.className === 'string' && props.className.includes('tp-filter-search') ? ' tp-search-wrap-grow' : ''}`
      const searchIcon = rawH(
        'svg',
        {
          className: 'tp-search-ico',
          width: 14,
          height: 14,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': 'true',
        },
        rawH('circle', { cx: 7, cy: 7, r: 4.5, stroke: 'currentColor', strokeWidth: 1.4 }),
        rawH('path', { d: 'M10.5 10.5L13.5 13.5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
      )
      return rawH(
        'span',
        { className: wrapClass, style: Object.keys(outerStyle).length > 0 ? outerStyle : undefined },
        searchIcon,
        rawH(type, { ...props, className: `${props.className ?? ''} tp-search-input`.trim(), style: innerStyle }),
      )
    }
    return rawH(type, props, ...children)
  }) as typeof React.createElement
}
