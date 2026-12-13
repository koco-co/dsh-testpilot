import type ReactType from 'react'
import { redactText } from '../../shared/redact.js'

export interface ErrorReportPayload {
  code: string
  scope: 'app' | 'module' | 'async'
  message: string
  componentStack?: string
  moduleId?: string
  pageId?: string
  workspaceId?: string
}

export function generateErrorCode(now = new Date()): string {
  const y = String(now.getFullYear())
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let suffix = ''
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)]
  }
  return `ERR-${y}${m}${d}-${suffix}`
}

export function redactErrorMessage(raw: unknown): string {
  const text = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : String(raw ?? '未知错误')
  const redacted = redactText(text) ?? text
  // 同时过滤 URL 查询参数中的 token=xxx / key=xxx
  return redacted.replace(/([?&](?:token|key|secret|password|auth)=)([^&\s]+)/gi, '$1***')
}

export function buildRedactedErrorReport(payload: ErrorReportPayload): string {
  const safeMsg = redactErrorMessage(payload.message)
  const safeStack = payload.componentStack ? redactErrorMessage(payload.componentStack).slice(0, 600) : ''
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'
  const lines = [
    `错误编号：${payload.code}`,
    `作用域：${payload.scope === 'app' ? '工作台顶层' : payload.scope === 'module' ? '模块页面' : '异步任务'}`,
    payload.moduleId ? `所属模块：${payload.moduleId}` : '',
    payload.pageId ? `当前页面：${payload.pageId}` : '',
    payload.workspaceId ? `工作区：${payload.workspaceId}` : '',
    `时间：${new Date().toISOString()}`,
    `摘要：${safeMsg}`,
    safeStack ? `组件上下文：\n${safeStack}` : '',
    `环境：${ua}`,
  ].filter(Boolean)
  return lines.join('\n')
}

export interface CreateErrorBoundariesDeps {
  React: typeof ReactType
  h: typeof ReactType.createElement
  onReportError?: (payload: ErrorReportPayload) => void
  onCopySuccess?: () => void
  onCopyError?: () => void
}

interface BoundaryProps {
  scope: 'app' | 'module'
  moduleId?: string
  pageId?: string
  workspaceId?: string
  onReset?: () => void
  onNavigateDefault?: () => void
  children?: ReactType.ReactNode
}

interface BoundaryState {
  hasError: boolean
  code: string
  message: string
  componentStack: string
  copied: boolean
}

export function createErrorBoundaries(deps: CreateErrorBoundariesDeps) {
  const { React, h, onReportError, onCopySuccess, onCopyError } = deps

  class ErrorBoundary extends React.Component<BoundaryProps, BoundaryState> {
    constructor(props: BoundaryProps) {
      super(props)
      this.state = {
        hasError: false,
        code: '',
        message: '',
        componentStack: '',
        copied: false,
      }
    }

    static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
      return {
        hasError: true,
        code: generateErrorCode(),
        message: redactErrorMessage(error),
        copied: false,
      }
    }

    componentDidCatch(error: unknown, info: ReactType.ErrorInfo): void {
      const componentStack = redactErrorMessage(info?.componentStack ?? '')
      const message = redactErrorMessage(error)
      const code = this.state.code || generateErrorCode()
      this.setState({ componentStack, message, code })
      if (onReportError) {
        try {
          onReportError({
            code,
            scope: this.props.scope,
            message,
            componentStack,
            moduleId: this.props.moduleId,
            pageId: this.props.pageId,
            workspaceId: this.props.workspaceId,
          })
        } catch {
          // 静默忽略上报失败
        }
      }
    }

    componentDidUpdate(prevProps: BoundaryProps): void {
      if (
        this.state.hasError &&
        (prevProps.moduleId !== this.props.moduleId ||
          prevProps.pageId !== this.props.pageId ||
          prevProps.workspaceId !== this.props.workspaceId)
      ) {
        this.setState({ hasError: false, code: '', message: '', componentStack: '', copied: false })
      }
    }

    handleRetry = (): void => {
      try {
        this.props.onReset?.()
      } catch {
        // 外部重置回调异常不应阻断错误边界恢复渲染
      }
      this.setState({ hasError: false, code: '', message: '', componentStack: '', copied: false })
    }

    handleCopy = (): void => {
      const report = buildRedactedErrorReport({
        code: this.state.code,
        scope: this.props.scope,
        message: this.state.message,
        componentStack: this.state.componentStack,
        moduleId: this.props.moduleId,
        pageId: this.props.pageId,
        workspaceId: this.props.workspaceId,
      })
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(report).then(
          () => {
            this.setState({ copied: true })
            onCopySuccess?.()
          },
          () => onCopyError?.(),
        )
      } else {
        onCopyError?.()
      }
    }

    render() {
      if (!this.state.hasError) {
        return this.props.children ?? null
      }
      const isApp = this.props.scope === 'app'
      return h(
        'div',
        {
          className: `tp-error-card${isApp ? ' tp-error-card-app' : ''}`,
          role: 'alert',
          'data-tp-error-boundary': this.props.scope,
          'data-tp-error-code': this.state.code,
        },
        h(
          'div',
          { className: 'tp-error-card-head' },
          h('span', { className: 'tp-error-card-badge' }, isApp ? '工作台异常' : '页面暂时不可用'),
          h('code', { className: 'tp-error-card-code' }, this.state.code),
        ),
        h(
          'h2',
          { className: 'tp-error-card-title' },
          isApp ? 'TestPilot 工作台遇到意外渲染异常' : '当前页面渲染遇到异常，已自动隔离故障',
        ),
        h(
          'p',
          { className: 'tp-error-card-desc' },
          isApp
            ? '您可以点击「重试」恢复当前视图，或复制脱敏后的错误详情反馈给研发人员。'
            : '其余模块与侧栏导航仍可正常使用。您可以重试当前页面，或返回默认首页继续工作。',
        ),
        h(
          'div',
          { className: 'tp-error-card-actions' },
          h(
            'button',
            { type: 'button', className: 'tp-btn tp-btn-primary', onClick: this.handleRetry },
            '重试',
          ),
          h(
            'button',
            { type: 'button', className: 'tp-btn', onClick: this.handleCopy },
            this.state.copied ? '已复制脱敏详情' : '复制详情',
          ),
          !isApp && this.props.onNavigateDefault
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  onClick: () => {
                    this.setState({ hasError: false, code: '', message: '', componentStack: '', copied: false })
                    this.props.onNavigateDefault?.()
                  },
                },
                '返回默认页',
              )
            : null,
        ),
      )
    }
  }

  return { ErrorBoundary }
}
