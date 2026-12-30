#!/usr/bin/env node
/**
 * 窄屏巡检视觉回归基线比对脚本（#463 / 承接 #85, #88）。
 *
 * 零原生依赖（仅使用 node:zlib），递归比对 baseline-dir 与 current-dir 中的同名 PNG，
 * 输出结构化差异报告，并为超阈值的页面生成洋红高亮 Diff PNG。
 *
 * 用法：
 *   node scripts/visual-baseline-diff.mjs \
 *     --baseline-dir /path/to/baseline \
 *     --current-dir /tmp/tp-audit/narrow/ci-shots \
 *     --diff-dir /tmp/tp-audit/narrow/ci-diff \
 *     --threshold 0.5 \
 *     --json /tmp/tp-audit/narrow/visual-diff-report.json \
 *     [--fail-on-diff] [--update]
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function paethPredictor(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

export function decodePng(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('不是合法的 PNG 文件')
  }
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idatChunks = []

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
    throw new Error(`暂仅支持 8-bit RGB/RGBA PNG（bitDepth=${bitDepth}, colorType=${colorType}）`)
  }
  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(idatChunks))
  if (raw.length < height * (stride + 1)) throw new Error('PNG IDAT 数据不完整')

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
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

export function encodePng(width, height, rgba) {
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
  ihdr[8] = 8
  ihdr[9] = 6
  const idat = deflateSync(raw, { level: 6 })
  return Buffer.concat([PNG_SIG, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))])
}

export function diffPngBuffers(baselineBuf, actualBuf, thresholdPercent = 0.5, channelTolerance = 8) {
  const base = decodePng(baselineBuf)
  const act = decodePng(actualBuf)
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
      if (dr > channelTolerance || dg > channelTolerance || db > channelTolerance || da > channelTolerance) {
        diffPixels += 1
        diffRgba[outIdx] = 255
        diffRgba[outIdx + 1] = 0
        diffRgba[outIdx + 2] = 128
        diffRgba[outIdx + 3] = 255
      } else {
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

function listPngs(rootDir, currentDir = rootDir, out = []) {
  if (!existsSync(currentDir)) return out
  for (const name of readdirSync(currentDir).sort()) {
    const full = join(currentDir, name)
    const st = statSync(full)
    if (st.isDirectory()) listPngs(rootDir, full, out)
    else if (name.toLowerCase().endsWith('.png')) out.push(relative(rootDir, full))
  }
  return out
}

function parseArgs(argv) {
  const args = {
    baselineDir: '',
    currentDir: '',
    diffDir: '',
    jsonPath: '',
    threshold: 0.5,
    failOnDiff: false,
    update: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i]
    if (k === '--baseline-dir') args.baselineDir = argv[++i] ?? ''
    else if (k === '--current-dir') args.currentDir = argv[++i] ?? ''
    else if (k === '--diff-dir') args.diffDir = argv[++i] ?? ''
    else if (k === '--json') args.jsonPath = argv[++i] ?? ''
    else if (k === '--threshold') args.threshold = Number(argv[++i] ?? '0.5') || 0.5
    else if (k === '--fail-on-diff') args.failOnDiff = true
    else if (k === '--update') args.update = true
  }
  return args
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (!opts.currentDir) {
    console.error(
      '用法: node scripts/visual-baseline-diff.mjs --baseline-dir <dir> --current-dir <dir> [--diff-dir <dir>] [--threshold 0.5] [--json <file>] [--fail-on-diff] [--update]',
    )
    process.exit(2)
  }

  const currentFiles = listPngs(opts.currentDir)
  if (opts.update) {
    if (!opts.baselineDir) {
      console.error('--update 需要同时指定 --baseline-dir')
      process.exit(2)
    }
    for (const rel of currentFiles) {
      const target = join(opts.baselineDir, rel)
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(join(opts.currentDir, rel), target)
    }
    console.log(`visual-baseline-diff: 已更新 ${currentFiles.length} 张基线截图至 ${opts.baselineDir}`)
    return
  }

  const baselineExists = Boolean(opts.baselineDir && existsSync(opts.baselineDir))
  const baselineFiles = baselineExists ? listPngs(opts.baselineDir) : []
  const baselineSet = new Set(baselineFiles)
  const currentSet = new Set(currentFiles)

  const report = {
    baselineExists,
    baselineDir: opts.baselineDir || null,
    currentDir: opts.currentDir,
    thresholdPercent: opts.threshold,
    summary: {
      totalCurrent: currentFiles.length,
      totalBaseline: baselineFiles.length,
      matched: 0,
      changed: 0,
      added: 0,
      missing: 0,
    },
    items: [],
  }

  if (!baselineExists) {
    for (const rel of currentFiles) {
      report.summary.added += 1
      report.items.push({ file: rel, status: 'added', diffPercent: null })
    }
  } else {
    for (const rel of currentFiles) {
      if (!baselineSet.has(rel)) {
        report.summary.added += 1
        report.items.push({ file: rel, status: 'added', diffPercent: null })
        continue
      }
      const res = diffPngBuffers(
        readFileSync(join(opts.baselineDir, rel)),
        readFileSync(join(opts.currentDir, rel)),
        opts.threshold,
      )
      if (res.matched) {
        report.summary.matched += 1
        report.items.push({ file: rel, status: 'matched', diffPercent: res.diffPercent })
      } else {
        report.summary.changed += 1
        let diffFile = null
        if (opts.diffDir) {
          diffFile = join(opts.diffDir, rel)
          mkdirSync(dirname(diffFile), { recursive: true })
          writeFileSync(diffFile, res.diffPng)
        }
        report.items.push({
          file: rel,
          status: 'changed',
          diffPercent: res.diffPercent,
          sizeMismatch: res.sizeMismatch,
          diffPixels: res.diffPixels,
          totalPixels: res.totalPixels,
          diffFile,
        })
      }
    }
    for (const rel of baselineFiles) {
      if (!currentSet.has(rel)) {
        report.summary.missing += 1
        report.items.push({ file: rel, status: 'missing', diffPercent: null })
      }
    }
  }

  if (opts.jsonPath) {
    mkdirSync(dirname(opts.jsonPath), { recursive: true })
    writeFileSync(opts.jsonPath, JSON.stringify(report, null, 2), 'utf8')
  }

  console.log(
    `visual-baseline-diff: baseline=${baselineExists ? 'ok' : 'none'} total=${report.summary.totalCurrent} matched=${report.summary.matched} changed=${report.summary.changed} added=${report.summary.added} missing=${report.summary.missing}`,
  )
  if (opts.failOnDiff && report.summary.changed > 0) {
    process.exit(1)
  }
}

if (process.argv[1] && /visual-baseline-diff\.mjs$/.test(process.argv[1])) {
  main()
}
