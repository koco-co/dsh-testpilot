/**
 * 节点流前后置脚本独立子进程执行器（#163）。
 *
 * 通过 stdin 读取 JSON 参数（{ phase, script, variables, environment, request, response }），
 * 在 node:vm 隔离上下文（禁 require/import/process/fs/net 与 eval）中执行用户脚本，
 * 通过 stdout 输出 JSON 结果（{ ok, variables, request, logs, error }）。
 */
import vm from 'node:vm'
import crypto from 'node:crypto'
import { toErrorMessage } from '../shared/utils.js'

interface ScriptInput {
  phase: 'pre' | 'post'
  script: string
  variables?: Record<string, string>
  environment?: Record<string, string>
  request?: { method: string; url: string; headers: Record<string, string>; body: string | null }
  response?: { status: number | null; body: string }
}

const MAX_SCRIPT_BYTES = 20 * 1024
const MAX_LOGS = 200
const MAX_LOG_BYTES = 10 * 1024

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    process.stdin.on('data', (c: Buffer) => chunks.push(c))
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', reject)
  })
}

async function main(): Promise<void> {
  const raw = await readStdin()
  let input: ScriptInput
  try {
    input = JSON.parse(raw) as ScriptInput
  } catch {
    process.stdout.write(JSON.stringify({ ok: false, error: '脚本输入不是合法 JSON', logs: [] }))
    return
  }
  if (typeof input.script !== 'string' || Buffer.byteLength(input.script, 'utf8') > MAX_SCRIPT_BYTES) {
    process.stdout.write(JSON.stringify({ ok: false, error: '脚本文本超过 20 KB 上限', logs: [] }))
    return
  }

  const vars: Record<string, string> = { ...(input.variables ?? {}) }
  const envVars: Record<string, string> = { ...(input.environment ?? {}) }
  const reqObj = input.request
    ? {
        method: String(input.request.method || 'GET'),
        url: String(input.request.url || ''),
        headers: { ...(input.request.headers ?? {}) },
        body: input.request.body ?? null,
      }
    : { method: 'GET', url: '', headers: {} as Record<string, string>, body: null as string | null }
  const respObj = input.response
    ? Object.freeze({ status: input.response.status ?? null, body: String(input.response.body ?? '') })
    : Object.freeze({ status: null, body: '' })

  const logs: string[] = []
  let logBytes = 0
  const safeSerializeArg = (value: unknown): string => {
    if (typeof value === 'string') return value
    try {
      const serialized = JSON.stringify(value)
      return serialized === undefined ? String(value) : serialized
    } catch {
      // 容错循环引用或 BigInt 等不可 JSON 序列化的日志对象
      return String(value)
    }
  }
  const appendLog = (...args: unknown[]): void => {
    if (logs.length >= MAX_LOGS || logBytes >= MAX_LOG_BYTES) return
    const line = args.map(safeSerializeArg).join(' ').slice(0, 500)
    logBytes += Buffer.byteLength(line, 'utf8')
    if (logBytes <= MAX_LOG_BYTES) logs.push(line)
  }

  const sandboxCrypto = Object.freeze({
    sha256: (text: string) => crypto.createHash('sha256').update(String(text)).digest('hex'),
    hmacSha256: (secret: string, text: string) =>
      crypto.createHmac('sha256', String(secret)).update(String(text)).digest('hex'),
    base64Encode: (text: string) => Buffer.from(String(text), 'utf8').toString('base64'),
    base64Decode: (text: string) => Buffer.from(String(text), 'base64').toString('utf8'),
  })

  const sandbox = {
    variables: Object.freeze({
      get: (k: string) => vars[String(k)],
      set: (k: string, v: unknown) => {
        vars[String(k)] = v === undefined || v === null ? '' : String(v)
      },
    }),
    environment: Object.freeze({
      get: (k: string) => envVars[String(k)],
    }),
    request:
      input.phase === 'pre' ? reqObj : Object.freeze({ ...reqObj, headers: Object.freeze({ ...reqObj.headers }) }),
    response: respObj,
    crypto: sandboxCrypto,
    console: Object.freeze({ log: appendLog, info: appendLog, warn: appendLog, error: appendLog }),
    JSON,
    Math,
    Date,
    encodeURIComponent,
    decodeURIComponent,
    URLSearchParams,
  }

  try {
    const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
    const script = new vm.Script(`(function(){\n${input.script}\n})()`, { filename: `scenario-${input.phase}.js` })
    script.runInContext(context, { timeout: 2000 })
    process.stdout.write(JSON.stringify({ ok: true, variables: vars, request: reqObj, logs }))
  } catch (err) {
    process.stdout.write(JSON.stringify({ ok: false, error: toErrorMessage(err), logs }))
  }
}

void main()
