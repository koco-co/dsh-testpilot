import type React from 'react'
import type { RunAnalysis, RunRecord } from './run-types.js'

/** 运行详情子模块所需的最小上下文，避免为拆分而复制整份 ClientKit。 */
interface RunDetailKit {
  h: (type: any, props?: any, ...children: any[]) => any
  useState: typeof React.useState
  call: (path: string, init?: RequestInit) => Promise<any>
  DrawerSection: any
  ErrorBanner: any
  startTestModeAiTask: (task: any) => Promise<string>
  buildFailureTriageAiTask: (run: RunRecord) => any
  downloadFile: (filename: string, content: string | Blob, mime: string) => void
}

/**
 * 运行详情里的 AI 归因与报告导出。
 *
 * 单独成文件以避免 client.tsx 继续膨胀；这里不持有页面状态，只消费
 * RunDrawer 传入的运行记录，并把归因后的最新记录回传给抽屉。
 */
export function createRunDetailSection(kit: RunDetailKit) {
  const { h, useState, call, DrawerSection, ErrorBanner, startTestModeAiTask, buildFailureTriageAiTask, downloadFile } = kit

  function AnalysisPanel({ analysis }: { analysis: RunAnalysis }): JSX.Element {
    const evidence = analysis.evidence ?? []
    const suggestions = analysis.suggestions ?? []
    const cause = analysis.cause ?? 'product'
    const causeLabel = cause === 'case' ? '用例问题' : cause === 'env' ? '环境问题' : '产品缺陷'
    return h(
      'div',
      { className: 'tp-analysis-panel' },
      h('div', { className: 'tp-analysis-title' }, '失败归因'),
      h('div', { className: 'tp-analysis-cause' }, '归类：', h('span', { className: `tp-cause tp-cause-${cause}` }, causeLabel)),
      analysis.summary ? h('p', { className: 'tp-analysis-summary' }, analysis.summary) : null,
      h(
        'div',
        { className: 'tp-analysis-block' },
        h('h5', null, '根因'),
        h('p', { className: 'tp-analysis-text' }, analysis.rootCause || '证据不足'),
      ),
      h(
        'div',
        { className: 'tp-analysis-block' },
        h('h5', null, '证据'),
        evidence.length > 0
          ? h('ul', { className: 'tp-analysis-list' }, evidence.map((item, index) => h('li', { key: index }, item)))
          : h('div', { className: 'tp-analysis-muted' }, '没有可引用的证据。'),
      ),
      h(
        'div',
        { className: 'tp-analysis-block' },
        h('h5', null, '建议'),
        suggestions.length > 0
          ? h('ul', { className: 'tp-analysis-list' }, suggestions.map((item, index) => h('li', { key: index }, item)))
          : h('div', { className: 'tp-analysis-muted' }, '暂无排查建议。'),
      ),
      h('div', { className: 'tp-analysis-foot' }, `由 ${analysis.model} 生成，仅基于执行证据`),
    )
  }

  /** AI 失败归因区：失败的运行可分析 / 重新分析；通过的运行只给灰色提示。 */
  function AnalysisSection(props: { run: RunRecord; onChange: (run: RunRecord) => void }): JSX.Element {
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const run = props.run
    const analysis = run.analysis ?? null

    if (run.status === 'passed') {
      return h(DrawerSection, { title: 'AI 失败归因' }, h('div', { className: 'tp-analysis-muted' }, '通过的运行无需归因'))
    }

    const analyze = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const data = await call(`/tp/api/runs/${encodeURIComponent(run.id)}/analyze`, { method: 'POST' })
        // host 返回的 run 已带 analysis，优先整体替换本地缓存。
        props.onChange((data.run as RunRecord | undefined) ?? { ...run, analysis: data.analysis as RunAnalysis })
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    return h(
      DrawerSection,
      { title: 'AI 失败归因' },
      h(
        'div',
        { className: 'tp-analysis-actions' },
        h(
          'button',
          { className: 'tp-btn tp-btn-primary', disabled: busy, onClick: analyze },
          busy ? '分析中…' : analysis ? '重新分析' : '快速归因',
        ),
        h(
          'button',
          {
            className: 'tp-btn',
            disabled: busy,
            onClick: () => {
              setError(null)
              void startTestModeAiTask(buildFailureTriageAiTask(run)).catch((err: unknown) =>
                setError(err instanceof Error ? err.message : String(err)),
              )
            },
            title: '新开测试模式会话并预填本次失败上下文，确认后发送排查',
          },
          '在测试模式排查',
        ),
        h('span', { className: 'tp-hint' }, '只读执行证据，不改动用例与断言'),
      ),
      h(ErrorBanner, { error }),
      analysis
        ? h(AnalysisPanel, { analysis })
        : h('div', { className: 'tp-analysis-muted' }, '尚未分析：可让 AI 基于本次执行证据给出失败归因。'),
    )
  }

  /** 运行报告导出区：按格式请求 host 生成报告并下载，不依赖宿主文件系统。 */
  function ReportExportSection({ run }: { run: RunRecord }): JSX.Element {
    const [busy, setBusy] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const formats: Array<{ value: 'md' | 'json' | 'html' | 'pdf'; label: string }> = [
      { value: 'md', label: '导出 Markdown' },
      { value: 'json', label: '导出 JSON' },
      { value: 'html', label: '导出 HTML' },
      { value: 'pdf', label: '导出 PDF' },
    ]
    const exportAs = async (format: 'md' | 'json' | 'html' | 'pdf'): Promise<void> => {
      setBusy(format)
      setError(null)
      try {
        const data = await call(`/tp/api/runs/${encodeURIComponent(run.id)}/report?format=${format}`)
        if (format === 'pdf') {
          const binary = window.atob(String(data.contentBase64 ?? ''))
          const bytes = new Uint8Array(binary.length)
          for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
          downloadFile(String(data.filename ?? `${run.id}.pdf`), new Blob([bytes], { type: 'application/pdf' }), 'application/pdf')
        } else {
          downloadFile(String(data.filename ?? `${run.id}.${format}`), String(data.content ?? ''), String(data.contentType ?? 'text/plain'))
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(null)
      }
    }
    return h(
      DrawerSection,
      { title: '导出报告' },
      h(
        'div',
        { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
        formats.map((item) =>
          h(
            'button',
            { key: item.value, className: 'tp-btn', disabled: busy !== null, onClick: () => exportAs(item.value) },
            busy === item.value ? '生成中…' : item.label,
          ),
        ),
      ),
      h('div', { className: 'tp-hint' }, run.kind === 'web'
        ? '报告包含执行步骤、失败原因、截图与 trace 证据；PDF 由宿主用系统 Chrome 渲染（需本机安装 Google Chrome）。'
        : '报告包含请求/响应、断言明细、执行步骤与 AI 归因；PDF 由宿主用系统 Chrome 渲染（需本机安装 Google Chrome）。'),
      h(ErrorBanner, { error }),
    )
  }

  return { AnalysisPanel, AnalysisSection, ReportExportSection }
}
