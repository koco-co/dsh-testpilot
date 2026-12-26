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

// 2. 已彻底下线的旧内置工具名黑名单（防止在 Skill / references / 系统提示词 / 界面联动提示词中回流）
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
  'list_function_modules',
  'create_function_modules',
  'list_business_rules',
  'create_business_rules',
  'list_case_specs',
  'list_dependencies',
  'create_scenario',
  'get_overview',
])
const RETIRED_TOOL_REGEX = new RegExp(`\\b(${[...RETIRED_TOOL_NAMES].join('|')})\\b`, 'g')

// 3. 精确解析 MODULES 中的完整 moduleId:pageId 合法页面入口（杜绝如 app:report 错链漏检）
const validEntryPoints = new Set()
const modulesBlockMatch = wbConfigFile.match(/export const MODULES:\s*WorkbenchModuleDef\[\]\s*=\s*\[([\s\S]*)\]\s*$/)
if (!modulesBlockMatch) {
  console.error('无法从 src/client/workbench-config.ts 解析 MODULES')
  process.exit(1)
}
const moduleChunks = modulesBlockMatch[1].split(/\n  \{\n    id:\s*'/).slice(1)
for (const chunk of moduleChunks) {
  const modIdMatch = chunk.match(/^([a-z0-9-]+)'/)
  if (!modIdMatch) continue
  const modId = modIdMatch[1]
  for (const pm of chunk.matchAll(/\{\s*id:\s*'([a-z0-9-]+)'\s*,\s*labelKey:/g)) {
    validEntryPoints.add(`${modId}:${pm[1]}`)
  }
}
if (validEntryPoints.size === 0) {
  console.error('未能从 MODULES 解析出任何合法 moduleId:pageId 页面入口')
  process.exit(1)
}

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

// 4. 按技能隔离的正例代码块禁写 API（仅检查反例章节之前的代码块，防止误教不存在的 Runner 方法）
const SKILL_POSITIVE_FORBIDDEN_CODE = {
  'app-automation': [
    { pattern: /\bdriver\.sendKeys\s*\(/, reason: 'app-runner 无 driver.sendKeys，请改用 driver.setValue' },
    { pattern: /\bdriver\.isDisplayed\s*\(/, reason: 'app-runner 顶层无 driver.isDisplayed，请改用 driver.$(sel).isDisplayed()' },
    { pattern: /\bdriver\.getCurrentPackage\s*\(/, reason: 'app-runner 未透传 driver.getCurrentPackage' },
    { pattern: /'\{\{[a-zA-Z0-9_]+\}\}'|"\{\{[a-zA-Z0-9_]+\}\}"/, reason: 'APP 脚本中应从 variables.<key> 读取变量，而非模板字符串字面量' },
  ],
  'web-automation': [
    { pattern: /\bassert\.ok\s*\(/, reason: 'web-runner 的 assert 为纯函数 assert(cond, msg)，不支持 assert.ok' },
    { pattern: /\bassert\.equal\s*\(/, reason: 'web-runner 的 assert 为纯函数 assert(cond, msg)，不支持 assert.equal' },
  ],
}

const MAX_SKILL_LINES = 220
const MIN_DESCRIPTION_LENGTH = 40

let errors = 0
let checkedRefs = 0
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

// 4.5 校验 8 技能跨技能触发边界自检矩阵：每个技能一行一列，非对角格必须给出明确归属/移交条件
const boundaryMatrixFile = 'docs/reference/skill-trigger-boundaries.md'
const boundaryMatrixPath = path.join(root, boundaryMatrixFile)
if (!fs.existsSync(boundaryMatrixPath)) {
  fail(boundaryMatrixFile, '缺少 8 技能跨技能触发边界自检矩阵')
} else {
  const matrixText = fs.readFileSync(boundaryMatrixPath, 'utf8')
  const tableRows = matrixText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|') && line.endsWith('|'))
    .map((line) => line.slice(1, -1).split('|').map((cell) => cell.trim()))
  const cleanCell = (cell) => cell.replace(/`/g, '').trim()
  const headerIndex = tableRows.findIndex((row) => cleanCell(row[0]) === '当前命中 \\ 相邻技能')
  if (headerIndex < 0) {
    fail(boundaryMatrixFile, '找不到「当前命中 \\ 相邻技能」矩阵表头')
  } else {
    const header = tableRows[headerIndex].slice(1).map(cleanCell)
    if (header.length !== entries.length || header.some((name, i) => name !== entries[i])) {
      fail(boundaryMatrixFile, `矩阵表头应恰好按序包含 ${entries.length} 个技能，当前为：${header.join(', ')}`)
    }
    const matrixRows = tableRows
      .slice(headerIndex + 1)
      .filter((row) => !row.slice(1).every((cell) => /^:?-+:?$/.test(cell)))
      .filter((row) => row.some(Boolean))
    const seenRows = new Set()
    for (const row of matrixRows) {
      const rowName = cleanCell(row[0])
      if (!entries.includes(rowName)) {
        fail(boundaryMatrixFile, `矩阵出现未知技能行：${rowName}`)
        continue
      }
      if (seenRows.has(rowName)) fail(boundaryMatrixFile, `矩阵技能行重复：${rowName}`)
      seenRows.add(rowName)
      if (row.length !== entries.length + 1) {
        fail(boundaryMatrixFile, `技能 ${rowName} 行应有 ${entries.length} 个相邻边界格，当前 ${row.length - 1}`)
        continue
      }
      const selfIndex = entries.indexOf(rowName)
      row.slice(1).forEach((rawCell, i) => {
        const cell = cleanCell(rawCell)
        if (i === selfIndex) {
          if (!cell.startsWith('—')) fail(boundaryMatrixFile, `技能 ${rowName} 对角格应标记「— 本技能」`)
        } else {
          if (cell.length < 4 || cell === '—') fail(boundaryMatrixFile, `技能 ${rowName} → ${entries[i]} 边界为空，需写明归属或移交条件`)
        }
      })
    }
    for (const name of entries) {
      if (!seenRows.has(name)) fail(boundaryMatrixFile, `矩阵缺少技能行：${name}`)
    }
    if (!matrixText.includes('## 触发前自检')) fail(boundaryMatrixFile, '矩阵缺少「## 触发前自检」使用说明')
  }
}

for (const dir of entries) {
  const skillRoot = path.join(skillsDir, dir)
  const file = path.join(skillRoot, 'SKILL.md')
  if (!fs.existsSync(file)) {
    fail(dir, '缺少 SKILL.md')
    continue
  }
  const text = fs.readFileSync(file, 'utf8')
  const lineCount = text.split('\n').length
  if (lineCount > MAX_SKILL_LINES) {
    fail(dir, `SKILL.md 共 ${lineCount} 行，超过精炼上限（${MAX_SKILL_LINES} 行），请将细则下沉至 references/`)
  }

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
  if (typeof fm.description !== 'string' || fm.description.trim().length < MIN_DESCRIPTION_LENGTH) {
    fail(dir, `description 过短（需 ≥ ${MIN_DESCRIPTION_LENGTH} 字），应写明能力、主动触发场景与非适用边界`)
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
      if (!validEntryPoints.has(String(ep))) {
        fail(dir, `entryPoints 存在无效页面入口（全路径校验）：${ep}`)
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

  // 5. 校验正例代码块不含已知错误 Runner API
  const forbiddenRules = SKILL_POSITIVE_FORBIDDEN_CODE[dir]
  if (forbiddenRules) {
    const positiveSection = body.split(/###\s*反例/)[0] ?? body
    for (const block of positiveSection.matchAll(/```[a-z]*\n([\s\S]*?)```/g)) {
      const code = block[1]
      for (const rule of forbiddenRules) {
        if (rule.pattern.test(code)) {
          fail(dir, `正例代码块违反 Runner 契约：${rule.reason}`)
        }
      }
    }
  }

  // 6. 校验 references/ 渐进式披露文件链接完整性与无孤儿文件
  const linkedRefs = new Set()
  for (const m of body.matchAll(/\]\((references\/[a-zA-Z0-9._/-]+)\)/g)) {
    const rel = m[1]
    linkedRefs.add(rel)
    const target = path.join(skillRoot, rel)
    if (!fs.existsSync(target)) {
      fail(dir, `引用了不存在的参考文件：${rel}`)
    }
  }
  const refsDir = path.join(skillRoot, 'references')
  if (fs.existsSync(refsDir)) {
    const refFiles = fs
      .readdirSync(refsDir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith('.md'))
      .map((d) => `references/${d.name}`)
      .sort()
    for (const rel of refFiles) {
      checkedRefs += 1
      if (!linkedRefs.has(rel)) {
        fail(dir, `存在未被 SKILL.md 引用的孤儿参考文件：${rel}`)
      }
      const refText = fs.readFileSync(path.join(skillRoot, rel), 'utf8')
      validateTextCliAndRetiredTools(`${dir}/${rel}`, refText, { forbidVerbosePath: true })
    }
  }
}

// 7. 同步校验模板、系统提示词、界面联动提示词与仓库协作技能
function collectTsFiles(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(full))
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(path.relative(root, full))
    }
  }
  return out.sort()
}

const clientModuleFiles = collectTsFiles(path.join(root, 'src/client/modules'))
for (const [extraRel, forbidVerbosePath] of [
  ['skills/_TEMPLATE.md', true],
  ['src/host/preset-agent.ts', true],
  ['src/client/prompts.ts', true],
  ...clientModuleFiles.map((rel) => [rel, true]),
  ['.agents/skills/test-arena/SKILL.md', true],
]) {
  const full = path.join(root, extraRel)
  if (fs.existsSync(full)) {
    validateTextCliAndRetiredTools(extraRel, fs.readFileSync(full, 'utf8'), { forbidVerbosePath })
  }
}

// 8. 静态孤儿检查：防止 src/client/prompts.ts 出现未被任何模块调用的 build* 提示词构建器
const promptsFile = fs.readFileSync(path.join(root, 'src/client/prompts.ts'), 'utf8')
const promptBuilders = new Set()
const returnBlockMatch = promptsFile.match(/return\s*\{([^}]*)\}\s*\n\}/)
if (returnBlockMatch) {
  for (const m of returnBlockMatch[1].matchAll(/\b(build[A-Za-z0-9_]+)\b/g)) {
    promptBuilders.add(m[1])
  }
}
for (const m of promptsFile.matchAll(/^export\s+(?:async\s+)?function\s+(build[A-Za-z0-9_]+)\s*\(/gm)) {
  promptBuilders.add(m[1])
}
if (promptBuilders.size === 0) {
  fail('prompts.ts', '未能解析出任何 build* 提示词构建器')
} else {
  const callerSources = ['src/client/client.tsx', ...clientModuleFiles]
    .map((rel) => fs.readFileSync(path.join(root, rel), 'utf8'))
    .join('\n')
  for (const name of [...promptBuilders].sort()) {
    const callPattern = new RegExp(`\\b${name}\\s*\\(`)
    if (!callPattern.test(callerSources)) {
      fail('prompts.ts', `检测到未被任何前端模块调用的孤儿提示词构建器：${name}`)
    }
  }
}

if (errors > 0) {
  console.error(`\n技能与 CLI 契约校验失败，共 ${errors} 处错误。`)
  process.exit(1)
}
console.log(
  `✓ check-skills 通过：${entries.length} 个技能 + ${checkedRefs} 份 references + ${entries.length}×${entries.length} 跨技能触发边界自检矩阵 + ${promptBuilders.size} 个 prompts.ts 构建器 + 提示词/靶场技能校验全部合格（CLI-first，对照 ${validSubcommands.size} 组 CLI 命令、${validCliResources.size} 个资源别名与 ${validEntryPoints.size} 个完整页面入口）。`,
)
