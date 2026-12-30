/**
 * dsh-testpilot 轻量 Markdown 渲染（纯 React 元素，不使用 dangerouslySetInnerHTML，天然规避 XSS）。
 * 支持：标题、段落、有序/无序列表、任务列表、引用、分隔线、围栏代码块、表格，
 * 以及行内 **加粗**、*斜体*、~~删除线~~、`代码`、[链接](https://…)。
 */
import type React from 'react'

type H = typeof React.createElement

const INLINE_RE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(~~[^~\n]+~~)|(\*[^*\s][^*\n]*\*)|(\[[^\]\n]+\]\((?:https?:\/\/|\/|#)[^)\s]*\))/g

/** 行内语法 → React 节点数组。 */
export function renderInlineMarkdown(h: H, text: string, keyPrefix = 'i'): React.ReactNode[] {
  const out: React.ReactNode[] = []
  let last = 0
  let n = 0
  for (const m of text.matchAll(INLINE_RE)) {
    const idx = m.index ?? 0
    if (idx > last) out.push(text.slice(last, idx))
    const token = m[0]
    const key = `${keyPrefix}${n++}`
    if (token.startsWith('`')) {
      out.push(h('code', { key, className: 'tp-md-code' }, token.slice(1, -1)))
    } else if (token.startsWith('**') || token.startsWith('__')) {
      out.push(h('strong', { key }, renderInlineMarkdown(h, token.slice(2, -2), `${key}-`)))
    } else if (token.startsWith('~~')) {
      out.push(h('del', { key }, token.slice(2, -2)))
    } else if (token.startsWith('*')) {
      out.push(h('em', { key }, token.slice(1, -1)))
    } else {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
      if (link) {
        const external = /^https?:\/\//.test(link[2]!)
        out.push(
          h(
            'a',
            {
              key,
              className: 'tp-md-link',
              href: link[2],
              ...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {}),
            },
            link[1],
          ),
        )
      } else {
        out.push(token)
      }
    }
    last = idx + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const isFence = (s: string): boolean => /^\s*(```|~~~)/.test(s)
const isHeading = (s: string): boolean => /^\s{0,3}#{1,6}\s+\S/.test(s)
const isUl = (s: string): boolean => /^\s*[-*+•]\s+/.test(s)
const isOl = (s: string): boolean => /^\s*\d+[.、)]\s+/.test(s)
const isQuote = (s: string): boolean => /^\s*>\s?/.test(s)
const isHr = (s: string): boolean => /^\s*([-*_])(\s*\1){2,}\s*$/.test(s)
const isTableSep = (s: string): boolean =>
  /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(s) && s.includes('-') && (s.includes('|') || false)
const splitRow = (s: string): string[] =>
  s
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())

/** 块级 Markdown → React 元素。 */
export function renderMarkdown(h: H, text: string, options?: { empty?: string; compact?: boolean }): JSX.Element {
  const raw = (text ?? '').replace(/\r\n?/g, '\n').trim()
  if (!raw) return h('div', { className: 'tp-hint' }, options?.empty ?? '内容为空')
  const lines = raw.split('\n')
  const nodes: React.ReactNode[] = []
  let i = 0
  let key = 0
  const nextKey = (): string => `b${key++}`
  while (i < lines.length) {
    const line = lines[i]!
    if (!line.trim()) {
      i += 1
      continue
    }
    if (isFence(line)) {
      const fence = line.trim().slice(0, 3)
      const lang = line.trim().slice(3).trim()
      const code: string[] = []
      i += 1
      while (i < lines.length && !lines[i]!.trim().startsWith(fence)) {
        code.push(lines[i]!)
        i += 1
      }
      i += 1
      nodes.push(
        h(
          'pre',
          { key: nextKey(), className: 'tp-code tp-md-pre', ...(lang ? { 'data-lang': lang } : {}) },
          code.join('\n'),
        ),
      )
      continue
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      const level = Math.min(heading[1]!.length, 4)
      nodes.push(
        h(
          `h${level + 2}`,
          { key: nextKey(), className: `tp-md-h tp-md-h${level}` },
          renderInlineMarkdown(h, heading[2]!, `h${key}-`),
        ),
      )
      i += 1
      continue
    }
    if (isHr(line)) {
      nodes.push(h('hr', { key: nextKey(), className: 'tp-md-hr' }))
      i += 1
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]!)) {
      const head = splitRow(line)
      const aligns = splitRow(lines[i + 1]!).map((c) =>
        c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left',
      )
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        rows.push(splitRow(lines[i]!))
        i += 1
      }
      const k = nextKey()
      nodes.push(
        h(
          'div',
          { key: k, className: 'tp-md-table-wrap tp-table-scroll' },
          h(
            'table',
            { className: 'tp-md-table' },
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                head.map((c, ci) =>
                  h(
                    'th',
                    { key: ci, style: { textAlign: aligns[ci] ?? 'left' } },
                    renderInlineMarkdown(h, c, `${k}h${ci}-`),
                  ),
                ),
              ),
            ),
            h(
              'tbody',
              null,
              rows.map((r, ri) =>
                h(
                  'tr',
                  { key: ri },
                  head.map((_, ci) =>
                    h(
                      'td',
                      { key: ci, style: { textAlign: aligns[ci] ?? 'left' } },
                      renderInlineMarkdown(h, r[ci] ?? '', `${k}r${ri}c${ci}-`),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      )
      continue
    }
    if (isQuote(line)) {
      const quote: string[] = []
      while (i < lines.length && isQuote(lines[i]!)) {
        quote.push(lines[i]!.replace(/^\s*>\s?/, ''))
        i += 1
      }
      nodes.push(
        h('blockquote', { key: nextKey(), className: 'tp-md-quote' }, renderMarkdown(h, quote.join('\n'), options)),
      )
      continue
    }
    if (isUl(line) || isOl(line)) {
      const ordered = isOl(line)
      const items: string[] = []
      while (i < lines.length && (ordered ? isOl(lines[i]!) : isUl(lines[i]!))) {
        items.push(lines[i]!.replace(ordered ? /^\s*\d+[.、)]\s+/ : /^\s*[-*+•]\s+/, ''))
        i += 1
        // 续行（缩进的非列表行）并入上一项
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]!) && !isUl(lines[i]!) && !isOl(lines[i]!)) {
          items[items.length - 1] += ` ${lines[i]!.trim()}`
          i += 1
        }
      }
      const k = nextKey()
      nodes.push(
        h(
          ordered ? 'ol' : 'ul',
          { key: k, className: 'tp-md-list' },
          items.map((item, ii) => {
            const task = item.match(/^\[([ xX])\]\s+(.*)$/)
            return h(
              'li',
              { key: ii, className: task ? 'tp-md-task' : undefined },
              task
                ? h('input', {
                    type: 'checkbox',
                    checked: task[1] !== ' ',
                    readOnly: true,
                    disabled: true,
                    'aria-hidden': true,
                  })
                : null,
              renderInlineMarkdown(h, task ? task[2]! : item, `${k}l${ii}-`),
            )
          }),
        ),
      )
      continue
    }
    const para: string[] = [line.trim()]
    i += 1
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !isFence(lines[i]!) &&
      !isHeading(lines[i]!) &&
      !isUl(lines[i]!) &&
      !isOl(lines[i]!) &&
      !isQuote(lines[i]!) &&
      !isHr(lines[i]!)
    ) {
      para.push(lines[i]!.trim())
      i += 1
    }
    const k = nextKey()
    const parts: React.ReactNode[] = []
    para.forEach((p, pi) => {
      if (pi > 0) parts.push(h('br', { key: `${k}br${pi}` }))
      parts.push(...renderInlineMarkdown(h, p, `${k}p${pi}-`))
    })
    nodes.push(h('p', { key: k, className: 'tp-md-p' }, parts))
  }
  return h('div', { className: `tp-md${options?.compact ? ' tp-md-compact' : ''}` }, nodes)
}

/** Markdown → 单行纯文本摘要（用于卡片/列表预览，避免把 `#`、`**` 等符号原样展示）。 */
export function markdownToPlainText(text: string): string {
  return (text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+•]\s+(\[[ xX]\]\s+)?/gm, '· ')
    .replace(/^\s*\|?\s*:?-{2,}:?[\s|:-]*$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\n{2,}/g, '\n')
    .trim()
}
