/**
 * 纯 Node 零原生依赖 PNG 像素级视觉回归对比引擎（仅使用 node:zlib）。
 *
 * 支持 8-bit RGB（colorType=2）与 RGBA（colorType=6）PNG，完整实现 PNG 全部 5 种行滤波（0–4），
 * 输出差异像素数、差异百分比与高亮 Diff PNG（差异像素标洋红，其余像素淡化）。
 */

import { deflateSync, inflateSync } from 'node:zlib'

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

export interface DecodedPng {
  width: number
  height: number
  /** RGBA 扁平字节数组（长度 = width * height * 4）。 */
  rgba: Uint8Array
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

/** 解码 8-bit RGB / RGBA PNG 为 RGBA 像素数组。 */
export function decodePng(buf: Buffer): DecodedPng {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('不是合法的 PNG 文件')
  }
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idatChunks: Buffer[] = []

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset)
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii')
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buf.length) break
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart)
      height = buf.readUInt32BE(dataStart + 4)
      bitDepth = buf[dataStart + 8]
      colorType = buf[dataStart + 9]
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd))
    } else if (type === 'IEND') {
      break
    }
    offset = dataEnd + 4
  }

  if (width <= 0 || height <= 0) throw new Error('PNG 尺寸无效')
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`暂仅支持 8-bit RGB/RGBA PNG（当前 bitDepth=${bitDepth}, colorType=${colorType}）`)
  }
  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(idatChunks))
  const expected = height * (stride + 1)
  if (raw.length < expected) throw new Error('PNG IDAT 数据不完整')

  const recon = new Uint8Array(height * stride)
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]
    const rowStart = y * (stride + 1) + 1
    const outStart = y * stride
    for (let x = 0; x < stride; x += 1) {
      const byte = raw[rowStart + x]
      const a = x >= bpp ? recon[outStart + x - bpp] : 0
      const b = y > 0 ? recon[outStart - stride + x] : 0
      const c = x >= bpp && y > 0 ? recon[outStart - stride + x - bpp] : 0
      let val = byte
      if (filter === 1) val = (byte + a) & 0xff
      else if (filter === 2) val = (byte + b) & 0xff
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff
      else if (filter === 4) val = (byte + paethPredictor(a, b, c)) & 0xff
      recon[outStart + x] = val
    }
  }

  const rgba = new Uint8Array(width * height * 4)
  if (bpp === 4) {
    rgba.set(recon)
  } else {
    for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
      rgba[j] = recon[i]
      rgba[j + 1] = recon[i + 1]
      rgba[j + 2] = recon[i + 2]
      rgba[j + 3] = 255
    }
  }
  return { width, height, rgba }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

/** 将 RGBA 像素数组编码为标准 8-bit RGBA PNG Buffer。 */
export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4
  const raw = Buffer.alloc(height * (stride + 1))
  for (let y = 0; y < height; y += 1) {
    const outOffset = y * (stride + 1)
    raw[outOffset] = 0
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), outOffset + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bitDepth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const idat = deflateSync(raw, { level: 6 })
  return Buffer.concat([PNG_SIG, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))])
}

export interface VisualDiffResult {
  matched: boolean
  sizeMismatch: boolean
  width: number
  height: number
  baselineWidth: number
  baselineHeight: number
  diffPixels: number
  totalPixels: number
  diffPercent: number
  thresholdPercent: number
  diffPng: Buffer
}

/** 像素级对比两张 PNG，返回差异指标与高亮 Diff PNG Buffer。 */
export function diffPngBuffers(
  baselineBuf: Buffer,
  actualBuf: Buffer,
  options?: { thresholdPercent?: number; channelTolerance?: number },
): VisualDiffResult {
  const base = decodePng(baselineBuf)
  const act = decodePng(actualBuf)
  const thresholdPercent = options?.thresholdPercent ?? 0.1
  const tol = options?.channelTolerance ?? 8

  const outW = Math.max(base.width, act.width)
  const outH = Math.max(base.height, act.height)
  const sizeMismatch = base.width !== act.width || base.height !== act.height
  const diffRgba = new Uint8Array(outW * outH * 4)

  let diffPixels = 0
  const totalPixels = outW * outH

  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      const outIdx = (y * outW + x) * 4
      const inBase = x < base.width && y < base.height
      const inAct = x < act.width && y < act.height
      if (!inBase || !inAct) {
        diffPixels += 1
        diffRgba[outIdx] = 255
        diffRgba[outIdx + 1] = 0
        diffRgba[outIdx + 2] = 128
        diffRgba[outIdx + 3] = 255
        continue
      }
      const bIdx = (y * base.width + x) * 4
      const aIdx = (y * act.width + x) * 4
      const dr = Math.abs(base.rgba[bIdx] - act.rgba[aIdx])
      const dg = Math.abs(base.rgba[bIdx + 1] - act.rgba[aIdx + 1])
      const db = Math.abs(base.rgba[bIdx + 2] - act.rgba[aIdx + 2])
      const da = Math.abs(base.rgba[bIdx + 3] - act.rgba[aIdx + 3])
      if (dr > tol || dg > tol || db > tol || da > tol) {
        diffPixels += 1
        diffRgba[outIdx] = 255
        diffRgba[outIdx + 1] = 0
        diffRgba[outIdx + 2] = 128
        diffRgba[outIdx + 3] = 255
      } else {
        // 相同像素淡化展示作为背景参考
        diffRgba[outIdx] = Math.round(act.rgba[aIdx] * 0.35 + 160)
        diffRgba[outIdx + 1] = Math.round(act.rgba[aIdx + 1] * 0.35 + 160)
        diffRgba[outIdx + 2] = Math.round(act.rgba[aIdx + 2] * 0.35 + 160)
        diffRgba[outIdx + 3] = 255
      }
    }
  }

  const diffPercent = totalPixels > 0 ? Math.round((diffPixels / totalPixels) * 10000) / 100 : 0
  const matched = !sizeMismatch && diffPercent <= thresholdPercent
  return {
    matched,
    sizeMismatch,
    width: act.width,
    height: act.height,
    baselineWidth: base.width,
    baselineHeight: base.height,
    diffPixels,
    totalPixels,
    diffPercent,
    thresholdPercent,
    diffPng: encodePng(outW, outH, diffRgba),
  }
}
