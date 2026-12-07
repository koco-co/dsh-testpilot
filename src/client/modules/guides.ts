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
    QaInfoTip,
    QaNavButton,
    QaButton,
    PageHead,
    ErrorBanner,
    QuickStartGrid,
    StatCard,
  } = kit

  /** 静态规范页：用于展示测试规范、公共规范与数据库设计约定。 */
  function StaticGuidePage(props: {
    title: string
    subtitle: string
    sections: Array<{ heading: string; items: string[] }>
    links?: Array<{ label: string; moduleId: string; pageId: string }>
  }): JSX.Element {
    return h(
      'div',
      { className: 'qa-stack', style: { gap: 16 } },
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, props.title, h(QaInfoTip, { text: props.subtitle })),
          props.links && props.links.length > 0
            ? h(
                'div',
                { className: 'qa-row' },
                props.links.map((link) => h(QaNavButton, { key: `${link.moduleId}:${link.pageId}`, moduleId: link.moduleId, pageId: link.pageId, size: 'sm' }, link.label)),
              )
            : null,
        ),
        h(
          'div',
          { style: { padding: '18px 20px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 14 } },
          props.sections.map((section, idx) =>
            h(
              'div',
              {
                key: section.heading,
                style: {
                  border: '.5px solid var(--dsw-alias-border-l2,#e5e7eb)',
                  borderRadius: 14,
                  background: 'var(--dsw-alias-bg-layer-1,#fafafa)',
                  padding: '16px 18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                },
              },
              h(
                'div',
                { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                h('span', { className: 'qa-qs-step-badge' }, String(idx + 1)),
                h('h4', { style: { margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--dsw-alias-label-primary,#161616)' } }, section.heading),
              ),
              h(
                'ul',
                { style: { margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary,#555)' } },
                section.items.map((item, index) => h('li', { key: index }, item)),
              ),
            ),
          ),
        ),
      ),
    )
  }

  function ApiStandardsPage(): JSX.Element {
    return h(StaticGuidePage, {
      title: '测试规范',
      subtitle: '接口自动化的命名、断言与安全约定',
      sections: [
        { heading: '命名与结构', items: ['接口名称用「动词 + 业务对象」，如「创建订单」；', '接口按 tags 归入模块，模块名与功能模块保持一致；', '节点流按业务动作命名，如「下单主流程」「取消订单」。'] },
        { heading: '断言约定', items: ['成功用例至少断言 HTTP 状态码与一个业务字段；', '失败用例必须断言错误码/错误信息，不依赖纯状态码；', '抽取变量用于后续步骤时，用 JSONPath 从响应读取，禁止硬编码。'] },
        { heading: '执行与安全', items: ['只允许执行回环地址或白名单环境，默认仅本机；', '环境密钥用凭据引用，执行记录自动脱敏；', '批量与写操作有并发上限（3）与二次确认。'] },
      ],
      links: [{ label: '去接口管理', moduleId: 'api', pageId: 'interfaces' }, { label: '去测试用例', moduleId: 'api', pageId: 'cases' }],
    })
  }

  function TSuiteStandardsPage(): JSX.Element {
    return h(StaticGuidePage, {
      title: '公共规范',
      subtitle: '测试设计、评审与追溯的统一约定',
      sections: [
        { heading: '需求与规则', items: ['每个业务规则必须能追溯到功能需求与测试点；', '规则编号 BR-xxx 与需求段号在描述中互相引用；', '歧义点先登记待澄清事项，澄清后再补用例。'] },
        { heading: '测试设计', items: ['功能模块 → 业务规则 → 测试点 → 测试用例四级追溯；', '优先级 P0 覆盖主流程，P1 覆盖边界，P2/P3 覆盖异常组合；', 'AI 生成内容一律先草稿，人工评审通过后生效。'] },
        { heading: '评审与效率', items: ['用例状态：草稿 → 已就绪 → 弃用；评审结论独立记录；', '覆盖审计按模块查看规则/测试点/用例的缺口与草稿比例。'] },
      ],
      links: [{ label: '去功能需求', moduleId: 'testsuite', pageId: 'function-modules' }, { label: '去测试点', moduleId: 'testsuite', pageId: 'testpoints' }],
    })
  }

  function DbDesignPage(): JSX.Element {
    return h(StaticGuidePage, {
      title: '数据库设计',
      subtitle: '数据库测试的数据准备、字段映射与只读查询约定。',
      sections: [
        { heading: '表结构映射', items: ['在「数据库连接」登记测试库后，按表建立字段映射与断言模板；', '表名/字段名变更必须同步更新映射与受影响接口。'] },
        { heading: '断言约定', items: ['查询默认只读，禁止 UPDATE/DELETE（写操作仅限显式授权）；', '断言结果只保存字段级差异，敏感字段需脱敏；', '批量造数通过夹具登记，不直接写业务库。'] },
      ],
      links: [{ label: '去数据库连接', moduleId: 'db', pageId: 'connections' }],
    })
  }

  function PlannedPage(props: {
    title: string
    reason: string
    now: string[]
    links?: Array<{ label: string; moduleId: string; pageId: string }>
  }): JSX.Element {
    return h(
      'div',
      { className: 'qa-stack' },
      h(
        'div',
        { className: 'qa-panel qa-planned', 'aria-label': props.title + '（实验性）' },
        h('div', { className: 'qa-planned-head' }, h('span', { className: 'qa-exp-badge' }, '实验性'), h('span', { className: 'qa-planned-kicker' }, props.title + ' · 实验阶段')),
        h('p', { className: 'qa-planned-reason' }, props.reason),
        h(
          'div',
          { className: 'qa-planned-now' },
          h('strong', null, '当前可以直接使用的能力'),
          h('ul', null, props.now.map((line, index) => h('li', { key: index }, line))),
        ),
        props.links && props.links.length > 0
          ? h(
              'div',
              { className: 'qa-planned-links' },
              props.links.map((link) =>
                h(QaNavButton, { key: link.moduleId + ':' + link.pageId, moduleId: link.moduleId, pageId: link.pageId, size: 'sm' }, link.label),
              ),
            )
          : null,
        h('p', { className: 'qa-hint' }, '该能力依赖外部执行环境，当前处于实验阶段，建议优先使用上方已就绪的功能。'),
      ),
    )
  }

  function DbQuickstartPage(): JSX.Element {
    const conns = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/qa/api/db/connections'), [])
    const snippets = useLoad<{ items: Array<{ id: string }> }>(() => call('/qa/api/sqlsnippets'), [])
    const refresh = (): void => {
      conns.reload()
      snippets.reload()
    }
    const firstConn = conns.data?.items[0] ?? null
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: conns.error ?? snippets.error }),
      h(PageHead, {
        title: '快速开始',
        subtitle: '连接本机数据库、查看表结构或用自然语言生成只读 SQL，下方展示当前数据资产概览。',
        actions: [
          h(QaButton, { key: 'refresh', size: 'sm', onClick: refresh }, '刷新'),
          h(QaButton, { key: 'ai', size: 'sm', onClick: () => { void startTestModeAiTask(buildDbSqlAiTask(firstConn, '')) } }, 'AI 生成 SQL'),
          h(QaButton, { key: 'new', size: 'sm', variant: 'primary', onClick: () => navigateWorkbench('db', 'connections') }, '新建连接'),
        ],
      }),
      h(QuickStartGrid, {
        cards: [
          { title: '新建数据库连接', tag: '多引擎支持', desc: '按测试环境配置 MySQL / PostgreSQL / SQLite 连接并测试连通性。', cta: '去配置连接 →', onClick: () => navigateWorkbench('db', 'connections') },
          { title: '浏览表结构与数据', tag: '数据库客户端', desc: '查看全部数据表、字段定义与实时表数据，支持按字段筛选与分页。', cta: '打开表结构 →', onClick: () => navigateWorkbench('db', 'schema') },
          { title: '执行 SQL 与沉淀模板', tag: 'AI 辅助', desc: '运行只读 SQL 或用自然语言生成查询，常用语句一键另存为公共 SQL。', cta: '进入 SQL 查询 →', onClick: () => navigateWorkbench('db', 'sql-query') },
        ],
      }),
      h('h2', { className: 'qa-section-heading' }, '数据资产概览'),
      h(
        'div',
        { className: 'qa-grid' },
        h(StatCard, { label: '数据库连接', value: conns.data?.items.length ?? 0, hint: '当前可用的只读数据库连接数' }),
        h(StatCard, { label: '公共 SQL 模板', value: snippets.data?.items.length ?? 0, hint: '已沉淀的可复用查询与校验模板' }),
      ),
    )
  }

  /** 缺陷管理「快速开始」：新手引导 + 缺陷状态概览。 */
  function DefectQuickstartPage(): JSX.Element {
    const defects = useLoad<{ items: Array<{ id: string; status: string; severity?: string }> }>(() => call('/qa/api/defects'), [])
    const items = defects.data?.items ?? []
    const openCount = items.filter((d) => d.status === 'open').length
    const progressCount = items.filter((d) => d.status === 'in_progress').length
    const doneCount = items.filter((d) => d.status === 'resolved' || d.status === 'closed').length
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: defects.error }),
      h(PageHead, {
        title: '快速开始',
        subtitle: '快速登记缺陷、从失败记录排查提单，或在下方查看当前缺陷处理进度。',
        actions: [
          h(QaButton, { key: 'refresh', size: 'sm', onClick: () => defects.reload() }, '刷新'),
          h(QaButton, { key: 'list', size: 'sm', onClick: () => navigateWorkbench('defect', 'defects') }, '查看缺陷列表'),
        ],
      }),
      h(QuickStartGrid, {
        cards: [
          { title: '登记或转提缺陷', tag: '缺陷列表', desc: '手工登记缺陷或从失败运行详情一键提单，支持列表与看板视图。', cta: '进入缺陷列表 →', onClick: () => navigateWorkbench('defect', 'defects') },
          { title: '跟踪修复与复测闭环', tag: '测试模式', desc: '追踪状态流转并结合测试模式分析高风险模块与待回归清单。', cta: 'AI 分析缺陷 →', onClick: () => { void startTestModeAiTask({ title: '请汇总并分析当前工作区的未关闭缺陷：', skill: 'qa-failure-triage', instruction: '请依据 `qa-failure-triage` 技能的缺陷分析流程输出建议，具体要求如下：\n\n1. **风险分级**：按严重程度与所属模块梳理当前未关闭的高风险问题。\n2. **回归建议**：给出优先修复顺序及后续复测回归清单。', context: `- 缺陷总数：${items.length} 个（待处理 ${openCount} 个，处理中 ${progressCount} 个）` }) } },
        ],
      }),
      h('h2', { className: 'qa-section-heading' }, '数据资产概览'),
      h(
        'div',
        { className: 'qa-grid' },
        h(StatCard, { label: '缺陷总数', value: items.length, hint: '当前项目累计登记的缺陷' }),
        h(StatCard, { label: '待处理', value: openCount, hint: '等待定位与认领的缺陷' }),
        h(StatCard, { label: '处理中', value: progressCount, hint: '正在修复或验证中的缺陷' }),
        h(StatCard, { label: '已解决 / 关闭', value: doneCount, hint: '已完成修复并关闭的缺陷' }),
      ),
    )
  }

  return {
    StaticGuidePage,
    ApiStandardsPage,
    TSuiteStandardsPage,
    DbDesignPage,
    PlannedPage,
    DbQuickstartPage,
    DefectQuickstartPage,
  }
}
