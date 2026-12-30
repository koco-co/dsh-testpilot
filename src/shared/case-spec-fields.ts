/** 团队用例规范字段键与字段级覆盖文案（host / client 共用纯函数，不依赖 zod）。 */

/** 规范覆盖的 10 个核心字段（标题、前置条件、操作步骤、预期结果、优先级、标签、模块归属、数据构造、清理步骤、禁止模式）。 */
export const CASE_SPEC_FIELD_KEYS = [
  'title',
  'precondition',
  'steps',
  'expected',
  'priority',
  'tags',
  'module',
  'dataSetup',
  'cleanup',
  'forbidden',
] as const

export type CaseSpecFieldKey = (typeof CASE_SPEC_FIELD_KEYS)[number]

/** 用例规范字段的中文名（宿主提示词、前端表单与 AI 提示词共用）。 */
export const CASE_SPEC_FIELD_LABELS: Record<CaseSpecFieldKey, string> = {
  title: '标题',
  precondition: '前置条件',
  steps: '操作步骤',
  expected: '预期结果',
  priority: '优先级',
  tags: '标签',
  module: '模块归属',
  dataSetup: '数据构造',
  cleanup: '清理步骤',
  forbidden: '禁止模式',
}

/**
 * 将用例记录的团队规范覆盖字段渲染为可读文案（#112）。
 * 无团队规范或历史记录缺覆盖字段时按空数组兼容处理，不推断未记录的来源。
 */
export function caseSpecCoverageLabel(item: {
  caseSpecId?: string | null
  caseSpecCoveredFields?: readonly string[] | null
}): string {
  if (!item.caseSpecId) return '全部按内置规范'
  const covered = new Set<CaseSpecFieldKey>()
  for (const key of item.caseSpecCoveredFields ?? []) {
    if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(CASE_SPEC_FIELD_LABELS, key)) {
      covered.add(key as CaseSpecFieldKey)
    }
  }
  if (covered.size === 0) return '全部按内置规范'
  const names = CASE_SPEC_FIELD_KEYS.filter((key) => covered.has(key)).map((key) => CASE_SPEC_FIELD_LABELS[key])
  const rest = CASE_SPEC_FIELD_KEYS.length - covered.size
  return rest > 0 ? `${names.join('、')}（其余 ${rest} 项按内置规范）` : names.join('、')
}

/** 插件内置用例规范（未配置团队规范时 AI 生成用例的兜底标准），以 Markdown 展示。 */
export const BUILTIN_CASE_SPEC_MARKDOWN = `## 内置用例规范

未配置团队用例规范时，AI 按以下标准生成用例；团队规范覆盖的字段优先，未覆盖字段回退到本规范。

| 字段 | 规则 | 示例 |
| :-- | :-- | :-- |
| 标题 | 「模块 + 场景 + 预期」，一句话说清验证点，不含序号与前后空格 | 登录：密码错误时提示账号或密码不正确 |
| 前置条件 | 列出账号、权限、环境与初始数据，每条一行 | 已注册账号 test01；账号状态为启用 |
| 操作步骤 | 编号步骤，一步一个动作，使用「点击 / 输入 / 选择」等明确动词 | 1. 打开登录页 2. 输入错误密码 3. 点击「登录」 |
| 预期结果 | 与步骤一一对应，可观察、可断言，避免「正常」「成功」等模糊表述 | 页面提示「账号或密码不正确」，未跳转 |
| 优先级 | P0 核心阻塞 / P1 重要边界 / P2 一般异常 / P3 边缘场景 | P1 |
| 标签 | 按特性与阶段打标，如 冒烟、回归、安全 | 回归, 登录 |
| 模块归属 | 必须绑定已登记的功能模块（MOD-xxx）与测试点 | MOD-001 |
| 数据构造 | 说明测试数据来源与构造方式，敏感数据使用脱敏样例 | 通过接口创建临时账号 |
| 清理步骤 | 用例产生的数据需可回收，写明清理动作 | 删除临时账号 |
| 禁止模式 | 不写「同上」「略」「按需求」等省略式描述；不在步骤中堆叠多个验证点 | — |

### 覆盖维度

- **正常主流程**：核心业务路径可达成
- **边界值**：长度、范围、空值与临界值
- **异常与容错**：非法输入、网络与依赖异常
- **安全与越权**：权限边界、注入与敏感信息
- **兼容与并发**：多端、多浏览器与并发操作
`
