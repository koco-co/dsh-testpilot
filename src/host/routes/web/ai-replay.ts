/**
 * Web 自动化：真实页面 DOM 摘要抓取与真实模型脚本生成/AI 回放（W2 / W6）。
 */

import { existsSync } from 'node:fs'
import { chromium, webkit } from 'playwright-core'
import { z } from 'zod'
import { checkTargetUrl, type AllowlistRuleInput } from '../../../shared/target-url.js'
import { HttpError } from '../../core/http.js'
import type { RouteContext } from '../../core/route-context.js'

export interface DomSnapshot {
  url: string
  title: string
  headings: string[]
  links: Array<{ text: string; href: string }>
  buttons: string[]
  inputs: Array<{ type: string; name: string; placeholder: string; label: string }>
  textExcerpt: string
}

const aiScriptOutputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).default(''),
  source: z.string().min(20).max(100_000),
})

/** 启动无头浏览器抓取目标页真实 DOM 结构摘要，供 AI 录制与 AI 回放基于真实元素生成稳定脚本。 */
export async function snapshotPageDom(options: {
  url: string
  allowlist: AllowlistRuleInput[]
  storageStatePath?: string
  deviceMode?: 'pc' | 'h5-webkit'
}): Promise<DomSnapshot> {
  const browser =
    options.deviceMode === 'h5-webkit'
      ? await webkit.launch({ headless: true })
      : await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const context = await browser.newContext({
      ...(options.storageStatePath && existsSync(options.storageStatePath)
        ? { storageState: options.storageStatePath }
        : {}),
      ...(options.deviceMode === 'h5-webkit'
        ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 800 } }),
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    await page.route('**/*', async (route) => {
      const req = route.request()
      if (/^https?:/i.test(req.url()) && (req.isNavigationRequest() || req.resourceType() === 'fetch')) {
        if (!checkTargetUrl(req.url(), options.allowlist).ok) {
          await route.abort('blockedbyclient')
          return
        }
      }
      await route.continue()
    })
    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 20_000 })
    await page.waitForTimeout(800)
    const snap = await page.evaluate(() => {
      const isVisible = (el: Element): boolean => {
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
      }
      const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
        .filter(isVisible)
        .map((el) => (el.textContent || '').trim())
        .filter(Boolean)
        .slice(0, 15)
      const links = Array.from(document.querySelectorAll('a[href]'))
        .filter(isVisible)
        .map((el) => ({
          text: (el.textContent || '').trim().slice(0, 50),
          href: el.getAttribute('href') || '',
        }))
        .filter((l) => l.text || l.href)
        .slice(0, 30)
      const buttons = Array.from(document.querySelectorAll('button, [role="button"]'))
        .filter(isVisible)
        .map((el) => ((el as HTMLElement).innerText || el.getAttribute('aria-label') || '').trim().slice(0, 50))
        .filter(Boolean)
        .slice(0, 30)
      const inputs = Array.from(document.querySelectorAll('input, textarea, select'))
        .filter(isVisible)
        .map((el) => {
          const inp = el as HTMLInputElement
          const id = inp.id
          const lbl = id ? (document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent || '').trim() : ''
          return {
            type: inp.type || el.tagName.toLowerCase(),
            name: inp.name || '',
            placeholder: inp.placeholder || '',
            label: lbl || inp.getAttribute('aria-label') || '',
          }
        })
        .slice(0, 20)
      const textExcerpt = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1200)
      return {
        url: location.href,
        title: document.title || '',
        headings,
        links,
        buttons,
        inputs,
        textExcerpt,
      }
    })
    await context.close()
    return snap
  } finally {
    await browser.close().catch(() => undefined)
  }
}

export async function generateScriptFromGoal(
  rc: RouteContext,
  options: {
    goal: string
    nameHint?: string
    url: string
    dom: DomSnapshot
    existingScript?: string
    label: string
  },
): Promise<{ name: string; description: string; source: string; model: string }> {
  const { ctx } = rc
  if (!ctx.llm || !ctx.agentDefaultModel) {
    throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法执行 AI 录制/AI 回放')
  }
  const selection = ctx.agentDefaultModel.currentSelection()
  if (!selection?.provider || !selection?.model) {
    throw new HttpError(503, '未配置默认模型，请在宿主设置中选择模型后再试')
  }
  const prompt = [
    `目标测试站点：${options.url}`,
    `测试目标：${options.goal}`,
    options.nameHint ? `建议脚本名称：${options.nameHint}` : '',
    '',
    '真实页面 DOM 摘要（请严格基于以下真实元素生成定位器，不要凭空编造选择器）：',
    JSON.stringify(options.dom, null, 2),
    options.existingScript
      ? `\n参考原脚本意图（请结合上面最新 DOM 生成可稳健执行的回放脚本）：\n${options.existingScript.slice(0, 4000)}`
      : '',
    '',
    '脚本契约要求（违反将无法在沙箱执行）：',
    '1. 必须导出：export default async function ({ page, context, baseUrl, variables, step, assert }) { ... }',
    '2. 禁止任何 import / require / fs / child_process / process.env / eval。',
    '3. 每个关键操作用 await step("中文步骤名", async () => { ... }) 包裹，便于采集前后双截图与耗时拆分。',
    '4. 断言只能调用 assert(condition, "中文失败说明")，禁止使用 assert.ok / expect。',
    '5. 严禁硬编码明文密码或执行破坏性删除/重置操作。',
    '6. 只输出 JSON：{"name":"脚本名称","description":"简要说明（不得自称已实测通过）","source":"完整 TS 脚本代码"}。',
  ]
    .filter(Boolean)
    .join('\n')

  const data = await rc.services.callModelForJson({
    selection: { provider: selection.provider, model: selection.model },
    system: '你是资深 Playwright Web 自动化测试工程师，擅长基于真实 DOM 结构编写稳定、语义化的无头测试脚本。',
    prompt,
    temperature: 0.2,
    schema: aiScriptOutputSchema,
    label: options.label,
  })
  return {
    name: data.name,
    description: data.description,
    source: data.source,
    model: `${selection.provider}/${selection.model}`,
  }
}
