/**
 * 结果回流摘要组件（#120 / #121 共用）。
 *
 * 二次确认/批量导入/AI 生成结束后，用同一套「标题（含 InfoTip） + 指标（可点击过滤/跳转） + 说明 + 操作」结构回流结果，
 * 避免每个入口各写一套提示语与排版。
 */
import type React from 'react'
import type { ClientKit } from './kit.js'
import { toErrorMessage } from '../shared/utils.js'

export interface SummaryMetric {
  label: string
  value: number | string
  hint?: string
  tone?: 'good' | 'warn' | 'bad' | 'muted'
  badge?: string
  active?: boolean
  disabled?: boolean
  onClick?: () => void
  title?: string
}

export interface SummaryCardProps {
  title: string
  subtitle?: string | null
  tooltip?: string | null
  metrics: SummaryMetric[]
  notes?: string[]
  tone?: 'good' | 'warn' | 'info'
  actions?: React.ReactNode
  onClose?: () => void
}

export function createSummarySection(kit: ClientKit) {
  const { h, InfoTip } = kit

  /** 摘要卡：支持标题旁 InfoTip 与可点击指标卡（高亮当前筛选态）。 */
  function SummaryCard(props: SummaryCardProps): JSX.Element {
    const { title, subtitle, tooltip, metrics, notes, tone = 'info', actions, onClose } = props
    return h(
      'div',
      { className: `tp-summary tp-summary-${tone}`, role: 'status' },
      h(
        'div',
        { className: 'tp-summary-head' },
        h(
          'div',
          { className: 'tp-summary-heading' },
          h('div', { className: 'tp-summary-title' }, title, tooltip ? h(InfoTip, { text: tooltip }) : null),
          subtitle ? h('div', { className: 'tp-summary-sub' }, subtitle) : null,
        ),
        onClose ? h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: onClose }, '关闭') : null,
      ),
      metrics.length > 0
        ? h(
            'div',
            { className: 'tp-summary-metrics' },
            metrics.map((metric) => {
              const cls = `tp-summary-metric${metric.tone ? ` tp-summary-metric-${metric.tone}` : ''}${metric.active ? ' tp-summary-metric-active' : ''}`
              const body = [
                h(
                  'div',
                  { key: 'val', className: 'tp-summary-metric-value-row' },
                  h('span', { className: 'tp-summary-metric-value' }, String(metric.value)),
                  metric.badge ? h('span', { className: 'tp-summary-metric-badge' }, metric.badge) : null,
                ),
                h('div', { key: 'label', className: 'tp-summary-metric-label' }, metric.label),
                metric.hint ? h('div', { key: 'hint', className: 'tp-summary-metric-hint' }, metric.hint) : null,
              ]
              if (metric.onClick) {
                return h(
                  'button',
                  {
                    key: metric.label,
                    type: 'button',
                    className: cls,
                    onClick: metric.onClick,
                    disabled: metric.disabled,
                    'aria-pressed': metric.active ? true : undefined,
                    title: metric.title,
                  },
                  body,
                )
              }
              return h('div', { key: metric.label, className: cls, title: metric.title }, body)
            }),
          )
        : null,
      notes && notes.length > 0
        ? h(
            'ul',
            { className: 'tp-summary-notes' },
            notes.map((note, index) => h('li', { key: `${index}-${note}` }, note)),
          )
        : null,
      actions ? h('div', { className: 'tp-summary-actions' }, actions) : null,
    )
  }

  /** 历史条目：抽屉里逐条回看时复用同一套指标排版（更紧凑）。 */
  function SummaryRow(props: {
    title: string
    meta?: string | null
    metrics: SummaryMetric[]
    extra?: React.ReactNode
  }): JSX.Element {
    const { title, meta, metrics, extra } = props
    return h(
      'div',
      { className: 'tp-summary-row' },
      h(
        'div',
        { className: 'tp-summary-row-head' },
        h('div', { className: 'tp-summary-row-title' }, title),
        meta ? h('div', { className: 'tp-hint' }, meta) : null,
      ),
      h(
        'div',
        { className: 'tp-summary-metrics tp-summary-metrics-compact' },
        metrics.map((metric) =>
          h(
            'div',
            { key: metric.label, className: 'tp-summary-metric' },
            h('div', { className: 'tp-summary-metric-value' }, String(metric.value)),
            h('div', { className: 'tp-summary-metric-label' }, metric.label),
          ),
        ),
      ),
      extra ?? null,
    )
  }

  return { SummaryCard, SummaryRow }
}

/** 生成维度的键与文案，供三个功能测试页面复用同一条横幅。 */
export type GenerationKind = 'rule' | 'point' | 'clarification'

export type GenerationFilterMode = 'all' | 'pending' | 'confirmed'

export interface GenerationFilterState {
  ids: string[]
  mode: GenerationFilterMode
}

export interface GenerationBannerProps {
  kind: GenerationKind
  /** 当前列表已激活的本轮过滤态（用于高亮对应指标卡）。 */
  activeFilter?: GenerationFilterState | null
  /** 精确按本轮生成 ID 过滤；传 null 表示清除过滤。 */
  onFilter?: (filter: GenerationFilterState | null) => void
  /** 点击「查看待确认」时的兜底回调（未提供 onFilter 时使用）。 */
  onShowDrafts: () => void
  /** 批量确认成功后由页面刷新自己的列表。 */
  onConfirmed?: () => void
}

interface GenerationPayload {
  record: {
    id: string
    sessionId: string
    createdAt: string
    ruleIds: string[]
    pointIds: string[]
    clarificationIds: string[]
  } | null
  pending: { rules: number; points: number; clarifications: number } | null
  total: number
}

export const GENERATION_META: Record<
  GenerationKind,
  {
    label: string
    pageId: string
    action: string
    idsKey: 'ruleIds' | 'pointIds' | 'clarificationIds'
    pendingKey: 'rules' | 'points' | 'clarifications'
  }
> = {
  rule: {
    label: '业务规则',
    pageId: 'business-rules',
    action: 'functional:filter-rules',
    idsKey: 'ruleIds',
    pendingKey: 'rules',
  },
  point: {
    label: '测试点',
    pageId: 'testpoints',
    action: 'functional:filter-testpoints',
    idsKey: 'pointIds',
    pendingKey: 'points',
  },
  clarification: {
    label: '待澄清',
    pageId: 'clarifications',
    action: 'functional:filter-clarifications',
    idsKey: 'clarificationIds',
    pendingKey: 'clarifications',
  },
}

const formatStamp = (iso: string): string => {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/**
 * 生成结果横幅（#121 / #310）：读取最近一次 AI 生成记录，统一展示
 * 「本轮新增 / 待确认 / 已确认」与同批次关联产出卡，支持精确按本轮 ID 过滤与跨页跳转过滤。
 */
export function createGenerationBanner(kit: ClientKit) {
  const { h, useState, useLoad, call, requestPageAction } = kit
  const { SummaryCard } = createSummarySection(kit)

  function GenerationBanner(props: GenerationBannerProps): JSX.Element | null {
    const { kind, activeFilter = null, onFilter, onShowDrafts, onConfirmed } = props
    const meta = GENERATION_META[kind]
    const [hidden, setHidden] = useState(false)
    const [version, setVersion] = useState(0)
    const [busy, setBusy] = useState(false)
    const [feedback, setFeedback] = useState<string | null>(null)
    const latest = useLoad<GenerationPayload>(() => call('/tp/api/generations/latest'), [version])
    const record = latest.data?.record ?? null
    const pending = latest.data?.pending ?? null
    if (!record || !pending || hidden) return null
    const ownIds = record[meta.idsKey]
    const own = ownIds.length
    if (own === 0) return null
    const pendingOfKind = pending[meta.pendingKey]
    const confirmed = Math.max(own - pendingOfKind, 0)

    const toggleFilter = (mode: GenerationFilterMode): void => {
      if (!onFilter) {
        if (mode === 'pending') onShowDrafts()
        return
      }
      if (activeFilter && activeFilter.mode === mode) {
        onFilter(null)
      } else {
        onFilter({ ids: ownIds, mode })
      }
    }

    const metrics: SummaryMetric[] = [
      {
        label: '本轮新增',
        value: own,
        active: activeFilter?.mode === 'all',
        onClick: () => toggleFilter('all'),
        title: '仅查看本轮新增记录（再次点击恢复全部）',
      },
      {
        label: '待确认',
        value: pendingOfKind,
        tone: pendingOfKind > 0 ? 'warn' : 'good',
        active: activeFilter?.mode === 'pending',
        disabled: pendingOfKind === 0 && activeFilter?.mode !== 'pending',
        onClick: () => toggleFilter('pending'),
        title: pendingOfKind > 0 ? '仅查看本轮待确认记录（再次点击恢复全部）' : '没有本轮待确认记录',
      },
      {
        label: '已确认',
        value: confirmed,
        tone: confirmed > 0 ? 'good' : 'muted',
        active: activeFilter?.mode === 'confirmed',
        disabled: confirmed === 0 && activeFilter?.mode !== 'confirmed',
        onClick: () => toggleFilter('confirmed'),
        title: confirmed > 0 ? '仅查看本轮已确认记录（再次点击恢复全部）' : '暂无本轮已确认记录',
      },
    ]

    for (const otherKind of ['rule', 'point', 'clarification'] as GenerationKind[]) {
      if (otherKind === kind) continue
      const otherMeta = GENERATION_META[otherKind]
      const otherIds = record[otherMeta.idsKey]
      if (otherIds.length === 0) continue
      const otherPending = pending[otherMeta.pendingKey]
      metrics.push({
        label: otherMeta.label,
        value: otherIds.length,
        tone: otherPending > 0 ? 'warn' : 'muted',
        onClick: () => {
          requestPageAction('testsuite', otherMeta.pageId, otherMeta.action, {
            ids: otherIds,
            mode: otherPending > 0 ? 'pending' : 'all',
          } satisfies GenerationFilterState)
        },
        title: `跳转到「${otherMeta.label}」并仅查看本轮生成的 ${otherIds.length} 条记录`,
      })
    }

    /** #123：删除这条生成记录，已生成的资产保留，只移除横幅与摘要里的记录。 */
    const remove = async (): Promise<void> => {
      const ok = await kit.confirmDialog(
        `删除这条生成记录？本次生成的 ${own} 条${meta.label}会保留在列表中（草稿仍是草稿），只是不再显示「AI 本轮生成」横幅与摘要数字。`,
        { title: '删除生成记录', confirmLabel: '删除', danger: true },
      )
      if (!ok) return
      setBusy(true)
      setFeedback(null)
      try {
        await call(`/tp/api/generations/${encodeURIComponent(record.id)}`, { method: 'DELETE' })
        setVersion((value) => value + 1)
        onFilter?.(null)
        onConfirmed?.()
      } catch (err) {
        setFeedback(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const confirm = async (): Promise<void> => {
      setBusy(true)
      setFeedback(null)
      try {
        const result = (await call(`/tp/api/generations/${encodeURIComponent(record.id)}/confirm`, {
          method: 'POST',
          body: JSON.stringify({ kind }),
        })) as { updated: number; pending?: { rules: number; points: number; clarifications: number } }
        const remaining = result.pending ? result.pending[meta.pendingKey] : Math.max(pendingOfKind - result.updated, 0)
        setFeedback(
          result.updated > 0
            ? `已批量确认 ${result.updated} 条，剩余草稿 ${remaining} 条。`
            : '这些资产都已确认，无需重复操作。',
        )
        if (remaining === 0 && activeFilter?.mode === 'pending') onFilter?.(null)
        setVersion((value) => value + 1)
        onConfirmed?.()
      } catch (err) {
        setFeedback(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    return h(SummaryCard, {
      title: `AI 本轮生成 ${own} 条${meta.label}`,
      tooltip: `${formatStamp(record.createdAt)} · 来自测试模式会话；待确认前保持草稿，不会自动确认。点击指标卡可精确筛选本轮数据或跳转处理关联资产。`,
      tone: pendingOfKind > 0 ? 'warn' : 'good',
      metrics,
      notes: feedback ? [feedback] : [],
      actions: [
        h(
          'button',
          {
            key: 'show',
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            onClick: () => toggleFilter('pending'),
            disabled: pendingOfKind === 0 && activeFilter?.mode !== 'pending',
          },
          activeFilter?.mode === 'pending' ? '显示全部' : pendingOfKind === 0 ? '没有待确认' : '查看待确认',
        ),
        h(
          'button',
          {
            key: 'confirm',
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            onClick: confirm,
            disabled: busy || pendingOfKind === 0,
          },
          busy ? '确认中…' : `批量确认 ${pendingOfKind} 条`,
        ),
        h(
          'button',
          {
            key: 'delete',
            type: 'button',
            className: 'tp-btn tp-btn-sm tp-btn-danger',
            onClick: () => {
              void remove()
            },
            disabled: busy,
          },
          '删除记录',
        ),
        h(
          'button',
          { key: 'hide', type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setHidden(true) },
          '收起',
        ),
      ],
    })
  }

  return { GenerationBanner }
}
