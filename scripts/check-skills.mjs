import fs from 'node:fs'
import path from 'node:path'
import YAML from 'yaml'

const root = process.cwd()
const skillsDir = path.join(root, 'skills')
const cliFile = fs.readFileSync(path.join(root, 'src/cli/index.ts'), 'utf8')
const wbConfigFile = fs.readFileSync(path.join(root, 'src/client/workbench-config.ts'), 'utf8')

// 1. 解析 CLI 真实命令、二级子命令与资源别名
const cliResMatch = cliFile.match(/const RESOURCE_PATH:\s*Record<string,\s*string>\s*=\s*\{([\s\S]*?)\}/)
if (!cliResMatch) {
  console.error('无法从 src/cli/index.ts 解析 RESOURCE_PATH')
  process.exit(1)
}
const validCliResources = new Set(
  [...cliResMatch[1].matchAll(/(?:'([a-z0-9-]+)'|([a-z0-9-]+))\s*:/g)].map((m) => m[1] || m[2]),
)

const cliSubMatch = cliFile.match(/const CLI_SUBCOMMANDS:\s*Record<string,\s*string\[\]>\s*=\s*\{([\s\S]*?)\}/)
if (!cliSubMatch) {
  console.error('无法从 src/cli/index.ts 解析 CLI_SUBCOMMANDS')
  process.exit(1)
}
const validSubcommands = new Map()
for (const m of cliSubMatch[1].matchAll(/(?:'([a-z0-9-]+)'|([a-z0-9-]+))\s*:\s*\[([^\]]*)\]/g)) {
  const cmd = m[1] || m[2]
  const subs = [...m[3].matchAll(/'([a-z0-9-]+)'/g)].map((s) => s[1])
  validSubcommands.set(cmd, new Set(subs))
}

const RESOURCE_COMMANDS = new Set(['query', 'draft', 'update', 'status'])
const CLI_INVOCATION_PATTERN = /`tp\s+([a-z0-9-]+)(?:\s+([a-z0-9-]+))?(?:[^`]*)`/g
const STALE_RELATIVE_CLI_PATTERN = /node\s+dist\/cli\/tp\.cjs/g
const VERBOSE_SHIM_CALL_PATTERN = /~\/\.cache\/dsh-testpilot\/bin\/tp(?:\.cjs)?\s+[a-z0-9-]+/g

// 2. 已彻底下线的旧内置工具名黑名单（防止在 Skill / 系统提示词 / 界面联动提示词中回流）
const RETIRED_TOOL_NAMES = new Set([
  'list_documents',
  'read_document',
  'save_doc_normalized_draft',
  'list_test_points',
  'create_test_points',
  'list_test_cases',
  'create_test_cases',
  'set_status',
  'list_interfaces',
  'create_interfaces',
  'update_interface',
  'import_interfaces',
  'run_interface',
  'generate_cases_for_interface',
  'generate_cases_for_scenario',
  'list_clarifications',
  'create_clarifications',
  'analyze_run',
  'list_defects',
  'create_defect',
  'update_defect_status',
  'get_source_overview',
  'list_runs',
  'get_run',
  'list_db_connections',
  'inspect_db_schema',
  'run_sql',
  'save_sql_snippet',
  'run_web_case',
  'run_scenario',
  'create_web_case',
  'create_app_case',
  'list_business_rules',
  'list_case_specs',
  'list_dependencies',
  'create_scenario',
])
const RETIRED_TOOL_REGEX = new RegExp(`\\b(${[...RETIRED_TOOL_NAMES].join('|')})\\b`, 'g')

// 3. 解析页面入口 moduleId:pageId
const validPageIds = new Set([...wbConfigFile.matchAll(/\{\s*id:\s*'([a-z0-9-]+)'\s*,\s*labelKey:/g)].map((m) => m[1]))

const REQUIRED_FIELDS = [
  'name',
  'description',
  'whenToUse',
  'version',
  'cli',
  'outputSchema',
  'failureModes',
  'selfCheck',
  'entryPoints',
]

let errors = 0
const fail = (file, msg) => {
  console.error(`✗ [${file}] ${msg}`)
  errors += 1
}

function validateCliPair(scopeLabel, cmd, second) {
  if (!validSubcommands.has(cmd)) {
    fail(scopeLabel, `引用了不支持的 CLI 命令：tp ${cmd}`)
    return
  }
  if (RESOURCE_COMMANDS.has(cmd)) {
    if (second && !second.startsWith('-') && !validCliResources.has(second)) {
      fail(scopeLabel, `引用了不支持的 CLI 资源名：tp ${cmd} ${second}`)
    }
    return
  }
  const allowedSubs = validSubcommands.get(cmd)
  if (allowedSubs && allowedSubs.size > 0 && second && !second.startsWith('-') && !allowedSubs.has(second)) {
    fail(scopeLabel, `引用了不支持的 CLI 子命令：tp ${cmd} ${second}`)
  }
}

function validateTextCliAndRetiredTools(scopeLabel, text, opts = {}) {
  if (STALE_RELATIVE_CLI_PATTERN.test(text)) {
    STALE_RELATIVE_CLI_PATTERN.lastIndex = 0
    fail(scopeLabel, '存在失效的相对路径调用 `node dist/cli/tp.cjs`，请改用短命令 `tp`')
  }
  STALE_RELATIVE_CLI_PATTERN.lastIndex = 0

  if (opts.forbidVerbosePath && VERBOSE_SHIM_CALL_PATTERN.test(text)) {
    VERBOSE_SHIM_CALL_PATTERN.lastIndex = 0
    fail(scopeLabel, '存在冗长路径调用 `~/.cache/dsh-testpilot/bin/tp <cmd>`，请统一简写为全局命令 `tp <cmd>`')
  }
  VERBOSE_SHIM_CALL_PATTERN.lastIndex = 0

  const noCodeBlocks = text.replace(/```[\s\S]*?```/g, '')
  for (const m of noCodeBlocks.matchAll(RETIRED_TOOL_REGEX)) {
    fail(scopeLabel, `残留了已下线的内置工具名：${m[1]}`)
  }

  for (const m of noCodeBlocks.matchAll(CLI_INVOCATION_PATTERN)) {
    validateCliPair(scopeLabel, m[1], m[2])
  }
}

const entries = fs
  .readdirSync(skillsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
  .map((d) => d.name)
  .sort()

if (entries.length === 0) {
  console.error('skills/ 下未找到任何技能目录')
  process.exit(1)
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
  if (fm.tools !== undefined) {
    fail(dir, 'CLI-first 模式下 front matter 不应再声明已下线的 tools 字段，请改用 cli 字段')
  }
  if (!Array.isArray(fm.cli) || fm.cli.length === 0) {
    fail(dir, 'cli 必须是非空数组')
  } else {
    for (const entry of fm.cli) {
      const parts = String(entry).trim().split(/\s+/)
      validateCliPair(dir, parts[0], parts[1])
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

  validateTextCliAndRetiredTools(dir, text, { forbidVerbosePath: true })
}

// 4. 同步校验模板、系统提示词与界面 AI 联动提示词，确保全仓无旧工具名、无失效相对路径与冗长路径
for (const [extraRel, forbidVerbosePath] of [
  ['skills/_TEMPLATE.md', true],
  ['src/host/preset-agent.ts', true],
  ['src/client/prompts.ts', true],
]) {
  const full = path.join(root, extraRel)
  if (fs.existsSync(full)) {
    validateTextCliAndRetiredTools(extraRel, fs.readFileSync(full, 'utf8'), { forbidVerbosePath })
  }
}

if (errors > 0) {
  console.error(`\n技能与 CLI 契约校验失败，共 ${errors} 处错误。`)
  process.exit(1)
}
console.log(
  `✓ check-skills 通过：${entries.length} 个技能 + 提示词校验全部合格（CLI-first，对照 ${validSubcommands.size} 组 CLI 命令、${validCliResources.size} 个资源别名与 ${validPageIds.size} 个页面入口）。`,
)
