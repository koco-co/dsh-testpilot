/**
 * 零外部依赖的功能用例表格解析器：支持 RFC-4180 CSV 与 Markdown 管道表格。
 */

export interface ParsedCaseRow {
  rowIndex: number
  title: string
  priority: 'P0' | 'P1' | 'P2' | 'P3'
  kind: 'manual' | 'api' | 'web' | 'app'
  preconditions: string
  steps: string[]
  structuredSteps: Array<{ seq: number; action: string; expected: string }>
  tags: string[]
}

export interface CaseTableParseResult {
  format: 'csv' | 'markdown'
  headers: string[]
  rows: ParsedCaseRow[]
  warnings: string[]
}

const MAX_IMPORT_ROWS = 200

const normalizeHeaderKey = (raw: string): string => {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
  if (['title', 'name', 'casename', '标题', '用例标题', '用例名称', '名称'].includes(s)) return 'title'
  if (['priority', 'level', 'prio', '优先级', '级别'].includes(s)) return 'priority'
  if (['kind', 'type', '类型', '用例类型'].includes(s)) return 'kind'
  if (['preconditions', 'precondition', '前置条件', '前提'].includes(s)) return 'preconditions'
  if (['steps', 'step', 'action', 'actions', '步骤', '操作步骤', '测试步骤'].includes(s)) return 'steps'
  if (['expected', 'expect', 'expectedresult', 'result', '预期结果', '期望结果', '预期'].includes(s)) return 'expected'
  if (['tags', 'tag', 'label', 'labels', '标签'].includes(s)) return 'tags'
  return ''
}

const normalizePriority = (raw: string): 'P0' | 'P1' | 'P2' | 'P3' => {
  const s = raw.trim().toUpperCase()
  if (s === 'P0' || s === '0' || s === '高' || s === 'CRITICAL' || s === 'BLOCKER') return 'P0'
  if (s === 'P1' || s === '1' || s === 'HIGH') return 'P1'
  if (s === 'P3' || s === '3' || s === '低' || s === 'LOW') return 'P3'
  return 'P2'
}

const normalizeKind = (raw: string): 'manual' | 'api' | 'web' | 'app' => {
  const s = raw.trim().toLowerCase()
  if (s === 'api' || s === '接口') return 'api'
  if (s === 'web' || s === '前端' || s === '页面') return 'web'
  if (s === 'app' || s === '移动' || s === '移动端') return 'app'
  return 'manual'
}

/** 解析 RFC-4180 CSV 文本为二维字符串数组。 */
export function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1
      row.push(field)
      field = ''
      if (row.some((cell) => cell.trim() !== '')) rows.push(row)
      row = []
    } else {
      field += ch
    }
  }
  row.push(field)
  if (row.some((cell) => cell.trim() !== '')) rows.push(row)
  return rows
}

/** 解析 Markdown 管道表格为二维字符串数组。 */
export function parseMarkdownTableMatrix(text: string): string[][] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes('|'))
  const rows: string[][] = []
  for (const line of lines) {
    const stripped = line.replace(/^\|/, '').replace(/\|$/, '')
    const cells = stripped.split('|').map((c) => c.trim())
    // 跳过分隔线行 | --- | :---: |
    if (cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c))) continue
    if (cells.some((c) => c !== '')) rows.push(cells)
  }
  return rows
}

const splitMultiLine = (raw: string): string[] =>
  raw
    .split(/\r?\n|[;；]/)
    .map((s) => s.replace(/^\d+[.、)\]]\s*/, '').trim())
    .filter(Boolean)

/** 自动检测或按指定格式解析用例表格。 */
export function parseCaseTable(text: string, format: 'auto' | 'csv' | 'markdown' = 'auto'): CaseTableParseResult {
  const trimmed = text.trim()
  const detected: 'csv' | 'markdown' =
    format !== 'auto'
      ? format
      : trimmed
            .split(/\r?\n/)
            .slice(0, 3)
            .some((l) => l.includes('|') && l.trim().startsWith('|'))
        ? 'markdown'
        : 'csv'

  const matrix = detected === 'markdown' ? parseMarkdownTableMatrix(trimmed) : parseCsvMatrix(trimmed)
  const warnings: string[] = []
  if (matrix.length < 2) {
    return {
      format: detected,
      headers: matrix[0] ?? [],
      rows: [],
      warnings: ['表格至少需要包含 1 行表头与 1 行数据。'],
    }
  }

  const headers = matrix[0].map((h) => h.trim())
  const colIndex: Record<string, number> = {}
  headers.forEach((h, idx) => {
    const key = normalizeHeaderKey(h)
    if (key && colIndex[key] === undefined) colIndex[key] = idx
  })
  if (colIndex.title === undefined) {
    colIndex.title = 0
    warnings.push(`未识别到「标题 / title」列，已默认使用第 1 列「${headers[0] || '列1'}」作为用例标题。`)
  }

  const rows: ParsedCaseRow[] = []
  const dataRows = matrix.slice(1)
  if (dataRows.length > MAX_IMPORT_ROWS) {
    warnings.push(`单次最多导入 ${MAX_IMPORT_ROWS} 条，超出部分（${dataRows.length - MAX_IMPORT_ROWS} 行）已截断。`)
  }

  for (let i = 0; i < Math.min(dataRows.length, MAX_IMPORT_ROWS); i += 1) {
    const cells = dataRows[i]
    const get = (k: string): string => (colIndex[k] !== undefined ? (cells[colIndex[k]] ?? '').trim() : '')
    const title = get('title').slice(0, 200)
    if (!title) {
      warnings.push(`第 ${i + 2} 行缺少标题，已跳过。`)
      continue
    }
    const priority = normalizePriority(get('priority'))
    const kind = normalizeKind(get('kind'))
    const preconditions = get('preconditions').slice(0, 2000)
    const stepItems = splitMultiLine(get('steps')).slice(0, 30)
    const expectedItems = splitMultiLine(get('expected')).slice(0, 30)
    const structuredSteps: Array<{ seq: number; action: string; expected: string }> = []
    const steps: string[] = []
    if (stepItems.length > 0) {
      for (let s = 0; s < stepItems.length; s += 1) {
        const action = stepItems[s]
        const exp =
          expectedItems[s] ?? (s === stepItems.length - 1 && expectedItems.length === 1 ? expectedItems[0] : '')
        structuredSteps.push({ seq: s + 1, action, expected: exp })
        steps.push(exp ? `${action} → 预期：${exp}` : action)
      }
    } else if (expectedItems.length > 0) {
      structuredSteps.push({ seq: 1, action: '执行主流程校验', expected: expectedItems.join('；') })
      steps.push(`执行主流程校验 → 预期：${expectedItems.join('；')}`)
    }
    const tags = get('tags')
      .split(/[,，/、]/)
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 10)
    rows.push({
      rowIndex: i + 2,
      title,
      priority,
      kind,
      preconditions,
      steps,
      structuredSteps,
      tags,
    })
  }

  return { format: detected, headers, rows, warnings }
}
