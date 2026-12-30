/**
 * Android 设备内嵌手机外框与实时画面预览组件（#148）。
 *
 * 复用 /tp/api/android/screen 轮询链路，在「设备管理」卡片与「设备工作台」内嵌展示设备屏幕，
 * 配合无窗口模拟器启动（-no-window）实现完全在平台内部查看与操控 Android 设备。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { AndroidScreenFrameView, AndroidScreenView } from './types.js'

export interface AndroidPhoneBezelProps {
  frame: AndroidScreenFrameView | null
  streamUrl?: string | null
  useCanvas?: boolean
  canvasRef?: React.RefObject<HTMLCanvasElement | null>
  compact?: boolean
  interactive?: boolean
  placeholderText?: string
  onPointerDown?: (event: React.PointerEvent<HTMLElement>) => void
  onPointerUp?: (event: React.PointerEvent<HTMLElement>) => void
  onPointerCancel?: (event: React.PointerEvent<HTMLElement>) => void
}

export interface AndroidDeviceLivePreviewProps {
  serial: string | null
  online: boolean
  compact?: boolean
  pollMs?: number
  placeholderText?: string
}

export function createAndroidPhoneComponents(kit: ClientKit) {
  const { h, React, useState, useEffect, call } = kit

  function AndroidPhoneBezel(props: AndroidPhoneBezelProps): JSX.Element {
    const compact = props.compact ?? false
    const interactive = props.interactive ?? false
    const frame = props.frame
    const imgSrc = props.streamUrl || (frame ? 'data:' + frame.mimeType + ';base64,' + frame.imageBase64 : null)
    const bezelClass =
      'tp-phone-bezel' + (compact ? ' is-compact' : ' is-workbench') + (interactive ? ' is-interactive' : '')

    return h(
      'div',
      { className: bezelClass },
      h('div', { className: 'tp-phone-notch', 'aria-hidden': true }, h('span', { className: 'tp-phone-speaker' })),
      h(
        'div',
        { className: 'tp-phone-screen' },
        props.useCanvas
          ? h('canvas', {
              ref: props.canvasRef,
              'aria-label': interactive ? '设备实时画面' : '设备画面预览',
              className: 'tp-phone-img' + (interactive ? ' is-interactive' : ''),
              onPointerDown: props.onPointerDown,
              onPointerUp: props.onPointerUp,
              onPointerCancel: props.onPointerCancel,
            })
          : imgSrc
            ? h('img', {
                src: imgSrc,
                alt: interactive ? '设备实时画面' : '设备画面预览',
                draggable: false,
                className: 'tp-phone-img' + (interactive ? ' is-interactive' : ''),
                onPointerDown: props.onPointerDown,
                onPointerUp: props.onPointerUp,
                onPointerCancel: props.onPointerCancel,
              })
            : h(
                'div',
                { className: 'tp-phone-placeholder', title: props.placeholderText ?? '等待画面' },
                compact && (props.placeholderText ?? '').length > 10 ? '未连接' : (props.placeholderText ?? '等待画面'),
              ),
      ),
      h('div', { className: 'tp-phone-chin', 'aria-hidden': true }, h('span', { className: 'tp-phone-homebar' })),
    )
  }

  function AndroidDeviceLivePreview(props: AndroidDeviceLivePreviewProps): JSX.Element {
    const { serial, online, compact = true, pollMs = 2500, placeholderText } = props
    const [frame, setFrame] = useState<AndroidScreenFrameView | null>(null)
    const [statusText, setStatusText] = useState<string>(placeholderText ?? '未连接')
    const lastFrameRef = React.useRef<AndroidScreenFrameView | null>(null)

    useEffect(() => {
      if (!online || !serial) {
        lastFrameRef.current = null
        setFrame(null)
        setStatusText(placeholderText ?? (serial ? '设备未在线' : '无序列号'))
        return
      }
      let cancelled = false
      let timer: ReturnType<typeof setTimeout> | null = null

      const poll = async (): Promise<void> => {
        try {
          const result = (await call('/tp/api/android/screen?serial=' + encodeURIComponent(serial))) as {
            screen: AndroidScreenView
          }
          if (cancelled) return
          if (result.screen.available) {
            lastFrameRef.current = result.screen
            setFrame(result.screen)
            setStatusText('')
          } else {
            setFrame(lastFrameRef.current)
            setStatusText(result.screen.reason || '画面暂不可用')
          }
        } catch {
          if (cancelled) return
          setFrame(lastFrameRef.current)
          setStatusText('连接设备画面中…')
        } finally {
          if (!cancelled) {
            timer = setTimeout(() => {
              void poll()
            }, pollMs)
          }
        }
      }

      setStatusText('连接画面中…')
      void poll()

      return () => {
        cancelled = true
        if (timer) clearTimeout(timer)
      }
    }, [serial, online, pollMs, placeholderText])

    return h(AndroidPhoneBezel, {
      frame,
      compact,
      interactive: false,
      placeholderText: statusText || '等待画面',
    })
  }

  return { AndroidPhoneBezel, AndroidDeviceLivePreview }
}
