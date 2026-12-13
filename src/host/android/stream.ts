/**
 * Android scrcpy 高帧率投屏流（#150）。
 *
 * 通过 scrcpy-server（tunnel_forward=true + send_frame_meta=true，无 device/codec meta 与 dummy byte）
 * 经 `adb forward` 直连本机回环 TCP Socket，解析 `[8B flags_pts][4B len][H.264 Annex-B]` 帧包并
 * 通过 SSE（`text/event-stream`）实时推送到前端 `VideoDecoder` 硬件解码渲染，
 * 不依赖 ffmpeg，也无需弹出任何桌面窗口；若缺少 scrcpy 或设备离线则返回明确状态供前端降级。
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { access } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { connect, createServer, type Socket } from 'node:net'
import { delimiter, dirname, join } from 'node:path'

import type { AndroidToolchainInfo } from './toolchain.js'

const ANDROID_SERIAL_PATTERN = /^(?:emulator-\d{1,5}|\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}|[A-Za-z0-9][A-Za-z0-9._-]{0,63})$/

export interface AndroidStreamCapability {
  available: boolean
  scrcpy: { available: boolean; path: string | null }
  reason: string | null
}

export interface AndroidStreamServiceOptions {
  probe: () => Promise<AndroidToolchainInfo>
}

export interface AndroidStreamService {
  capability(): Promise<AndroidStreamCapability>
  stream(serial: string, req: IncomingMessage, res: ServerResponse): Promise<void>
}

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

function runText(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 8_000, env }, (err, stdout, stderr) => {
      const code = err && typeof (err as { code?: unknown }).code === 'number' ? Number((err as { code?: unknown }).code) : err ? 1 : 0
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

async function resolveScrcpyServer(scrcpyPath: string, env: NodeJS.ProcessEnv): Promise<{ serverPath: string; version: string } | null> {
  const candidates = [
    process.env.SCRCPY_SERVER_PATH,
    join(dirname(scrcpyPath), '..', 'share', 'scrcpy', 'scrcpy-server'),
    '/opt/homebrew/share/scrcpy/scrcpy-server',
    '/usr/local/share/scrcpy/scrcpy-server',
    '/usr/share/scrcpy/scrcpy-server',
  ].filter((item): item is string => Boolean(item))

  let serverPath: string | null = null
  for (const candidate of candidates) {
    if (await isExecutable(candidate)) {
      serverPath = candidate
      break
    }
  }
  if (!serverPath) return null

  const verRes = await runText(scrcpyPath, ['--version'], env)
  const verMatch = /scrcpy\s+([0-9]+\.[0-9]+(?:\.[0-9]+)?)/i.exec(verRes.stdout + '\n' + verRes.stderr)
  const version = verMatch?.[1] ?? '3.3.3'
  return { serverPath, version }
}

function buildStreamEnv(info: AndroidToolchainInfo): NodeJS.ProcessEnv {
  const extraDirs: string[] = []
  if (info.sdk.adb) extraDirs.push(dirname(info.sdk.adb))
  if (info.scrcpy.path) extraDirs.push(dirname(info.scrcpy.path))
  const basePath = process.env.PATH ?? ''
  const nextPath = [...extraDirs, basePath].filter(Boolean).join(delimiter)
  return {
    ...process.env,
    PATH: nextPath,
    ...(info.sdk.adb ? { ADB: info.sdk.adb } : {}),
    ...(info.sdk.root ? { ANDROID_HOME: info.sdk.root, ANDROID_SDK_ROOT: info.sdk.root } : {}),
  }
}

function parseWmSize(stdout: string): { width: number; height: number } | null {
  const overrideMatch = /Override size:\s*(\d+)x(\d+)/i.exec(stdout)
  if (overrideMatch) return { width: Number(overrideMatch[1]), height: Number(overrideMatch[2]) }
  const physicalMatch = /Physical size:\s*(\d+)x(\d+)/i.exec(stdout)
  if (physicalMatch) return { width: Number(physicalMatch[1]), height: Number(physicalMatch[2]) }
  return null
}

export function createAndroidStreamService(options: AndroidStreamServiceOptions): AndroidStreamService {
  const activeCleanups = new Map<string, () => void>()

  async function capability(): Promise<AndroidStreamCapability> {
    const info = await options.probe()
    const scrcpy = info.scrcpy
    let reason: string | null = null
    if (!info.sdk.adb) reason = '缺少 adb，请先安装 Android 运行环境。'
    else if (!scrcpy.available || !scrcpy.path) reason = '未检测到 scrcpy（可用 brew install scrcpy 安装），已使用 adb 轮询模式。'
    return {
      available: Boolean(info.sdk.adb && scrcpy.available && scrcpy.path),
      scrcpy,
      reason,
    }
  }

  async function stream(serialInput: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const serial = serialInput.trim()
    if (!ANDROID_SERIAL_PATTERN.test(serial)) {
      res.statusCode = 422
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: '无效的设备序列号。' }))
      return
    }
    const info = await options.probe()
    const cap = await capability()
    if (!cap.available || !info.sdk.adb || !cap.scrcpy.path) {
      res.statusCode = 503
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: cap.reason ?? '高帧率投屏依赖不可用。' }))
      return
    }

    const env = buildStreamEnv(info)
    const adbPath = info.sdk.adb
    const stateCheck = await runText(adbPath, ['-s', serial, 'get-state'], env)
    if (stateCheck.code !== 0 || stateCheck.stdout.trim() !== 'device') {
      res.statusCode = 409
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: '设备未在线或未授权，无法开启高帧率投屏。' }))
      return
    }

    const scrcpyInfo = await resolveScrcpyServer(cap.scrcpy.path, env)
    if (!scrcpyInfo) {
      res.statusCode = 503
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: '未找到 scrcpy-server 组件，已降级为 adb 轮询。' }))
      return
    }

    const pushRes = await runText(adbPath, ['-s', serial, 'push', scrcpyInfo.serverPath, '/data/local/tmp/scrcpy-server.jar'], env)
    if (pushRes.code !== 0) {
      res.statusCode = 503
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: '推送 scrcpy-server 到设备失败，已降级为 adb 轮询。' }))
      return
    }

    const sizeOut = await runText(adbPath, ['-s', serial, 'shell', 'wm', 'size'], env)
    const size = parseWmSize(sizeOut.stdout)

    const prevCleanup = activeCleanups.get(serial)
    if (prevCleanup) prevCleanup()

    const freePort = await new Promise<number>((resolve, reject) => {
      const probeServer = createServer()
      probeServer.once('error', reject)
      probeServer.listen(0, '127.0.0.1', () => {
        const addr = probeServer.address()
        const port = addr && typeof addr === 'object' ? addr.port : 0
        probeServer.close(() => {
          if (port > 0) resolve(port)
          else reject(new Error('无法分配本地投屏端口'))
        })
      })
    }).catch(() => 0)
    if (freePort <= 0) {
      res.statusCode = 503
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: '无法分配本地投屏端口。' }))
      return
    }

    const scid = (freePort & 0x7fffffff).toString(16).padStart(8, '0')
    const socketName = 'scrcpy_' + scid
    const fwdRes = await runText(adbPath, ['-s', serial, 'forward', 'tcp:' + String(freePort), 'localabstract:' + socketName], env)
    if (fwdRes.code !== 0) {
      res.statusCode = 503
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: '建立 adb forward 投屏隧道失败，已降级为 adb 轮询。' }))
      return
    }

    res.statusCode = 200
    res.setHeader('content-type', 'text/event-stream; charset=utf-8')
    res.setHeader('cache-control', 'no-cache, no-transform')
    res.setHeader('connection', 'keep-alive')
    res.setHeader('x-accel-buffering', 'no')
    res.setHeader('x-tp-stream-engine', 'scrcpy')
    if (size) {
      res.setHeader('x-tp-device-width', String(size.width))
      res.setHeader('x-tp-device-height', String(size.height))
    }
    res.flushHeaders()
    res.write(': ok\n\n')

    let cleaned = false
    let serverChild: ChildProcess | null = null
    let activeSocket: Socket | null = null

    const cleanup = (): void => {
      if (cleaned) return
      cleaned = true
      if (activeCleanups.get(serial) === cleanup) activeCleanups.delete(serial)
      try {
        activeSocket?.destroy()
      } catch {
        // 清理阶段 socket 可能已断开，忽略销毁异常
      }
      try {
        if (serverChild && serverChild.exitCode === null) serverChild.kill('SIGKILL')
      } catch {
        // scrcpy 服务端进程可能已退出，忽略强杀异常
      }
      void runText(adbPath, ['-s', serial, 'forward', '--remove', 'tcp:' + String(freePort)], env).catch(() => undefined)
      if (!res.writableEnded) {
        try {
          res.end()
        } catch {
          // HTTP 响应流可能已关闭，忽略结束异常
        }
      }
    }

    activeCleanups.set(serial, cleanup)
    req.on('close', cleanup)
    res.on('close', cleanup)

    serverChild = spawn(
      adbPath,
      [
        '-s',
        serial,
        'shell',
        'CLASSPATH=/data/local/tmp/scrcpy-server.jar',
        'app_process',
        '/',
        'com.genymobile.scrcpy.Server',
        scrcpyInfo.version,
        'scid=' + scid,
        'log_level=error',
        'audio=false',
        'control=false',
        'tunnel_forward=true',
        'send_device_meta=false',
        'send_codec_meta=false',
        'send_dummy_byte=false',
        'send_frame_meta=true',
        'max_size=960',
        'max_fps=15',
        'video_bit_rate=2000000',
        'video_codec_options=repeat-previous-frame-after:long=100000',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], env },
    )

    serverChild.stderr?.on('data', (chunk: Buffer) => {
      const msg = chunk.toString('utf8').trim()
      if (msg) console.error('[scrcpy-server]', msg)
    })
    serverChild.on('error', cleanup)
    serverChild.on('exit', cleanup)

    // 等待 scrcpy-server 监听就绪后连接本地端口，解析 [8B ptsAndFlags][4B size][H.264] 并推送 SSE。
    void (async () => {
      for (let attempt = 0; attempt < 25 && !cleaned; attempt += 1) {
        const connected = await new Promise<Socket | null>((resolve) => {
          const sock = connect({ host: '127.0.0.1', port: freePort })
          let settled = false
          const timer = setTimeout(() => {
            if (settled) return
            settled = true
            sock.destroy()
            resolve(null)
          }, 400)
          sock.once('connect', () => {
            setTimeout(() => {
              if (settled) return
              settled = true
              clearTimeout(timer)
              if (sock.destroyed) resolve(null)
              else resolve(sock)
            }, 80)
          })
          sock.once('error', () => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            sock.destroy()
            resolve(null)
          })
          sock.once('close', () => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve(null)
          })
        })
        if (connected) {
          if (cleaned) {
            connected.destroy()
            return
          }
          activeSocket = connected
          let buf: Buffer<ArrayBufferLike> = Buffer.alloc(0)
          connected.on('data', (chunk: Buffer) => {
            if (cleaned || res.writableEnded) return
            buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk])
            while (buf.length >= 12) {
              const ptsHi = buf.readUInt32BE(0)
              const size = buf.readUInt32BE(8)
              if (size === 0 || size > 8 * 1024 * 1024) {
                cleanup()
                break
              }
              if (buf.length < 12 + size) break
              const payload = buf.subarray(12, 12 + size)
              buf = buf.subarray(12 + size)
              const isConfig = (ptsHi & 0x80000000) !== 0
              const isKey = (ptsHi & 0x40000000) !== 0
              const kind = isConfig ? 'c' : isKey ? 'k' : 'd'
              try {
                res.write('data: ' + kind + ':' + payload.toString('base64') + '\n\n')
              } catch {
                cleanup()
                break
              }
            }
          })
          connected.on('error', cleanup)
          connected.on('close', cleanup)
          return
        }
        await new Promise((r) => setTimeout(r, 150))
      }
      if (!cleaned) cleanup()
    })()
  }

  return { capability, stream }
}
