/** Android 子进程文本命令统一执行封装。 */

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { delimiter, join } from 'node:path'
import { toErrorMessage } from '../../shared/utils.js'

export interface ExecTextResult {
  code: number
  stdout: string
  stderr: string
  timedOut: boolean
}

export interface ExecTextOptions {
  timeoutMs?: number
  maxBuffer?: number
  env?: NodeJS.ProcessEnv
}

export function execTextCommand(
  command: string,
  args: string[],
  options: ExecTextOptions = {},
): Promise<ExecTextResult> {
  return new Promise((resolve) => {
    let settled = false
    const done = (result: ExecTextResult): void => {
      if (settled) return
      settled = true
      resolve(result)
    }
    try {
      execFile(
        command,
        args,
        {
          timeout: options.timeoutMs ?? 8_000,
          maxBuffer: options.maxBuffer ?? 4 * 1024 * 1024,
          env: options.env ?? process.env,
        },
        (error, stdout, stderr) => {
          if (!error) {
            done({ code: 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut: false })
            return
          }
          const errObj = error as { code?: number | string; killed?: boolean; signal?: string; message?: string }
          const timedOut = Boolean(errObj.killed && errObj.signal === 'SIGTERM')
          const code = typeof errObj.code === 'number' ? errObj.code : 1
          const stderrText = String(stderr ?? '') || (errObj.message ? String(errObj.message) : '')
          done({ code, stdout: String(stdout ?? ''), stderr: stderrText, timedOut })
        },
      )
    } catch (error) {
      done({ code: 1, stdout: '', stderr: toErrorMessage(error), timedOut: false })
    }
  })
}

/** 文本命令统一入口；保留调用方可选的超时、环境与输出上限。 */
export function runCommand(
  command: string,
  args: string[],
  options: ExecTextOptions = {},
): Promise<ExecTextResult> {
  return execTextCommand(command, args, options)
}

/** Android SDK 命令（adb 等）的基础环境；仅在明确需要时附加探测到的 JDK。 */
export function adbEnv(
  info: { sdk: { root: string }; java: { home: string | null } },
  options: { includeJava?: boolean } = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ANDROID_SDK_ROOT: info.sdk.root, ANDROID_HOME: info.sdk.root }
  if (options.includeJava && info.java.home) {
    env.JAVA_HOME = info.java.home
    env.PATH = join(info.java.home, 'bin') + delimiter + (process.env.PATH ?? '')
  }
  return env
}

/** sdkmanager 需要流式进度、stdin 许可应答与可取消子进程，不能退化为 execFile。 */
export function runSdkmanagerCommand(
  sdkmanager: string,
  sdkRoot: string,
  args: string[],
  javaHome: string | null,
  timeoutMs: number,
  onData: (text: string) => void,
  registerChild: (child: ChildProcess | null) => void,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env }
    if (javaHome) {
      env.JAVA_HOME = javaHome
      env.PATH = join(javaHome, 'bin') + delimiter + (process.env.PATH ?? '')
    }
    let child: ChildProcess
    try {
      child = spawn(sdkmanager, ['--sdk_root=' + sdkRoot, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }
    registerChild(child)
    child.stdout?.on('data', (chunk: Buffer) => onData(chunk.toString('utf8')))
    child.stderr?.on('data', (chunk: Buffer) => onData(chunk.toString('utf8')))
    try {
      // 许可交互统一应答 y；sdkmanager 在 stdin 关闭后不会无限等待。
      child.stdin?.write('y\n'.repeat(40))
      child.stdin?.end()
    } catch {
      // stdin 已关闭时忽略。
    }
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      registerChild(null)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      registerChild(null)
      resolve(code ?? 1)
    })
  })
}
