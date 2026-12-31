/**
 * 接口文档载体解析（A4）：把 JSON/YAML/Markdown/文本/Word/PDF 统一读出纯文本，
 * 并从非标文档中提取内嵌的 OpenAPI / Postman / cURL 契约片段。
 *
 * 不引入第三方依赖：PDF/DOCX 复用已有 extractPdfText / extractDocxText；
 * 非标自由文档的逐条接口整理仍交给「解析并进入 AI 对话」的 test-mode 技能完成。
 */
import { basename } from 'node:path'
import { HttpError } from './core/http.js'
import { extractDocxText, isDocxFileName } from './docx.js'
import { extractPdfText, isPdfFileName, PdfError } from './pdf.js'
import { parseOpenApi } from './openapi.js'
import { isPostmanCollection, parsePostmanCollection } from './postman.js'
import { parseCurlImport } from './curl.js'
import { isCurlCommand } from '../shared/curl.js'
import { toErrorMessage } from '../shared/utils.js'

export const INTERFACE_DOC_MAX_CHARS = 1_500_000

export type InterfaceDocFormat = 'markdown' | 'text' | 'pdf' | 'docx'
export type ContractDocumentKind = 'openapi' | 'postman' | 'curl'

export interface ExtractedInterfaceDocument {
  fileName: string
  format: InterfaceDocFormat
  text: string
}

export interface EmbeddedContractDocument {
  kind: ContractDocumentKind
  content: string
}

export function interfaceDocFormatOf(fileName: string): InterfaceDocFormat | 'doc' {
  const lower = fileName.trim().toLowerCase()
  if (lower.endsWith('.pdf') || isPdfFileName(fileName)) return 'pdf'
  if (lower.endsWith('.docx') || isDocxFileName(fileName)) return 'docx'
  if (lower.endsWith('.doc')) return 'doc'
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown'
  return 'text'
}

/** 读取上传文件或本地路径的文档内容，统一转成规范化纯文本。 */
export function extractInterfaceDocument(buffer: Buffer, fileName: string): ExtractedInterfaceDocument {
  const safeName = basename(fileName.trim() || 'document.txt').slice(0, 200) || 'document.txt'
  const format = interfaceDocFormatOf(safeName)
  if (format === 'doc') {
    throw new HttpError(422, '不支持旧版 .doc 二进制格式，请另存为 .docx 或 Markdown/文本后重试')
  }
  let text: string
  if (format === 'pdf') {
    try {
      text = extractPdfText(buffer)
    } catch (error) {
      throw new HttpError(422, error instanceof PdfError ? error.message : `PDF 解析失败：${toErrorMessage(error)}`)
    }
  } else if (format === 'docx') {
    try {
      text = extractDocxText(buffer)
    } catch (error) {
      throw new HttpError(422, `Word 文档解析失败：${toErrorMessage(error)}`)
    }
  } else {
    text = buffer.toString('utf8')
    if (text.includes('\u0000')) throw new HttpError(422, `文件不是可读取的文本格式：${safeName}`)
  }
  const normalized = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim()
  if (!normalized) throw new HttpError(422, `文件内容为空：${safeName}`)
  if (normalized.length > INTERFACE_DOC_MAX_CHARS) {
    throw new HttpError(422, `文档内容超过 ${INTERFACE_DOC_MAX_CHARS} 字符上限，请拆分后重试`)
  }
  return { fileName: safeName, format, text: normalized }
}

function classifyContract(text: string, fileName: string): EmbeddedContractDocument | null {
  const trimmed = text.trim()
  if (trimmed.length < 2 || trimmed.length > INTERFACE_DOC_MAX_CHARS) return null
  if (isCurlCommand(trimmed)) {
    try {
      if (parseCurlImport(trimmed, { fileName }).interfaces.length > 0) return { kind: 'curl', content: trimmed }
    } catch {
      // 继续尝试其他契约格式
    }
  }
  if (isPostmanCollection(trimmed)) {
    try {
      if (parsePostmanCollection(trimmed, { fileName }).interfaces.length > 0) {
        return { kind: 'postman', content: trimmed }
      }
    } catch {
      // 继续尝试其他契约格式
    }
  }
  try {
    if (parseOpenApi(trimmed, { fileName }).interfaces.length > 0) return { kind: 'openapi', content: trimmed }
  } catch {
    // 不是有效的 OpenAPI 3 文档
  }
  return null
}

function jsonObjectCandidates(text: string): string[] {
  const out: string[] = []
  for (let start = text.indexOf('{'); start !== -1 && out.length < 40; start = text.indexOf('{', start + 1)) {
    let depth = 0
    let inString = false
    let escaped = false
    let end = -1
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
      } else if (ch === '"') {
        inString = true
      } else if (ch === '{') {
        depth += 1
      } else if (ch === '}') {
        depth -= 1
        if (depth === 0) {
          end = i + 1
          break
        }
      }
    }
    if (end === -1) continue
    if (end - start < 20) continue
    const slice = text.slice(start, end)
    const head = slice.slice(0, 4000)
    if (
      /"openapi"\s*:/.test(head) ||
      /"swagger"\s*:/.test(head) ||
      /"paths"\s*:/.test(slice) ||
      /"schema"\s*:/.test(head) ||
      /"_postman_id"/.test(head)
    ) {
      out.push(slice)
    }
    start = end - 1
  }
  return out
}

function yamlCandidates(text: string): string[] {
  const candidates: string[] = []
  const match = /^(?:openapi|swagger)\s*:\s*\S+/m.exec(text)
  if (!match) return candidates
  const tail = text.slice(match.index)
  candidates.push(tail)
  const heading = /\n#{1,6}\s/.exec(tail)
  if (heading && heading.index > 0) candidates.push(tail.slice(0, heading.index))
  const fence = /\n```/.exec(tail)
  if (fence && fence.index > 0) candidates.push(tail.slice(0, fence.index))
  return candidates
}

function curlCandidates(text: string): string[] {
  const lines = text.split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length && out.length < 20) {
    if (!/^\s*curl\s/i.test(lines[i])) {
      i += 1
      continue
    }
    const start = i
    i += 1
    while (i < lines.length) {
      const line = lines[i]
      if (line.trim() === '') break
      if (lines[i - 1].trimEnd().endsWith('\\')) {
        i += 1
        continue
      }
      if (/^\s+/.test(line)) {
        i += 1
        continue
      }
      break
    }
    const block = lines.slice(start, i).join('\n').trim()
    if (block) out.push(block)
  }
  return out
}

/** 从 Markdown/文本/PDF/Word 纯文本中提取第一段可解析的 OpenAPI / Postman / cURL 契约。 */
export function findEmbeddedContract(documentText: string, fileName = ''): EmbeddedContractDocument | null {
  const direct = classifyContract(documentText, fileName)
  if (direct) return direct
  const fenceRe = /```[^\n`]*\n([\s\S]*?)```/g
  let fence: RegExpExecArray | null
  while ((fence = fenceRe.exec(documentText))) {
    const found = classifyContract(fence[1], fileName)
    if (found) return found
  }
  for (const candidate of jsonObjectCandidates(documentText)) {
    const found = classifyContract(candidate, fileName)
    if (found) return found
  }
  for (const candidate of yamlCandidates(documentText)) {
    const found = classifyContract(candidate, fileName)
    if (found) return found
  }
  for (const candidate of curlCandidates(documentText)) {
    const found = classifyContract(candidate, fileName)
    if (found) return found
  }
  return null
}
