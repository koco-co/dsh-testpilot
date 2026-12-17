/**
 * Android 控件树真实抓取与 XML 解析（adb uiautomator dump）。
 *
 * 零外部 XML 依赖：直接解析 uiautomator 输出的 `<node ...>` 层级标签，
 * 提取语义定位器所需的关键属性（resource-id / content-desc / text / class / bounds / clickable 等）。
 */
import { execTextCommand } from './exec.js'

export interface AndroidUiNode {
  class: string
  resourceId: string
  text: string
  contentDesc: string
  packageName?: string
  bounds?: string
  clickable: boolean
  enabled?: boolean
  scrollable?: boolean
  depth: number
  index: number
}

const DEFAULT_MAX_NODES = 300
const ANDROID_UI_DUMP_PATH = '/data/local/tmp/tp_window_dump.xml'

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10)
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : ''
    })
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g
  let match: RegExpExecArray | null
  while ((match = re.exec(attrText)) !== null) {
    attrs[match[1]] = decodeXmlEntities(match[2])
  }
  return attrs
}

/**
 * 解析 Android `uiautomator dump` 产生的 XML 文本为扁平化带深度的控件节点列表。
 * 对空文本、非 XML 噪声前缀（如 "UI hierchary dumped to: ..."）具备容错性。
 */
export function parseAndroidUiHierarchyXml(xml: string, maxNodes = DEFAULT_MAX_NODES): AndroidUiNode[] {
  if (!xml || typeof xml !== 'string') return []
  const start = xml.indexOf('<hierarchy')
  const slice = start >= 0 ? xml.slice(start) : xml
  const nodes: AndroidUiNode[] = []
  let depth = 0
  const tagRe = /<\/?node\b[^>]*\/?>/g
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(slice)) !== null) {
    const token = match[0]
    if (token.startsWith('</node')) {
      depth = Math.max(0, depth - 1)
      continue
    }
    const selfClosing = token.endsWith('/>')
    const attrPart = token.slice('<node'.length, selfClosing ? -2 : -1)
    const attrs = parseAttributes(attrPart)
    if (nodes.length < maxNodes) {
      nodes.push({
        class: attrs['class'] ?? 'android.view.View',
        resourceId: attrs['resource-id'] ?? '',
        text: attrs['text'] ?? '',
        contentDesc: attrs['content-desc'] ?? '',
        ...(attrs['package'] ? { packageName: attrs['package'] } : {}),
        ...(attrs['bounds'] ? { bounds: attrs['bounds'] } : {}),
        clickable: attrs['clickable'] === 'true',
        ...(attrs['enabled'] !== undefined ? { enabled: attrs['enabled'] === 'true' } : {}),
        ...(attrs['scrollable'] !== undefined ? { scrollable: attrs['scrollable'] === 'true' } : {}),
        depth,
        index: nodes.length,
      })
    }
    if (!selfClosing) {
      depth += 1
    }
  }
  return nodes
}

export interface DumpAndroidUiTreeResult {
  nodes: AndroidUiNode[]
  rawLength: number
}

/**
 * 调用插件自管 adb 从在线设备/模拟器实时拉取并解析当前前台窗口的控件树。
 */
export async function dumpAndroidUiTree(
  adbPath: string,
  serial: string,
  env?: NodeJS.ProcessEnv,
  maxNodes = DEFAULT_MAX_NODES,
): Promise<DumpAndroidUiTreeResult> {
  const dump = await execTextCommand(
    adbPath,
    ['-s', serial, 'shell', 'uiautomator', 'dump', ANDROID_UI_DUMP_PATH],
    { timeoutMs: 12_000, env },
  )
  if (dump.code !== 0) {
    const reason = (dump.stderr || dump.stdout || 'uiautomator dump 执行失败').trim()
    throw new Error(`抓取设备控件树失败：${reason}`)
  }
  const read = await execTextCommand(
    adbPath,
    ['-s', serial, 'exec-out', 'cat', ANDROID_UI_DUMP_PATH],
    { timeoutMs: 8_000, env },
  )
  // 清理设备端临时文件，不阻塞主返回
  void execTextCommand(adbPath, ['-s', serial, 'shell', 'rm', '-f', ANDROID_UI_DUMP_PATH], {
    timeoutMs: 3_000,
    env,
  }).catch(() => undefined)
  if (read.code !== 0 || !read.stdout.includes('<hierarchy')) {
    const reason = (read.stderr || read.stdout || '未能读取到有效 XML 控件树').trim().slice(0, 200)
    throw new Error(`读取设备控件树 XML 失败：${reason}`)
  }
  const nodes = parseAndroidUiHierarchyXml(read.stdout, maxNodes)
  return { nodes, rawLength: read.stdout.length }
}
