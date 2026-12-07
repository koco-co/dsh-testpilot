import { mkdirSync } from 'node:fs'
import { redactText } from '../shared/redact.js'

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true })
}

export function toMessage(error: unknown, secrets: string[] = []): string {
  const raw = error instanceof Error ? error.message.slice(0, 4000) : String(error).slice(0, 4000)
  return redactText(raw, secrets) ?? raw
}
