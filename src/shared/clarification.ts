/**
 * 待澄清事项结构化内容解析与格式化（前后端共享，兼容历史纯文本 detail）。
 */

export interface ClarificationOption {
  label: string
  description?: string
  recommended?: boolean
}

export interface ClarificationContentLike {
  title?: string
  detail?: string
  background?: string
  impact?: string
  options?: ClarificationOption[]
  selectedOption?: string | null
  answer?: string
}

export interface ParsedClarificationContent {
  background: string
  impact: string
  options: ClarificationOption[]
  freeDetail: string
}

const REC_PATTERN = /[（(]\s*(?:推荐|建议优先|默认推荐|recommended)\s*[）)]/i

function cleanOptionText(raw: string): ClarificationOption | null {
  let text = raw.trim()
  if (!text) return null
  // 去掉行首项目符号或序号（如 "A."、"A、"、"1."、"-"、"•"、"方案A："）
  text = text.replace(/^(?:[-*•·]\s*|(?:方案\s*)?[A-Za-z0-9]{1,2}[.、)）:：]\s*)/, '').trim()
  if (!text) return null
  const recommended = REC_PATTERN.test(text)
  text = text.replace(REC_PATTERN, '').trim()
  // 支持「方案标题：详细说明」或「方案标题 — 详细说明」拆分
  const splitMatch = text.match(/^([^：:—–]{2,48})(?:[：:]|\s+[—–-]\s+)(.+)$/)
  if (splitMatch && splitMatch[2].trim().length > 0) {
    return {
      label: splitMatch[1].trim(),
      description: splitMatch[2].trim(),
      ...(recommended ? { recommended: true } : {}),
    }
  }
  return {
    label: text,
    ...(recommended ? { recommended: true } : {}),
  }
}

function parseOptionLines(raw: string): ClarificationOption[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  // 若单行内用 `/`、`；`、`;` 或 `A. ... B. ...` 分隔多个选项，尝试拆分
  let candidates: string[]
  if (lines.length === 1) {
    const single = lines[0]
    if (/(?:^|\s)[A-E][.、)）]/.test(single)) {
      candidates = single
        .split(/(?=(?:^|\s)[A-E][.、)）])/)
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (/(?:^|\s)[1-6][.、)）]/.test(single)) {
      candidates = single
        .split(/(?=(?:^|\s)[1-6][.、)）])/)
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (/[；;]/.test(single)) {
      candidates = single
        .split(/[；;]/)
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (
      /\s*\/\s*/.test(single) &&
      single.split(/\s*\/\s*/).length >= 2 &&
      single.split(/\s*\/\s*/).length <= 6
    ) {
      candidates = single
        .split(/\s*\/\s*/)
        .map((s) => s.trim())
        .filter(Boolean)
    } else {
      candidates = [single]
    }
  } else {
    candidates = lines
  }

  const parsed: ClarificationOption[] = []
  const seen = new Set<string>()
  for (const part of candidates) {
    const opt = cleanOptionText(part)
    if (!opt || seen.has(opt.label)) continue
    seen.add(opt.label)
    parsed.push(opt)
    if (parsed.length >= 10) break
  }
  return parsed
}

/**
 * 将待澄清条目的结构化字段或历史纯文本 detail 统一解析为清晰的四个分区：
 * 背景（为什么问）、影响范围、候选方案列表、以及未归类的补充文本。
 */
export function parseClarificationContent(item: ClarificationContentLike): ParsedClarificationContent {
  const directBg = (item.background ?? '').trim()
  const directImpact = (item.impact ?? '').trim()
  const directOptions = Array.isArray(item.options)
    ? item.options
        .map((opt) => ({
          label: String(opt.label ?? '').trim(),
          description: opt.description ? String(opt.description).trim() : undefined,
          recommended: opt.recommended === true ? true : undefined,
        }))
        .filter((opt) => opt.label.length > 0)
    : []

  const detail = (item.detail ?? '').trim()
  if (directBg || directImpact || directOptions.length > 0) {
    return {
      background: directBg,
      impact: directImpact,
      options: directOptions,
      freeDetail: detail,
    }
  }

  if (!detail) {
    return { background: '', impact: '', options: [], freeDetail: '' }
  }

  // 尝试从历史纯文本 detail 中识别「为什么问 / 影响哪个模块 / 可选答案」等常见标题段落
  type SectionKey = 'background' | 'impact' | 'options' | 'free'
  const buckets: Record<SectionKey, string[]> = { background: [], impact: [], options: [], free: [] }
  let current: SectionKey = 'free'

  const headerMatchers: Array<{ key: SectionKey; re: RegExp }> = [
    {
      key: 'background',
      re: /^(?:[-*•#>\s]*)(?:【|\[|\*\*)?(?:为什么问|问题背景|背景说明|原因|背景)(?:】|\]|\*\*)?\s*[：:]\s*(.*)$/,
    },
    {
      key: 'impact',
      re: /^(?:[-*•#>\s]*)(?:【|\[|\*\*)?(?:影响哪个模块|影响范围|影响模块|涉及模块|影响)(?:】|\]|\*\*)?\s*[：:]\s*(.*)$/,
    },
    {
      key: 'options',
      re: /^(?:[-*•#>\s]*)(?:【|\[|\*\*)?(?:可选答案|候选方案|可选方案|建议方案|选项)(?:】|\]|\*\*)?\s*[：:]\s*(.*)$/,
    },
  ]

  // 先处理单行内以「；」或「|」分隔多个标签的旧格式（如 "为什么问：xxx；影响模块：yyy；可选答案：A / B"）
  const normalizedLines = detail
    .replace(
      /\s*[；;]\s*(?=(?:为什么问|问题背景|背景说明|影响哪个模块|影响范围|影响模块|可选答案|候选方案|可选方案)\s*[：:])/g,
      '\n',
    )
    .replace(
      /\s*\|\s*(?=(?:为什么问|问题背景|背景说明|影响哪个模块|影响范围|影响模块|可选答案|候选方案|可选方案)\s*[：:])/g,
      '\n',
    )
    .split(/\r?\n/)

  let matchedAnyHeader = false
  for (const rawLine of normalizedLines) {
    const line = rawLine.trim()
    if (!line) continue
    let matched = false
    for (const matcher of headerMatchers) {
      const m = line.match(matcher.re)
      if (m) {
        current = matcher.key
        matchedAnyHeader = true
        if (m[1]?.trim()) buckets[current].push(m[1].trim())
        matched = true
        break
      }
    }
    if (!matched) {
      buckets[current].push(line)
    }
  }

  if (!matchedAnyHeader) {
    return { background: '', impact: '', options: [], freeDetail: detail }
  }

  const parsedOptions = parseOptionLines(buckets.options.join('\n'))
  return {
    background: buckets.background.join('\n').trim(),
    impact: buckets.impact.join('\n').trim(),
    options: parsedOptions,
    freeDetail: buckets.free.join('\n').trim(),
  }
}

/** 生成用于表格单行展示的已确认结论摘要。 */
export function formatClarificationAnswerSummary(
  item: Pick<ClarificationContentLike, 'selectedOption' | 'answer'>,
): string {
  const opt = (item.selectedOption ?? '').trim()
  const ans = (item.answer ?? '').trim()
  if (opt && ans && ans !== opt) return `${opt}（${ans}）`
  return opt || ans
}
