/**
 * 内置动态变量定义与求值（跨 Host / Client 共用，零外部依赖）。
 *
 * 语法沿用 Postman / Apifox 习惯：`{{$uuid}}`、`{{$timestamp}}` 等；
 * 用户显式定义的同名环境变量优先于内置动态变量。
 */

export interface BuiltinDynamicVarDef {
  /** 变量名（含 `$` 前缀，如 `$uuid`）。 */
  key: string
  /** 自动补全与解析预览展示的简短说明。 */
  preview: string
  /** 每次引用时即时求值。 */
  evaluate: () => string
}

const ALPHANUM = 'abcdefghijklmnopqrstuvwxyz0123456789'

function randomDigits(len: number): string {
  let out = ''
  for (let i = 0; i < len; i += 1) {
    out += String(Math.floor(Math.random() * 10))
  }
  return out
}

function randomAlphaNum(len: number): string {
  let out = ''
  for (let i = 0; i < len; i += 1) {
    out += ALPHANUM[Math.floor(Math.random() * ALPHANUM.length)]
  }
  return out
}

function generateUuidV4(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16)
    const v = ch === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export const BUILTIN_DYNAMIC_VARS: readonly BuiltinDynamicVarDef[] = [
  {
    key: '$uuid',
    preview: '动态生成 UUID v4',
    evaluate: () => generateUuidV4(),
  },
  {
    key: '$timestamp',
    preview: '动态当前 Unix 秒级时间戳',
    evaluate: () => String(Math.floor(Date.now() / 1000)),
  },
  {
    key: '$timestampMs',
    preview: '动态当前 Unix 毫秒级时间戳',
    evaluate: () => String(Date.now()),
  },
  {
    key: '$isoTimestamp',
    preview: '动态当前 ISO-8601 UTC 时间',
    evaluate: () => new Date().toISOString(),
  },
  {
    key: '$randomInt',
    preview: '动态 0–999999 随机整数',
    evaluate: () => String(Math.floor(Math.random() * 1_000_000)),
  },
  {
    key: '$randomString',
    preview: '动态 8 位小写字母数字串',
    evaluate: () => randomAlphaNum(8),
  },
  {
    key: '$randomEmail',
    preview: '动态测试邮箱（example.com）',
    evaluate: () => `tp_${randomAlphaNum(8)}@example.com`,
  },
  {
    key: '$randomPhone',
    preview: '动态 11 位测试手机号',
    evaluate: () => `138${randomDigits(8)}`,
  },
]

const DYNAMIC_VAR_MAP = new Map<string, BuiltinDynamicVarDef>(
  BUILTIN_DYNAMIC_VARS.map((item) => [item.key, item]),
)

export function isDynamicVar(name: string): boolean {
  return DYNAMIC_VAR_MAP.has(name)
}

export function evaluateDynamicVar(name: string): string | undefined {
  const def = DYNAMIC_VAR_MAP.get(name)
  return def ? def.evaluate() : undefined
}
