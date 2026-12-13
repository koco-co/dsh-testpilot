/** Android 子进程文本命令统一执行封装。 */

import { execFile } from 'node:child_process'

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
      done({ code: 1, stdout: '', stderr: error instanceof Error ? error.message : String(error), timedOut: false })
    }
  })
}
