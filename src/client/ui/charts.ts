/** 跨模块统计与趋势图表组件（StatCard / RunTrendPanel / ResultDonutPanel）。 */
import type React from 'react'
import { formatPercent } from '../../shared/utils.js'

export interface TrendDay {
  key: string
  label: string
  passed: number
  failed: number
}

export const dayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** 最近 N 天（含今天，默认 7）按 startedAt 日期分组的回放次数。 */
export function buildWeekTrend(items: Array<{ startedAt: string; status: string }>, spanDays = 7): TrendDay[] {
  const days: TrendDay[] = []
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  for (let offset = spanDays - 1; offset >= 0; offset -= 1) {
    const date = new Date(today)
    date.setDate(today.getDate() - offset)
    const key = dayKey(date)
    days.push({ key, label: key.slice(5), passed: 0, failed: 0 })
  }
  for (const item of items) {
    const date = new Date(item.startedAt)
    if (Number.isNaN(date.getTime())) continue
    const bucket = days.find((day) => day.key === dayKey(date))
    if (!bucket) continue
    if (item.status === 'passed') bucket.passed += 1
    else if (item.status === 'failed' || item.status === 'error') bucket.failed += 1
  }
  return days
}

export function createChartComponents(deps: {
  h: typeof React.createElement
  Skeleton: (props: { rows?: number; label?: string }) => JSX.Element
  Empty: (props: { text: string; hint?: string; action?: React.ReactNode }) => JSX.Element
}) {
  const { h, Skeleton, Empty } = deps

  function StatCard(props: {
    label: string
    value: string | number
    hint?: string
    accent?: 'brand' | 'success' | 'warning' | 'danger' | 'info'
  }): JSX.Element {
    const cls = props.accent ? `tp-card tp-card-accent-${props.accent}` : 'tp-card'
    return h(
      'div',
      { className: cls },
      h('h3', null, props.label),
      h('div', { className: 'tp-num' }, props.value),
      props.hint ? h('div', { className: 'tp-hint' }, props.hint) : null,
    )
  }

  function RunTrendPanel(props: {
    title: string
    days: TrendDay[]
    loading: boolean
    emptyText: string
    spanDays: number
  }): JSX.Element {
    const { days, loading } = props
    const trendTotal = days.reduce((sum, day) => sum + day.passed + day.failed, 0)
    const trendMax = Math.max(1, ...days.map((day) => day.passed + day.failed))
    return h(
      'div',
      { className: 'tp-panel' },
      h('div', { className: 'tp-panel-head' }, h('h3', null, props.title)),
      loading
        ? h(Skeleton, { rows: 4, label: '加载中…' })
        : trendTotal === 0
          ? h(Empty, { text: props.emptyText })
          : h(
              'div',
              { className: 'tp-chart-body' },
              h(
                'div',
                { className: 'tp-legend' },
                h(
                  'span',
                  { className: 'tp-legend-item' },
                  h('span', { className: 'tp-legend-dot tp-legend-dot-pass' }),
                  `通过 ${days.reduce((sum, day) => sum + day.passed, 0)}`,
                ),
                h(
                  'span',
                  { className: 'tp-legend-item' },
                  h('span', { className: 'tp-legend-dot tp-legend-dot-fail' }),
                  `失败 ${days.reduce((sum, day) => sum + day.failed, 0)}`,
                ),
              ),
              h(
                'div',
                { className: 'tp-bars' },
                days.map((day) => {
                  const total = day.passed + day.failed
                  const stackPx = total > 0 ? Math.max(4, Math.round((total / trendMax) * 130)) : 0
                  const passPx = total > 0 ? Math.round((day.passed / total) * stackPx) : 0
                  const failPx = Math.max(0, stackPx - passPx)
                  return h(
                    'div',
                    {
                      key: day.key,
                      className: 'tp-bar-col',
                      title: `${day.key}：通过 ${day.passed}，失败 ${day.failed}`,
                    },
                    h('div', { className: 'tp-bar-total' }, total > 0 ? String(total) : ''),
                    h(
                      'div',
                      { className: 'tp-bar-track' },
                      total > 0
                        ? h(
                            'div',
                            { className: 'tp-bar-stack', style: { height: stackPx } },
                            passPx > 0 ? h('div', { className: 'tp-bar-pass', style: { height: passPx } }) : null,
                            failPx > 0 ? h('div', { className: 'tp-bar-fail', style: { height: failPx } }) : null,
                          )
                        : null,
                    ),
                    h('div', { className: 'tp-bar-label' }, day.label),
                  )
                }),
              ),
            ),
    )
  }

  /** 结果分布 donut：通过/失败占比，接口概览与 Web 概览共用。 */
  function ResultDonutPanel(props: {
    title: string
    total: number
    passed: number
    failed: number
    loading: boolean
    emptyText: string
    unitLabel?: string
  }): JSX.Element {
    const { total, passed, failed } = props
    const passRatio = total > 0 ? passed / total : 0
    const failRatio = total > 0 ? failed / total : 0
    const donutRadius = 44
    const donutCircumference = 2 * Math.PI * donutRadius
    return h(
      'div',
      { className: 'tp-panel' },
      h('div', { className: 'tp-panel-head' }, h('h3', null, props.title)),
      props.loading
        ? h(Skeleton, { rows: 3, label: '加载中…' })
        : total === 0
          ? h(Empty, { text: props.emptyText })
          : h(
              'div',
              { className: 'tp-donut-body' },
              h(
                'svg',
                { width: 132, height: 132, viewBox: '0 0 132 132', role: 'img', 'aria-label': props.title },
                h('circle', {
                  cx: 66,
                  cy: 66,
                  r: donutRadius,
                  fill: 'none',
                  stroke: 'var(--tp-bg-table-head)',
                  strokeWidth: 14,
                }),
                failed > 0
                  ? h('circle', {
                      cx: 66,
                      cy: 66,
                      r: donutRadius,
                      fill: 'none',
                      stroke: 'var(--tp-chart-fail)',
                      strokeWidth: 13,
                      strokeLinecap: 'round',
                      strokeDasharray: `${donutCircumference * failRatio} ${donutCircumference}`,
                      transform: 'rotate(-90 66 66)',
                    })
                  : null,
                passed > 0
                  ? h('circle', {
                      cx: 66,
                      cy: 66,
                      r: donutRadius,
                      fill: 'none',
                      stroke: 'var(--tp-chart-pass)',
                      strokeWidth: 13,
                      strokeLinecap: 'round',
                      strokeDasharray: `${donutCircumference * passRatio} ${donutCircumference}`,
                      transform: 'rotate(-90 66 66)',
                    })
                  : null,
                h(
                  'text',
                  {
                    x: 66,
                    y: 64,
                    textAnchor: 'middle',
                    fontSize: 'var(--tp-fs-lg)',
                    fontWeight: 600,
                    fill: 'var(--tp-text-primary)',
                  },
                  String(total),
                ),
                h(
                  'text',
                  { x: 66, y: 82, textAnchor: 'middle', fontSize: 'var(--tp-fs-sm)', fill: 'var(--tp-text-secondary)' },
                  props.unitLabel ?? '已完成回放',
                ),
              ),
              h(
                'div',
                { className: 'tp-donut-legend' },
                h(
                  'span',
                  { className: 'tp-legend-item' },
                  h('span', { className: 'tp-legend-dot tp-legend-dot-pass' }),
                  `通过 ${passed}`,
                ),
                h(
                  'span',
                  { className: 'tp-legend-item' },
                  h('span', { className: 'tp-legend-dot tp-legend-dot-fail' }),
                  `失败 ${failed}`,
                ),
                h('div', { className: 'tp-hint' }, `通过率 ${formatPercent(total > 0 ? passRatio : null)}`),
              ),
            ),
    )
  }

  return { StatCard, RunTrendPanel, ResultDonutPanel }
}
