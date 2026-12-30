/**
 * dsh-testpilot 静态规范页、实验占位页与数据库/缺陷快速开始页。
 */
import type { ClientKit } from '../kit.js'

export function createGuidesSection(kit: ClientKit) {
  const {
    h,
    call,
    useLoad,
    navigateWorkbench,
    startTestModeAiTask,
    buildDbSqlAiTask,
    Button,
    PageHead,
    ErrorBanner,
    QuickStartGrid,
    StatCard,
  } = kit

  function DbQuickstartPage(): JSX.Element {
    const conns = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/db/connections'), [])
    const snippets = useLoad<{ items: Array<{ id: string }> }>(() => call('/tp/api/sqlsnippets'), [])
    const refresh = (): void => {
      conns.reload()
      snippets.reload()
    }
    const firstConn = conns.data?.items[0] ?? null
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: conns.error ?? snippets.error }),
      h(PageHead, {
        title: '快速开始',
        moduleId: 'db',
        subtitle: '连接本机数据库、查看表结构或用自然语言生成只读 SQL，下方展示当前数据资产概览。',
        actions: [
          h(Button, { key: 'refresh', size: 'sm', onClick: refresh }, '刷新'),
          h(
            Button,
            {
              key: 'ai',
              size: 'sm',
              onClick: () => {
                void startTestModeAiTask(buildDbSqlAiTask(firstConn, ''))
              },
            },
            'AI 生成 SQL',
          ),
          h(Button, { key: 'new', size: 'sm', onClick: () => navigateWorkbench('db', 'connections') }, '新建连接'),
        ],
      }),
      h(QuickStartGrid, {
        cards: [
          {
            title: '新建数据库连接',
            tag: '多引擎支持',
            desc: '按测试环境配置 MySQL / PostgreSQL / SQLite 连接并测试连通性。',
            cta: '去配置连接 →',
            onClick: () => navigateWorkbench('db', 'connections'),
          },
          {
            title: '浏览表结构与数据',
            tag: '数据库客户端',
            desc: '查看全部数据表、字段定义与实时表数据，支持按字段筛选与分页。',
            cta: '打开表结构 →',
            onClick: () => navigateWorkbench('db', 'schema'),
          },
          {
            title: '执行 SQL 与沉淀模板',
            tag: 'AI 辅助',
            desc: '运行只读 SQL 或用自然语言生成查询，常用语句一键另存为公共 SQL。',
            cta: '进入 SQL 查询 →',
            onClick: () => navigateWorkbench('db', 'sql-query'),
          },
        ],
      }),
      h('h2', { className: 'tp-section-heading' }, '数据资产概览'),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '数据库连接', value: conns.data?.items.length ?? 0 }),
        h(StatCard, { label: '公共 SQL 模板', value: snippets.data?.items.length ?? 0 }),
      ),
    )
  }

  /** 缺陷管理「快速开始」：新手引导 + 缺陷状态概览。 */
  function DefectQuickstartPage(): JSX.Element {
    const defects = useLoad<{ items: Array<{ id: string; status: string; severity?: string }> }>(
      () => call('/tp/api/defects'),
      [],
    )
    const items = defects.data?.items ?? []
    const openCount = items.filter((d) => d.status === 'open').length
    const progressCount = items.filter((d) => d.status === 'in_progress').length
    const doneCount = items.filter((d) => d.status === 'resolved' || d.status === 'closed').length
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: defects.error }),
      h(PageHead, {
        title: '快速开始',
        moduleId: 'defect',
        subtitle: '快速登记缺陷、从失败记录排查提单，或在下方查看当前缺陷处理进度。',
        actions: [
          h(Button, { key: 'refresh', size: 'sm', onClick: () => defects.reload() }, '刷新'),
          h(Button, { key: 'list', size: 'sm', onClick: () => navigateWorkbench('defect', 'defects') }, '查看缺陷列表'),
        ],
      }),
      h(QuickStartGrid, {
        cards: [
          {
            title: '登记或转提缺陷',
            tag: '缺陷列表',
            desc: '手工登记缺陷或从失败运行详情一键提单，支持列表与看板视图。',
            cta: '进入缺陷列表 →',
            onClick: () => navigateWorkbench('defect', 'defects'),
          },
          {
            title: '跟踪修复与复测闭环',
            tag: '测试模式',
            desc: '追踪状态流转并结合测试模式分析高风险模块与待回归清单。',
            cta: 'AI 分析缺陷 →',
            onClick: () => {
              void startTestModeAiTask({
                title: '请汇总并分析当前工作区的未关闭缺陷：',
                skill: 'failure-triage',
                instruction:
                  '请依据 `failure-triage` 技能的缺陷分析流程输出建议，具体要求如下：\n\n1. **风险分级**：按严重程度与所属模块梳理当前未关闭的高风险问题。\n2. **回归建议**：给出优先修复顺序及后续复测回归清单。',
                context: `- 缺陷总数：${items.length} 个（待处理 ${openCount} 个，处理中 ${progressCount} 个）`,
              })
            },
          },
        ],
      }),
      h('h2', { className: 'tp-section-heading' }, '数据资产概览'),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '缺陷总数', value: items.length }),
        h(StatCard, { label: '待处理', value: openCount }),
        h(StatCard, { label: '处理中', value: progressCount }),
        h(StatCard, { label: '已解决 / 关闭', value: doneCount }),
      ),
    )
  }

  return {
    DbQuickstartPage,
    DefectQuickstartPage,
  }
}
