import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { SENSITIVE_HEADERS, redactText } from './redact.js'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function isTextTraceEntry(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    lower.endsWith('.network') ||
    lower.endsWith('.trace') ||
    lower.endsWith('.stacks') ||
    lower.endsWith('.json') ||
    lower.endsWith('.txt')
  )
}

/**
 * 对 Playwright trace 文本（NDJSON / HAR）做凭据脱敏：
 * 1) 通用 redactText（JWT、Bearer、password/token JSON 键值对）；
 * 2) HAR header 对象 `{"name":"Cookie","value":"..."}` 中的敏感 header value。
 */
export function sanitizeTraceText(text: string, secrets: string[] = []): string {
  const lines = text.split('\n')
  const out = lines.map((line) => {
    if (!line.trim()) return line
    let sanitized = redactText(line, secrets) ?? line
    // 处理 HAR header 数组项：{"name":"Authorization","value":"..."} 或属性顺序相反
    sanitized = sanitized.replace(
      /(\{\s*"name"\s*:\s*"([^"]+)"\s*,\s*"value"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,
      (full, prefix: string, headerName: string) =>
        SENSITIVE_HEADERS.has(headerName.trim().toLowerCase()) ? `${prefix}"***"` : full,
    )
    return sanitized
  })
  return out.join('\n')
}

interface ZipEntry {
  nameBuf: Buffer
  method: number
  dosTime: number
  dosDate: number
  crc: number
  compressedSize: number
  uncompressedSize: number
  extraBuf: Buffer
  commentBuf: Buffer
  externalAttr: number
  versionMadeBy: number
  versionNeeded: number
  flags: number
  compressedData: Buffer
}

/**
 * 读取标准 ZIP Buffer，对其中的文本 trace 条目执行凭据脱敏并重新打包返回。
 * 遇到 ZIP64 或非标准结构时安全回退返回原 Buffer，不破坏产物。
 */
export function sanitizeTraceZipBuffer(zipBuf: Buffer, secrets: string[] = []): Buffer {
  try {
    // 查找 End of Central Directory (0x06054b50)
    let eocdOffset = -1
    const minOffset = Math.max(0, zipBuf.length - 65557)
    for (let i = zipBuf.length - 22; i >= minOffset; i--) {
      if (zipBuf.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i
        break
      }
    }
    if (eocdOffset < 0) return zipBuf

    const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10)
    const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16)
    if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdOffset >= zipBuf.length) return zipBuf

    const entries: ZipEntry[] = []
    let cursor = cdOffset
    let modified = false

    for (let i = 0; i < totalEntries; i++) {
      if (cursor + 46 > zipBuf.length || zipBuf.readUInt32LE(cursor) !== 0x02014b50) return zipBuf
      const versionMadeBy = zipBuf.readUInt16LE(cursor + 4)
      const versionNeeded = zipBuf.readUInt16LE(cursor + 6)
      const flags = zipBuf.readUInt16LE(cursor + 8)
      const method = zipBuf.readUInt16LE(cursor + 10)
      const dosTime = zipBuf.readUInt16LE(cursor + 12)
      const dosDate = zipBuf.readUInt16LE(cursor + 14)
      let crc = zipBuf.readUInt32LE(cursor + 16)
      let compressedSize = zipBuf.readUInt32LE(cursor + 20)
      let uncompressedSize = zipBuf.readUInt32LE(cursor + 24)
      const nameLen = zipBuf.readUInt16LE(cursor + 28)
      const extraLen = zipBuf.readUInt16LE(cursor + 30)
      const commentLen = zipBuf.readUInt16LE(cursor + 32)
      const externalAttr = zipBuf.readUInt32LE(cursor + 38)
      const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42)

      const nameBuf = zipBuf.subarray(cursor + 46, cursor + 46 + nameLen)
      const extraBuf = zipBuf.subarray(cursor + 46 + nameLen, cursor + 46 + nameLen + extraLen)
      const commentBuf = zipBuf.subarray(
        cursor + 46 + nameLen + extraLen,
        cursor + 46 + nameLen + extraLen + commentLen,
      )
      cursor += 46 + nameLen + extraLen + commentLen

      if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        return zipBuf
      }
      const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26)
      const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28)
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen
      let compressedData = zipBuf.subarray(dataStart, dataStart + compressedSize)

      const entryName = nameBuf.toString('utf8')
      if (isTextTraceEntry(entryName) && (method === 0 || method === 8)) {
        const raw = method === 0 ? compressedData : inflateRawSync(compressedData)
        const originalText = raw.toString('utf8')
        const sanitizedText = sanitizeTraceText(originalText, secrets)
        if (sanitizedText !== originalText) {
          modified = true
          const nextRaw = Buffer.from(sanitizedText, 'utf8')
          crc = crc32(nextRaw)
          uncompressedSize = nextRaw.length
          compressedData = method === 0 ? nextRaw : deflateRawSync(nextRaw)
          compressedSize = compressedData.length
        }
      }

      entries.push({
        nameBuf,
        method,
        dosTime,
        dosDate,
        crc,
        compressedSize,
        uncompressedSize,
        extraBuf,
        commentBuf,
        externalAttr,
        versionMadeBy,
        versionNeeded,
        flags: flags & ~0x08, // clear data descriptor bit since sizes/crc are in header
        compressedData,
      })
    }

    if (!modified) return zipBuf

    const localChunks: Buffer[] = []
    const cdChunks: Buffer[] = []
    let offset = 0

    for (const e of entries) {
      const localHeader = Buffer.alloc(30)
      localHeader.writeUInt32LE(0x04034b50, 0)
      localHeader.writeUInt16LE(e.versionNeeded, 4)
      localHeader.writeUInt16LE(e.flags, 6)
      localHeader.writeUInt16LE(e.method, 8)
      localHeader.writeUInt16LE(e.dosTime, 10)
      localHeader.writeUInt16LE(e.dosDate, 12)
      localHeader.writeUInt32LE(e.crc, 14)
      localHeader.writeUInt32LE(e.compressedSize, 18)
      localHeader.writeUInt32LE(e.uncompressedSize, 22)
      localHeader.writeUInt16LE(e.nameBuf.length, 26)
      localHeader.writeUInt16LE(0, 28)

      localChunks.push(localHeader, e.nameBuf, e.compressedData)

      const cdHeader = Buffer.alloc(46)
      cdHeader.writeUInt32LE(0x02014b50, 0)
      cdHeader.writeUInt16LE(e.versionMadeBy, 4)
      cdHeader.writeUInt16LE(e.versionNeeded, 6)
      cdHeader.writeUInt16LE(e.flags, 8)
      cdHeader.writeUInt16LE(e.method, 10)
      cdHeader.writeUInt16LE(e.dosTime, 12)
      cdHeader.writeUInt16LE(e.dosDate, 14)
      cdHeader.writeUInt32LE(e.crc, 16)
      cdHeader.writeUInt32LE(e.compressedSize, 20)
      cdHeader.writeUInt32LE(e.uncompressedSize, 24)
      cdHeader.writeUInt16LE(e.nameBuf.length, 28)
      cdHeader.writeUInt16LE(e.extraBuf.length, 30)
      cdHeader.writeUInt16LE(e.commentBuf.length, 32)
      cdHeader.writeUInt16LE(0, 34)
      cdHeader.writeUInt16LE(0, 36)
      cdHeader.writeUInt32LE(e.externalAttr, 38)
      cdHeader.writeUInt32LE(offset, 42)

      cdChunks.push(cdHeader, e.nameBuf, e.extraBuf, e.commentBuf)
      offset += 30 + e.nameBuf.length + e.compressedData.length
    }

    const cdBuf = Buffer.concat(cdChunks)
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0)
    eocd.writeUInt16LE(0, 4)
    eocd.writeUInt16LE(0, 6)
    eocd.writeUInt16LE(entries.length, 8)
    eocd.writeUInt16LE(entries.length, 10)
    eocd.writeUInt32LE(cdBuf.length, 12)
    eocd.writeUInt32LE(offset, 16)
    eocd.writeUInt16LE(0, 20)

    return Buffer.concat([...localChunks, cdBuf, eocd])
  } catch {
    return zipBuf
  }
}
