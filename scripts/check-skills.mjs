import fs from 'node:fs'
import path from 'node:path'
import YAML from 'yaml'

const root = process.cwd()
const skillsDir = path.join(root, 'skills')
const toolsFile = fs.readFileSync(path.join(root, 'src/host/tools.ts'), 'utf8')
const cliFile = fs.readFileSync(path.join(root, 'src/cli/index.ts'), 'utf8')
const wbConfigFile = fs.readFileSync(path.join(root, 'src/client/workbench-config.ts'), 'utf8')

// 1. 解析 TOOL_NAMES（校验与 buildTools 同步）
const toolMatch = toolsFile.match(/export const TOOL_NAMES = \[([\s\S]*?)\] as const/)
if (!toolMatch) {
  console.error('无法从 src/host/tools.ts 解析 TOOL_NAMES')
  process.exit(1)
}
const validTools = new Set([...toolMatch[1].matchAll(/'([a-z][a-z0-9_]+)'/g)].map((m) => m[1]))

// 1.5 解析 CLI 真实命令与资源名
const cliResMatch = cliFile.match(/const RESOURCE_PATH:\s*Record<string,\s*string>\s*=\s*\{([\s\S]*?)\}/)
const validCliResources = new Set(
  cliResMatch
    ? [...cliResMatch[1].matchAll(/(?:'([a-z0-9-]+)'|([a-z0-9-]+))\s*:/g)].map((m) => m[1] || m[2])
    : [],
)
const validCliCommands = new Set(['query', 'draft', 'update', 'batch-create', 'audit-list', 'help'])
const TOOL_REF_PATTERN = /`((?:list|create|update|save|run|get|read|set|import|generate|analyze|inspect|delete)_[a-z0-9_]+)(?:\([^`]*\))?`/g
const CLI_REF_PATTERN = /node dist\/cli\/tp\.cjs\s+([a-z0-9-]+)(?:\s+([a-z0-9-]+))?/g

// 2. 解析页面入口 moduleId:pageId
const validPageIds = new Set([...wbConfigFile.matchAll(/\{\s*id:\s*'([a-z0-9-]+)'\s*,\s*labelKey:/g)].map((m) => m[1]))

const REQUIRED_FIELDS = [
  'name',
  'description',
  'whenToUse',
  'version',
  'tools',
  'outputSchema',
  'failureModes',
  'selfCheck',
  'entryPoints',
]

const entries = fs
  .readdirSync(skillsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
  .map((d) => d.name)
  .sort()

if (entries.length === 0) {
  console.error('skills/ 下未找到任何技能目录')
  process.exit(1)
}

let errors = 0
const fail = (file, msg) => {
  console.error(`✗ [${file}] ${msg}`)
  errors += 1
}

for (const dir of entries) {
  const file = path.join(skillsDir, dir, 'SKILL.md')
  if (!fs.existsSync(file)) {
    fail(dir, '缺少 SKILL.md')
    continue
  }
  const text = fs.readFileSync(file, 'utf8')
  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!fmMatch) {
    fail(dir, '缺少 YAML front matter')
    continue
  }
  let fm
  try {
    fm = YAML.parse(fmMatch[1])
  } catch (err) {
    fail(dir, `YAML front matter 解析失败：${err instanceof Error ? err.message : String(err)}`)
    continue
  }
  for (const field of REQUIRED_FIELDS) {
    if (fm?.[field] === undefined || fm?.[field] === null) {
      fail(dir, `front matter 缺少必填字段：${field}`)
    }
  }
  if (fm.name !== dir) {
    fail(dir, `front matter.name (${fm.name}) 与目录名 (${dir}) 不一致`)
  }
  if (!Array.isArray(fm.tools) || fm.tools.length === 0) {
    fail(dir, 'tools 必须是非空数组')
  } else {
    for (const tool of fm.tools) {
      if (!validTools.has(tool)) {
        fail(dir, `引用了不存在的工具：${tool}`)
      }
    }
  }
  if (!fm.outputSchema || typeof fm.outputSchema !== 'object') {
    fail(dir, 'outputSchema 必须是对象')
  }
  if (!Array.isArray(fm.failureModes) || fm.failureModes.length === 0) {
    fail(dir, 'failureModes 必须是非空数组')
  }
  if (!Array.isArray(fm.selfCheck) || fm.selfCheck.length === 0) {
    fail(dir, 'selfCheck 必须是非空数组')
  }
  if (!Array.isArray(fm.entryPoints) || fm.entryPoints.length === 0) {
    fail(dir, 'entryPoints 必须是非空数组')
  } else {
    for (const ep of fm.entryPoints) {
      const parts = String(ep).split(':')
      if (parts.length !== 2 || !validPageIds.has(parts[1])) {
        fail(dir, `entryPoints 存在无效页面入口：${ep}`)
      }
    }
  }

  const body = fmMatch[2]
  if (!body.includes('## 失败处理')) fail(dir, '正文缺少「## 失败处理」章节')
  if (!body.includes('## 自检清单')) fail(dir, '正文缺少「## 自检清单」章节')
  const posMatches = body.match(/###\s*正例/g) ?? []
  const negMatches = body.match(/###\s*反例/g) ?? []
  if (posMatches.length < 2) fail(dir, `正文至少需要 2 个「### 正例」，当前 ${posMatches.length}`)
  if (negMatches.length < 1) fail(dir, `正文至少需要 1 个「### 反例」，当前 ${negMatches.length}`)

  // 校验正文（剔除围栏代码块）中引用的工具名均在 src/host/tools.ts 中存在
  const bodyNoCodeBlocks = body.replace(/```[\s\S]*?```/g, '')
  for (const m of bodyNoCodeBlocks.matchAll(TOOL_REF_PATTERN)) {
    const toolName = m[1]
    if (!validTools.has(toolName)) {
      fail(dir, `正文引用了不存在或已删除的工具：${toolName}`)
    }
  }

  // 校验全文中引用的 CLI 命令与资源名与 src/cli/index.ts 一致
  for (const m of text.matchAll(CLI_REF_PATTERN)) {
    const cliCmd = m[1]
    const cliRes = m[2]
    if (!validCliCommands.has(cliCmd)) {
      fail(dir, `引用了不支持的 CLI 命令：node dist/cli/tp.cjs ${cliCmd}`)
    } else if ((cliCmd === 'query' || cliCmd === 'draft' || cliCmd === 'update') && cliRes && !validCliResources.has(cliRes)) {
      fail(dir, `引用了不支持的 CLI 资源名：node dist/cli/tp.cjs ${cliCmd} ${cliRes}`)
    }
  }
}

if (errors > 0) {
  console.error(`\n技能校验失败，共 ${errors} 处错误。`)
  process.exit(1)
}
console.log(`✓ check-skills 通过：${entries.length} 个技能校验全部合格（对照 ${validTools.size} 个 TestPilot 工具与 ${validPageIds.size} 个页面入口）。`)
