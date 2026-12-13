import { inflateRawSync } from 'node:zlib'

/**
 * 极简 DOCX 文本提取（v1.3）：DOCX 是 ZIP 容器，正文在 word/document.xml。
 *
 * 不引入第三方依赖：手写 ZIP 中央目录解析（store / deflate 两种方法都支持），
 * 只提取 word/document.xml，把段落/换行/制表符转成纯文本。
 *
 * 限制：只处理不超过 20 MB 的 ZIP 与 5 MB 的解压正文；不支持 .doc 老格式、加密文档、
 * 表格的精确对齐（表格单元格以制表符拼接）、图片与批注（直接忽略）。
 */

const MAX_ZIP_BYTES = 20 * 1024 * 1024
const MAX_XML_BYTES = 5 * 1024 * 1024
const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

interface ZipEntry {
  name: string
  method: number
  compressedSize: number
  size: number
  localOffset: number
}

export class DocxError extends Error {}

export function isDocxFileName(fileName: string): boolean {
  return /\.docx$/i.test(fileName.trim())
}

function findEndOfCentralDirectory(zip: Buffer): number {
  const from = Math.max(0, zip.length - 65557)
  for (let offset = zip.length - 22; offset >= from; offset -= 1) {
    if (zip.readUInt32LE(offset) === EOCD_SIGNATURE) return offset
  }
  throw new DocxError('不是有效的 DOCX 文件（找不到 ZIP 结尾）')
}

function readEntries(zip: Buffer): ZipEntry[] {
  const eocd = findEndOfCentralDirectory(zip)
  const count = zip.readUInt16LE(eocd + 10)
  const start = zip.readUInt32LE(eocd + 16)
  const entries: ZipEntry[] = []
  let offset = start
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > zip.length || zip.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      throw new DocxError('不是有效的 DOCX 文件（ZIP 中央目录损坏）')
    }
    const method = zip.readUInt16LE(offset + 10)
    const compressedSize = zip.readUInt32LE(offset + 20)
    const size = zip.readUInt32LE(offset + 24)
    const nameLength = zip.readUInt16LE(offset + 28)
    const extraLength = zip.readUInt16LE(offset + 30)
    const commentLength = zip.readUInt16LE(offset + 32)
    const localOffset = zip.readUInt32LE(offset + 42)
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    entries.push({ name, method, compressedSize, size, localOffset })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

function readEntryData(zip: Buffer, entry: ZipEntry): Buffer {
  const local = entry.localOffset
  if (local + 30 > zip.length || zip.readUInt32LE(local) !== LOCAL_SIGNATURE) {
    throw new DocxError('不是有效的 DOCX 文件（ZIP 条目损坏）')
  }
  const nameLength = zip.readUInt16LE(local + 26)
  const extraLength = zip.readUInt16LE(local + 28)
  const dataStart = local + 30 + nameLength + extraLength
  let compressed = entry.compressedSize
  if (compressed === 0 && entry.size > 0) compressed = zip.length - dataStart
  const data = zip.subarray(dataStart, dataStart + compressed)
  if (entry.method === 0) return Buffer.from(data)
  if (entry.method === 8) {
    try {
      return inflateRawSync(data)
    } catch {
      throw new DocxError('DOCX 正文解压失败（文件可能已损坏）')
    }
  }
  throw new DocxError(`不支持的 DOCX 压缩方法：${entry.method}`)
}

const XML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (match) => XML_ENTITIES[match] ?? match)
}

export function documentXmlToText(xml: string): string {
  const text = xml
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tc[^>]*>/g, '\t')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<[^>]+>/g, '')
  return decodeXmlEntities(text)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function extractDocxText(buffer: Buffer): string {
  if (buffer.length === 0) throw new DocxError('DOCX 文件为空')
  if (buffer.length > MAX_ZIP_BYTES) throw new DocxError('DOCX 文件过大（上限 20 MB）')
  const entries = readEntries(buffer)
  const entry = entries.find((item) => item.name === 'word/document.xml')
  if (!entry) throw new DocxError('不是有效的 DOCX 文件（缺少 word/document.xml）')
  if (entry.size > MAX_XML_BYTES) throw new DocxError('DOCX 正文过大（上限 5 MB）')
  const xml = readEntryData(buffer, entry)
  if (xml.length > MAX_XML_BYTES) throw new DocxError('DOCX 正文过大（上限 5 MB）')
  const text = documentXmlToText(xml.toString('utf8'))
  if (text.length === 0) throw new DocxError('DOCX 中没有可提取的正文文字')
  return text
}
