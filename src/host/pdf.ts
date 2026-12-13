import { inflateRawSync, inflateSync } from 'node:zlib'

/**
 * 极简 PDF 文本层提取（v1.19 #103）：不引入第三方依赖。
 *
 * 做法：扫描所有 `stream ... endstream`，对 FlateDecode 流用 node:zlib 解压，
 * 再从内容流中提取 BT/ET 文本块内的字面量字符串 `(...)` 与十六进制字符串 `<...>`，
 * 结合 Tj / TJ / ' / " 文本操作符拼接为纯文本。
 *
 * 限制：不支持加密 PDF、扫描件（无文本层）、CID 字体未带 ToUnicode 的复杂文档；
 * 提取不到文字时抛出 PdfError，由调用方给出可操作的中文提示。
 */

const MAX_PDF_BYTES = 12 * 1024 * 1024
const MAX_STREAM_BYTES = 5 * 1024 * 1024
const MAX_TEXT_CHARS = 200_000

export class PdfError extends Error {}

export function isPdfFileName(fileName: string): boolean {
  return /\.pdf$/i.test(fileName.trim())
}

function decodeLiteral(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = raw[i + 1]
    if (next === undefined) break
    i += 1
    if (next === 'n') out += '\n'
    else if (next === 'r') out += '\r'
    else if (next === 't') out += '\t'
    else if (next === 'b') out += '\b'
    else if (next === 'f') out += '\f'
    else if (next === '(' || next === ')' || next === '\\') out += next
    else if (next === '\n') {
      /* 行继续 */
    } else if (/[0-7]/.test(next)) {
      let oct = next
      while (oct.length < 3 && /[0-7]/.test(raw[i + 1] ?? '')) {
        i += 1
        oct += raw[i]
      }
      out += String.fromCharCode(parseInt(oct, 8) & 0xff)
    } else out += next
  }
  return out
}

function decodeHex(raw: string): string {
  const clean = raw.replace(/[^0-9a-fA-F]/g, '')
  if (clean.length === 0) return ''
  const even = clean.length % 2 === 0 ? clean : `${clean}0`
  const buf = Buffer.from(even, 'hex')
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return buf.subarray(2).swap16().toString('utf16le')
  }
  return buf.toString('latin1')
}

/** 从单个内容流中提取文本（按 BT/ET、Td/TD/T* 分块与换行）。 */
function extractFromContentStream(content: string): string {
  const out: string[] = []
  let pending: string[] = []
  const flush = (): void => {
    if (pending.length > 0) {
      out.push(pending.join(''))
      pending = []
    }
  }
  const token =
    /\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>|\bBT\b|\bET\b|\bTj\b|\bTJ\b|\bTd\b|\bTD\b|\bT\*\b|'|"/g
  let match: RegExpExecArray | null
  while ((match = token.exec(content)) !== null) {
    const value = match[0]
    if (value.startsWith('(')) pending.push(decodeLiteral(value.slice(1, -1)))
    else if (value.startsWith('<')) pending.push(decodeHex(value.slice(1, -1)))
    else if (value === 'Tj' || value === 'TJ') flush()
    else if (value === "'" || value === '"') {
      flush()
      out.push('\n')
    } else if (value === 'Td' || value === 'TD' || value === 'T*' || value === 'ET') {
      flush()
      out.push('\n')
    } else if (value === 'BT') {
      flush()
    }
  }
  flush()
  return out.join('')
}

export function extractPdfText(buffer: Buffer): string {
  if (buffer.length === 0) throw new PdfError('PDF 文件为空')
  if (buffer.length > MAX_PDF_BYTES) throw new PdfError('PDF 文件过大（上限 12 MB），请拆分后再导入')
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new PdfError('不是有效的 PDF 文件')
  const latin = buffer.toString('latin1')
  if (/\/Encrypt\b/.test(latin.slice(0, Math.min(latin.length, 20_000)))) {
    throw new PdfError('该 PDF 已加密，无法提取文本；请提供未加密版本或粘贴文本。')
  }
  const chunks: string[] = []
  let cursor = 0
  let streamCount = 0
  while (cursor < latin.length) {
    const startMark = latin.indexOf('stream', cursor)
    if (startMark < 0) break
    let dataStart = startMark + 'stream'.length
    if (latin[dataStart] === '\r') dataStart += 1
    if (latin[dataStart] === '\n') dataStart += 1
    const endMark = latin.indexOf('endstream', dataStart)
    if (endMark < 0) break
    cursor = endMark + 'endstream'.length
    streamCount += 1
    if (streamCount > 400) break
    const header = latin.slice(Math.max(0, startMark - 4000), startMark)
    const raw = buffer.subarray(dataStart, endMark)
    if (raw.length === 0 || raw.length > MAX_STREAM_BYTES) continue
    let data: Buffer | null = null
    if (/\/FlateDecode/.test(header)) {
      try {
        data = inflateSync(raw)
      } catch {
        try {
          data = inflateRawSync(raw)
        } catch {
          data = null
        }
      }
    } else {
      data = raw
    }
    if (!data) continue
    const text = data.toString('latin1')
    if (!/\bBT\b/.test(text)) continue
    chunks.push(extractFromContentStream(text))
  }
  const text = chunks
    .join('\n')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (text.length === 0) {
    throw new PdfError(
      '该 PDF 未检测到可提取的文本层（可能是扫描件或字体未嵌入 ToUnicode）。请提供文本版/Markdown，或在测试模式会话中上传图片由 AI 视觉解析。',
    )
  }
  return text.slice(0, MAX_TEXT_CHARS)
}
