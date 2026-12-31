/**
 * A9 接口自动化：批量/多子代理 AI 用例生成提示词与分片（对应缺陷：单接口单会话、缺只读预执行与四节汇总约束）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createPromptBuilders, aiTaskPrompt } from '../../src/client/prompts.ts'
import { splitGenerationShards } from '../../src/client/modules/api/generation-batch.ts'

test('splitGenerationShards：按请求会话数连续均分且不产生空组', () => {
  assert.deepEqual(splitGenerationShards([], 3), [])
  assert.deepEqual(splitGenerationShards(['a', 'b', 'c'], 2), [['a', 'b'], ['c']])
  assert.deepEqual(splitGenerationShards(['a', 'b', 'c', 'd', 'e'], 3), [['a', 'b'], ['c', 'd'], ['e']])
  assert.deepEqual(splitGenerationShards(['a', 'b'], 5), [['a'], ['b']])
  assert.deepEqual(splitGenerationShards(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], 3), [
    ['a', 'b', 'c'],
    ['d', 'e', 'f'],
    ['g', 'h'],
  ])
})

test('buildInterfaceBatchAiTask：批量提示词含查重复用、团队规范、四节汇总与只读/未执行约束', async () => {
  const calls = []
  const builders = createPromptBuilders(async (path, init) => {
    calls.push(`${init?.method ?? 'GET'} ${path}`)
    if (path.startsWith('/tp/api/case-specs')) {
      return {
        items: [
          {
            id: 'CS-001',
            version: 3,
            title: '团队规范',
            fields: { title: { required: true, rule: '标题简洁' }, steps: { rule: '包含操作步骤' } },
          },
        ],
      }
    }
    if (path.startsWith('/tp/api/api-specs')) return { items: [] }
    if (path.startsWith('/tp/api/cases')) {
      return {
        items: [
          { id: 'TC-001', interfaceId: 'API-100', title: '已有正常场景' },
          { id: 'TC-002', interfaceId: 'API-200', title: '已有异常场景' },
          { id: 'TC-003', interfaceId: 'API-100', title: '已有边界场景' },
          { id: 'TC-004', interfaceId: 'API-300', title: '其他接口用例' },
        ],
      }
    }
    throw new Error(`unexpected path ${path}`)
  })
  const task = await builders.buildInterfaceBatchAiTask([
    { id: 'API-100', name: '查商品', method: 'GET', path: '/api/goods', module: '商品', protocol: 'http' },
    { id: 'API-200', name: '建订单', method: 'POST', path: '/api/orders', module: '订单' },
  ])
  assert.equal(task.skill, 'api-case-orchestration')
  assert.match(task.title, /请为以下 2 个接口批量生成或复用测试用例草稿/)
  assert.match(task.instruction, /本次生成应用已确认规范 CS-001（v3，团队规范）/)
  assert.match(task.instruction, /caseSpecId: "CS-001"/)
  assert.match(task.instruction, /逐个接口处理/)
  assert.match(task.instruction, /已有覆盖的场景优先复用/)
  assert.match(task.instruction, /不重复创建/)
  assert.match(task.instruction, /api-case-orchestration/)
  assert.match(task.instruction, /已生成\/复用/)
  assert.match(task.instruction, /预执行结果/)
  assert.match(task.instruction, /缺依据项/)
  assert.match(task.instruction, /未执行项/)
  assert.match(task.context, /API-100（查商品）｜GET \/api\/goods｜模块 商品｜协议 http/)
  assert.match(task.context, /已有关联用例 2 条（TC-001 已有正常场景；TC-003 已有边界场景）/)
  assert.match(task.context, /API-200（建订单）｜POST \/api\/orders｜模块 订单｜协议 http/)
  assert.match(task.context, /已有关联用例 1 条（TC-002 已有异常场景）/)
  assert.match(task.context, /团队用例规范摘要（字段级）：标题：标题简洁（必填）/)
  assert.deepEqual(calls.sort(), [
    'GET /tp/api/api-specs?status=published',
    'GET /tp/api/case-specs?status=confirmed',
    'GET /tp/api/cases',
    'GET /tp/api/public-specs?status=confirmed',
  ])
  const prompt = aiTaskPrompt(task)
  assert.match(prompt, /api-case-orchestration/)
  assert.match(prompt, /缺依据项/)
})

test('buildInterfaceBatchAiTask：无团队规范时也提示未配置而非编造规范', async () => {
  const builders = createPromptBuilders(async (path) => {
    if (path.startsWith('/tp/api/case-specs')) return { items: [] }
    if (path.startsWith('/tp/api/api-specs')) return { items: [] }
    return { items: [] }
  })
  const task = await builders.buildInterfaceBatchAiTask([
    { id: 'API-100', name: '查商品', method: 'GET', path: '/api/goods' },
  ])
  assert.match(task.instruction, /当前工作区未配置已确认的团队规范/)
  assert.doesNotMatch(task.instruction, /CS-001/)
})

test('A17 接口测试规范：按模块适用范围固定引用已发布版本并忽略草稿（单接口 / 批量 / 流程）', async () => {
  const calls = []
  const builders = createPromptBuilders(async (path) => {
    calls.push(path)
    if (path.startsWith('/tp/api/case-specs')) return { items: [] }
    if (path.startsWith('/tp/api/api-specs')) {
      return {
        items: [
          {
            id: 'ASPEC-1',
            version: 2,
            title: '订单统一响应',
            category: 'response_status',
            scope: '订单',
            content: '创建成功返回 HTTP 201，业务 code=0。',
            status: 'published',
          },
          {
            id: 'ASPEC-2',
            version: 1,
            title: '商品鉴权',
            category: 'auth_dependency',
            scope: '商品',
            content: '必须携带 Bearer Token。',
            status: 'published',
          },
          {
            id: 'ASPEC-3',
            version: 1,
            title: '未发布草稿',
            category: 'general_business',
            scope: '',
            content: '草稿不得进入提示词。',
            status: 'draft',
          },
        ],
      }
    }
    if (path.startsWith('/tp/api/cases')) return { items: [] }
    throw new Error(`unexpected path ${path}`)
  })

  const batch = await builders.buildInterfaceBatchAiTask([
    { id: 'API-1', name: '建订单', method: 'POST', path: '/orders', module: '订单' },
  ])
  assert.match(batch.instruction, /本次任务必须引用以下已发布生效版本：ASPEC-1 v2/)
  assert.match(batch.instruction, /不得在会话内修改或发布规范/)
  assert.match(batch.context, /ASPEC-1 v2｜订单统一响应/)
  assert.match(batch.context, /创建成功返回 HTTP 201，业务 code=0。/)
  assert.doesNotMatch(batch.instruction, /ASPEC-2 v1/)
  assert.doesNotMatch(batch.instruction, /ASPEC-3/)
  assert.match(batch.context, /适用接口规范 ASPEC-1 v2/)
  assert.doesNotMatch(batch.context, /商品鉴权/)

  calls.length = 0
  const flow = await builders.buildFlowInventoryAiTask({
    modules: ['订单'],
    interfaceCount: 1,
    scenarioCount: 0,
  })
  assert.match(flow.instruction, /本次任务必须引用以下已发布生效版本：ASPEC-1 v2/)
  assert.match(flow.context, /ASPEC-1 v2｜订单统一响应/)
  assert.doesNotMatch(flow.context, /ASPEC-2 v1/)
  assert.ok(calls.includes('/tp/api/api-specs?status=published'))
})
