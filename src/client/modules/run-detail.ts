import type React from 'react'
import type { BaseRunRecord, RunAnalysis, RunRecord } from './run-types.js'
import { toErrorMessage } from '../../shared/utils.js'

/** 运行详情子模块所需的最小上下文，避免为拆分而复制整份 ClientKit。 */
interface RunDetailKit {
  h: (type: any, props?: any, ...children: any[]) => any
  useState: typeof React.useState
  call: (path: string, init?: RequestInit) => Promise<any>
  DrawerSection: any
  ErrorBanner: any
  startTestModeAiTask: (task: any) => Promise<string>
  buildFailureTriageAiTask: (run: RunRecord) => any
  confirmDialog: (
    message: string,
    options?: { title?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean },
  ) => Promise<boolean>
  downloadFile: (filename: string, content: string | Blob, mime: string) => void
}

/**
 * 运行详情里的 AI 归因与报告导出。
 *
 * 单独成文件以避免 client.tsx 继续膨胀；这里不持有页面状态，只消费
 * RunDrawer 传入的运行记录，并把归因后的最新记录回传给抽屉。
 */
export function createRunDetailSection(kit: RunDetailKit) {
  const { h, useState, call, DrawerSection, ErrorBanner, startTestModeAiTask, buildFailureTriageAiTask, downloadFile } =
    kit

  function AnalysisPanel({ analysis }: { analysis: RunAnalysis }): JSX.Element {
    const evidence = analysis.evidence ?? []
    const suggestions = analysis.suggestions ?? []
    const cause = analysis.cause ?? 'product'
    const causeLabel = cause === 'case' ? '用例问题' : cause === 'env' ? '环境问题' : '产品缺陷'
    return h(
      'div',
      { className: 'tp-analysis-panel' },
      h('div', { className: 'tp-analysis-title' }, '失败归因'),
      h(
        'div',
        { className: 'tp-analysis-cause' },
        '归类：',
        h('span', { className: `tp-cause tp-cause-${cause}` }, causeLabel),
      ),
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
          ? h(
              'ul',
              { className: 'tp-analysis-list' },
              evidence.map((item, index) => h('li', { key: index }, item)),
            )
          : h('div', { className: 'tp-analysis-muted' }, '没有可引用的证据。'),
      ),
      h(
        'div',
        { className: 'tp-analysis-block' },
        h('h5', null, '建议'),
        suggestions.length > 0
          ? h(
              'ul',
              { className: 'tp-analysis-list' },
              suggestions.map((item, index) => h('li', { key: index }, item)),
            )
          : h('div', { className: 'tp-analysis-muted' }, '暂无排查建议。'),
      ),
      h('div', { className: 'tp-analysis-foot' }, `由 ${analysis.model} 生成，仅基于执行证据`),
    )
  }

  /** AI 失败归因与副本自愈区：失败的运行可分析 / 重新分析 / 发起副本自愈（≤N 次）及 L2 确认生效。 */
  function AnalysisSection(props: { run: BaseRunRecord; onChange: (run: RunRecord) => void }): JSX.Element {
    const [busy, setBusy] = useState(false)
    const [healBusy, setHealBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [healNotice, setHealNotice] = useState<string | null>(null)
    const [pendingVerifyRunId, setPendingVerifyRunId] = useState<string | null>(null)
    const run = props.run as RunRecord
    const analysis = run.analysis ?? null
    const storedVerifyRunId =
      run.status !== 'passed' &&
      run.selfHealStatus === 'passed' &&
      run.selfHealLastVerifyRunId &&
      !run.selfHealVerifiedAt
        ? run.selfHealLastVerifyRunId
        : null
    const activeVerifyRunId = pendingVerifyRunId ?? (run.isTrialRun && run.selfHealCopyOf ? run.id : storedVerifyRunId)
    const isApiHealTarget = ['interface', 'debug', 'scenario'].includes(run.kind)
    const healStatusLabel: Record<string, string> = {
      passed: '真实复跑通过（待人工确认生效）',
      failed: '真实复跑仍失败',
      blocked: '受阻未修复',
    }
    const healClassLabel: Record<string, string> = {
      script_or_contract: '脚本/契约变化',
      env_or_flaky: '环境或偶发',
      real_defect: '真实缺陷',
      blocked: '受阻/证据不足',
    }

    if (run.status === 'passed' && !activeVerifyRunId && !run.selfHealVerified && !run.selfHealRolledBack) {
      return h(
        DrawerSection,
        { title: 'AI 失败归因与自愈' },
        h('div', { className: 'tp-analysis-muted' }, '通过的运行无需归因'),
        healNotice ? h('div', { className: 'tp-success tp-mt-2' }, healNotice) : null,
        h(ErrorBanner, { error }),
      )
    }

    const analyze = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const data = await call(`/tp/api/runs/${encodeURIComponent(run.id)}/analyze`, { method: 'POST' })
        // host 返回的 run 已带 analysis，优先整体替换本地缓存。
        props.onChange((data.run as RunRecord | undefined) ?? { ...run, analysis: data.analysis as RunAnalysis })
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const triggerSelfHeal = async (): Promise<void> => {
      setHealBusy(true)
      setError(null)
      setHealNotice(null)
      try {
        const data = await call(`/tp/api/runs/${encodeURIComponent(run.id)}/self-heal`, { method: 'POST' })
        const vid = String(data.verifyRun?.id ?? '')
        if (data.sourceRun) props.onChange(data.sourceRun as RunRecord)
        if (isApiHealTarget) {
          if (data.status === 'passed' && vid) {
            setPendingVerifyRunId(vid)
            setHealNotice(
              `AI 已生成修复方案并真实复跑通过（第 ${data.attempt}/${data.maxRetries} 次，验证运行 ${vid}）。修复尚未写入资产，请核对后点击「L3 确认生效」。`,
            )
          } else if (data.status === 'failed') {
            setPendingVerifyRunId(null)
            setHealNotice(
              `AI 已生成修复方案并真实复跑，但仍失败（第 ${data.attempt}/${data.maxRetries} 次，验证运行 ${vid || '—'}）：${String(data.reason ?? '未通过')}`,
            )
          } else {
            setPendingVerifyRunId(null)
            setHealNotice(
              `AI 自愈核查受阻（第 ${data.attempt}/${data.maxRetries ?? '—'} 次）：${String(data.reason ?? '证据不足')}`,
            )
          }
        } else {
          setPendingVerifyRunId(vid || null)
          setHealNotice(
            `已生成旧版规则自愈副本（第 ${data.attempt}/${data.maxRetries} 次，验证运行 ${vid || '—'}）；Web/App 旧流程未执行真实复跑。`,
          )
        }
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setHealBusy(false)
      }
    }

    const applySelfHeal = async (): Promise<void> => {
      if (!activeVerifyRunId) return
      setHealBusy(true)
      setError(null)
      setHealNotice(null)
      try {
        const data = await call(`/tp/api/runs/${encodeURIComponent(activeVerifyRunId)}/self-heal/apply`, {
          method: 'POST',
        })
        setPendingVerifyRunId(null)
        const recomputed = Array.isArray(data.recomputedCases) ? data.recomputedCases.length : 0
        setHealNotice(
          `已 L3 确认自愈新版本生效，${activeVerifyRunId} 已转为「自愈验证」正式运行${recomputed > 0 ? `并重算 ${recomputed} 条关联用例聚合状态` : ''}；如需撤销可随时点击「一键回退旧版」。`,
        )
        if (data.item) props.onChange(data.item as RunRecord)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setHealBusy(false)
      }
    }

    const rollbackSelfHeal = async (): Promise<void> => {
      const ok = await kit.confirmDialog('确认一键回退到自愈生效前的旧版本快照？回退操作将记录到审计日志。', {
        title: '自愈版本一键回退旧版',
        confirmLabel: '确认回退旧版',
        danger: true,
      })
      if (!ok) return
      setHealBusy(true)
      setError(null)
      setHealNotice(null)
      try {
        const data = await call(`/tp/api/runs/${encodeURIComponent(run.id)}/self-heal/rollback`, { method: 'POST' })
        setHealNotice(`已一键回退自愈旧版${data.restoredAssetId ? `（已恢复 ${data.restoredAssetId}）` : ''}。`)
        if (data.item) props.onChange(data.item as RunRecord)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setHealBusy(false)
      }
    }

    return h(
      DrawerSection,
      { title: 'AI 失败归因与副本自愈' },
      h(
        'div',
        { className: 'tp-analysis-actions', style: { flexWrap: 'wrap' } },
        run.status !== 'passed'
          ? h(
              'button',
              { className: 'tp-btn tp-btn-primary', disabled: busy || healBusy, onClick: analyze },
              busy ? '分析中…' : analysis ? '重新分析' : '快速归因',
            )
          : null,
        run.status !== 'passed'
          ? h(
              'button',
              {
                className: 'tp-btn',
                disabled: busy || healBusy,
                onClick: () => {
                  void triggerSelfHeal()
                },
                title: isApiHealTarget
                  ? 'AI 分析失败证据、生成断言/请求修复方案并真实复跑验证（受自愈上限 N 次约束）'
                  : '旧版规则自愈副本（Web/App 未真实复跑，受自愈上限 N 次约束）',
                'data-testid': 'self-heal-trigger-btn',
              },
              healBusy
                ? isApiHealTarget
                  ? 'AI 自愈真实复跑中…'
                  : '生成自愈副本中…'
                : isApiHealTarget
                  ? 'AI 自愈（真实复跑）'
                  : '发起副本自愈',
            )
          : null,
        activeVerifyRunId
          ? h(
              'button',
              {
                className: 'tp-btn tp-btn-primary',
                disabled: healBusy,
                onClick: () => {
                  void applySelfHeal()
                },
                title: 'L3 人工确认自愈副本生效为新版本，并将验证记录转为首条自愈验证正式运行',
                'data-testid': 'self-heal-apply-btn',
              },
              healBusy ? '确认生效中…' : 'L3 确认生效（转自愈验证）',
            )
          : null,
        run.selfHealVerified && !run.selfHealRolledBack
          ? h(
              'button',
              {
                className: 'tp-btn tp-btn-danger',
                'data-testid': 'self-heal-rollback-btn',
                disabled: healBusy,
                onClick: () => {
                  void rollbackSelfHeal()
                },
                title: '恢复自愈生效前保留的历史版本快照',
              },
              healBusy ? '回退中…' : '一键回退旧版',
            )
          : run.selfHealRolledBack
            ? h(
                'span',
                { className: 'tp-pill tp-pill-gray', 'data-testid': 'self-heal-rolled-back-badge' },
                '已回退旧版',
              )
            : null,
        h(
          'button',
          {
            className: 'tp-btn',
            disabled: busy || healBusy,
            onClick: () => {
              setError(null)
              void startTestModeAiTask(buildFailureTriageAiTask(run)).catch((err: unknown) =>
                setError(toErrorMessage(err)),
              )
            },
            title: '新开测试模式会话并发送本次失败上下文，AI 进行排查',
          },
          '在测试模式排查',
        ),
        h('span', { className: 'tp-hint' }, '只读执行证据，不改动用例与断言；副本自愈不覆盖已确认原版'),
      ),
      healNotice ? h('div', { className: 'tp-success tp-mt-2' }, healNotice) : null,
      h(ErrorBanner, { error }),
      run.selfHealStatus || run.selfHealSummary || run.selfHealReason || run.selfHealPatchDescription
        ? h(
            'div',
            { className: 'tp-analysis-block', 'data-testid': 'self-heal-result' },
            h('h5', null, 'AI 自愈核查结果'),
            h(
              'div',
              { className: 'tp-row tp-gap-2 tp-flex-wrap' },
              run.selfHealStatus
                ? h(
                    'span',
                    {
                      className: `tp-pill ${
                        run.selfHealStatus === 'passed'
                          ? 'tp-pill-success'
                          : run.selfHealStatus === 'failed'
                            ? 'tp-pill-danger'
                            : 'tp-pill-warning'
                      }`,
                    },
                    healStatusLabel[run.selfHealStatus] ?? run.selfHealStatus,
                  )
                : null,
              run.selfHealClassification
                ? h(
                    'span',
                    { className: 'tp-pill tp-pill-gray' },
                    healClassLabel[run.selfHealClassification] ?? run.selfHealClassification,
                  )
                : null,
              run.selfHealLastVerifyRunId
                ? h('span', { className: 'tp-hint' }, `验证运行 ${run.selfHealLastVerifyRunId}`)
                : null,
              run.selfHealModel ? h('span', { className: 'tp-hint' }, `模型 ${run.selfHealModel}`) : null,
            ),
            run.selfHealSummary ? h('div', { className: 'tp-analysis-muted' }, `摘要：${run.selfHealSummary}`) : null,
            run.selfHealPatchDescription
              ? h('div', { className: 'tp-analysis-muted' }, `修复方案：${run.selfHealPatchDescription}`)
              : null,
            run.selfHealReason
              ? h('div', { className: 'tp-analysis-muted' }, `结论/原因：${run.selfHealReason}`)
              : null,
            run.selfHealVerified
              ? h(
                  'div',
                  { className: 'tp-analysis-muted' },
                  `已于 ${run.selfHealAppliedAt ?? '—'} 由人工确认生效，原版快照已留存，可一键回退。`,
                )
              : null,
          )
        : null,
      analysis
        ? h(AnalysisPanel, { analysis })
        : h('div', { className: 'tp-analysis-muted' }, '尚未分析：可让 AI 基于本次执行证据给出失败归因。'),
    )
  }

  /** 运行报告导出区：按格式请求 host 生成报告并下载，不依赖宿主文件系统。 */
  function ReportExportSection({ run }: { run: BaseRunRecord }): JSX.Element {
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
          downloadFile(
            String(data.filename ?? `${run.id}.pdf`),
            new Blob([bytes], { type: 'application/pdf' }),
            'application/pdf',
          )
        } else {
          downloadFile(
            String(data.filename ?? `${run.id}.${format}`),
            String(data.content ?? ''),
            String(data.contentType ?? 'text/plain'),
          )
        }
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(null)
      }
    }
    return h(
      DrawerSection,
      { title: '导出报告' },
      h(
        'div',
        { className: 'tp-row tp-gap-2 tp-flex-wrap' },
        formats.map((item) =>
          h(
            'button',
            { key: item.value, className: 'tp-btn', disabled: busy !== null, onClick: () => exportAs(item.value) },
            busy === item.value ? '生成中…' : item.label,
          ),
        ),
      ),
      h(
        'div',
        { className: 'tp-hint' },
        run.kind === 'web'
          ? '报告包含执行步骤、失败原因、截图与 trace 证据；PDF 由宿主用系统 Chrome 渲染（需本机安装 Google Chrome）。'
          : '报告包含请求/响应、断言明细、执行步骤与 AI 归因；PDF 由宿主用系统 Chrome 渲染（需本机安装 Google Chrome）。',
      ),
      h(ErrorBanner, { error }),
    )
  }

  return { AnalysisPanel, AnalysisSection, ReportExportSection }
}
