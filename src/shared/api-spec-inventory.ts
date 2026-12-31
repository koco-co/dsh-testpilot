/**
 * 接口测试规范：从项目知识库（文档 / 经验 / 业务规则）盘点候选规范（A17）。
 * 纯函数，Host 路由与测试共用；只做确定性规则抽取，不调用模型、不落库。
 */
import { API_SPEC_CATEGORIES, API_SPEC_CATEGORY_LABELS, type ApiSpecSourceRef } from './entities/contracts.js'

export type ApiSpecCategory = (typeof API_SPEC_CATEGORIES)[number]
export type ApiSpecKnowledgeKind = ApiSpecSourceRef['kind']

export interface ApiSpecKnowledgeSource {
  kind: ApiSpecKnowledgeKind
  id: string
  title: string
  content: string
}

export interface ApiSpecCandidate {
  title: string
  category: ApiSpecCategory
  content: string
  source: 'knowledge'
  sourceRefs: ApiSpecSourceRef[]
}

export interface ApiSpecInventory {
  candidates: ApiSpecCandidate[]
  scanned: { docs: number; experiences: number; rules: number }
}

const CATEGORY_PATTERNS: Record<ApiSpecCategory, RegExp> = {
  response_status:
    /HTTP\s*状态码|状态码|响应码|业务\s*code|统一响应|响应结构|响应格式|JSON\s*包裹|错误码|traceId|status\s*code/i,
  assertions: /断言|校验|必须同时|预期|响应时间|延迟|必含|同时检查|必须返回|不得返回|返回.*(?:字段|结构)/i,
  auth_dependency: /认证|鉴权|Authorization|Bearer|Token|Cookie|登录态|权限|依赖关系|前置依赖/i,
  signing_encryption: /签名|加密|解密|HMAC|SHA-?256|AES|RSA|MD5|验签|防篡改|时间戳/i,
  general_business: /业务约定|通用约定|统一约定|命名规范|分页|幂等|必填|业务规则|字段命名|统一返回|时间格式/i,
}

const CATEGORY_ORDER = new Map<ApiSpecCategory, number>(API_SPEC_CATEGORIES.map((category, index) => [category, index]))
const KIND_ORDER: Record<ApiSpecKnowledgeKind, number> = { doc: 0, rule: 1, experience: 2 }

function linesOf(content: string): string[] {
  return content
    .split(/\r?\n|[。！？!?；;]+/)
    .map((line) => line.replace(/^\s*(?:[-*#>]+|\d+[.、)])\s*/, '').trim())
    .filter(Boolean)
}

function excerptOf(text: string, max = 220): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export function buildApiSpecInventory(input: {
  docs: ApiSpecKnowledgeSource[]
  experiences: ApiSpecKnowledgeSource[]
  rules: ApiSpecKnowledgeSource[]
}): ApiSpecInventory {
  const candidates: ApiSpecCandidate[] = []
  const seen = new Set<string>()
  const sources = [...input.docs, ...input.rules, ...input.experiences].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id),
  )
  for (const source of sources) {
    const title = source.title.trim() || '未命名来源'
    const lines = linesOf(source.content)
    if (lines.length === 0) continue
    const ordered = [...API_SPEC_CATEGORIES].sort((a, b) => (CATEGORY_ORDER.get(a) ?? 0) - (CATEGORY_ORDER.get(b) ?? 0))
    for (const category of ordered) {
      const pattern = CATEGORY_PATTERNS[category]
      const matched = lines.filter((line) => pattern.test(line))
      if (matched.length === 0) continue
      const content = matched.join('\n').trim().slice(0, 50000)
      const key = `${category}:${content.replace(/\s+/g, ' ').toLocaleLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      candidates.push({
        title: `${title.slice(0, 92)}：${API_SPEC_CATEGORY_LABELS[category]}`.slice(0, 120),
        category,
        content,
        source: 'knowledge',
        sourceRefs: [{ kind: source.kind, id: source.id, title, excerpt: excerptOf(content) }],
      })
    }
  }
  return {
    candidates,
    scanned: {
      docs: input.docs.length,
      experiences: input.experiences.length,
      rules: input.rules.length,
    },
  }
}
