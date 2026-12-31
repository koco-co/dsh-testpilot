/**
 * dsh-testpilot Web Client SVG 图标工厂（按钮图标、顶部模块图标、左侧子菜单精确语义图标）。
 */
import type React from 'react'

export function createIconHelpers(h: typeof React.createElement) {
  function inferButtonIcon(label: React.ReactNode): JSX.Element | null {
    if (typeof label !== 'string') return null
    const text = label.trim()
    if (!text) return null
    const wrap = (path: React.ReactNode): JSX.Element =>
      h(
        'span',
        { className: 'tp-btn-icon', 'aria-hidden': 'true' },
        h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none' }, path),
      )
    if (/^(刷新|重新读取|重新加载)/.test(text)) {
      return wrap([
        h('path', {
          key: 'a',
          d: 'M13.2 8a5.2 5.2 0 1 1-1.3-3.45',
          stroke: 'currentColor',
          strokeWidth: 1.45,
          strokeLinecap: 'round',
        }),
        h('path', {
          key: 'b',
          d: 'M12.8 2.4v2.6h-2.6',
          stroke: 'currentColor',
          strokeWidth: 1.45,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      ])
    }
    if (/^(\+?\s*)?(新建|新增|添加|登记)/.test(text)) {
      return wrap(
        h('path', { d: 'M8 3.2v9.6M3.2 8h9.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      )
    }
    if (/^(查询|执行查询|搜索|检索)/.test(text)) {
      return wrap([
        h('circle', { key: 'c', cx: 7.2, cy: 7.2, r: 4.2, stroke: 'currentColor', strokeWidth: 1.45 }),
        h('path', {
          key: 'p',
          d: 'M10.4 10.4L13.4 13.4',
          stroke: 'currentColor',
          strokeWidth: 1.45,
          strokeLinecap: 'round',
        }),
      ])
    }
    if (/^(导入|上传)/.test(text)) {
      return wrap([
        h('path', {
          key: 'a',
          d: 'M8 2.8v7.2M5.2 7.2L8 10l2.8-2.8',
          stroke: 'currentColor',
          strokeWidth: 1.45,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
        h('path', { key: 'b', d: 'M3 12.6h10', stroke: 'currentColor', strokeWidth: 1.45, strokeLinecap: 'round' }),
      ])
    }
    if (/^导出/.test(text)) {
      return wrap([
        h('path', {
          key: 'a',
          d: 'M8 10V2.8M5.2 5.6L8 2.8l2.8 2.8',
          stroke: 'currentColor',
          strokeWidth: 1.45,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
        h('path', { key: 'b', d: 'M3 12.6h10', stroke: 'currentColor', strokeWidth: 1.45, strokeLinecap: 'round' }),
      ])
    }
    if (/^(AI|整理需求|在测试模式)/.test(text)) {
      return wrap(
        h('path', {
          d: 'M8 2.2l1.35 3.65L13 7.2l-3.65 1.35L8 12.2l-1.35-3.65L3 7.2l3.65-1.35L8 2.2z',
          stroke: 'currentColor',
          strokeWidth: 1.35,
          strokeLinejoin: 'round',
        }),
      )
    }
    return null
  }

  /** 组件层：按钮（primary / 默认描边 / 危险），统一几何、图标与禁用态。 */

  // 双箭头：与宿主自带的「侧栏」图标区分开。collapsed=true 表示当前已收起，点击展开（»）。
  const SidebarToggleIcon = (collapsed: boolean): JSX.Element =>
    h(
      'svg',
      { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
      collapsed
        ? h('path', {
            d: 'M3.5 4.5L7 8L3.5 11.5M8.5 4.5L12 8L8.5 11.5',
            stroke: 'currentColor',
            strokeWidth: 1.4,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          })
        : h('path', {
            d: 'M12.5 4.5L9 8L12.5 11.5M7.5 4.5L4 8L7.5 11.5',
            stroke: 'currentColor',
            strokeWidth: 1.4,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
    )

  const renderModuleIcon = (moduleId: string): JSX.Element => {
    const common = {
      className: 'tp-nav-ico',
      width: 14,
      height: 14,
      viewBox: '0 0 16 16',
      fill: 'none',
      'aria-hidden': 'true',
    } as const
    switch (moduleId) {
      case 'testsuite':
        return h(
          'svg',
          common,
          h('rect', { x: 3, y: 2.2, width: 10, height: 11.6, rx: 1.8, stroke: 'currentColor', strokeWidth: 1.3 }),
          h('path', {
            d: 'M5.5 6.2h5M5.5 9.2l1.4 1.4 3.2-3.2',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      case 'api':
        return h(
          'svg',
          common,
          h('path', {
            d: 'M6 4.5L3 8l3 3.5M10 4.5L13 8l-3 3.5M8.8 3.2L7.2 12.8',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      case 'web':
        return h(
          'svg',
          common,
          h('circle', { cx: 8, cy: 8, r: 5.8, stroke: 'currentColor', strokeWidth: 1.3 }),
          h('path', {
            d: 'M2.5 8h11M8 2.2c1.6 1.7 2.3 3.7 2.3 5.8S9.6 12.1 8 13.8M8 2.2C6.4 3.9 5.7 5.9 5.7 8s.7 4.1 2.3 5.8',
            stroke: 'currentColor',
            strokeWidth: 1.2,
          }),
        )
      case 'app':
        return h(
          'svg',
          common,
          h('rect', { x: 4.3, y: 1.8, width: 7.4, height: 12.4, rx: 1.8, stroke: 'currentColor', strokeWidth: 1.3 }),
          h('path', { d: 'M7 11.8h2', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        )
      case 'perf':
        return h(
          'svg',
          common,
          h('path', {
            d: 'M2.5 11.5a5.8 5.8 0 1111 0',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
          }),
          h('path', { d: 'M8 10.5l2.8-3.2', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
          h('circle', { cx: 8, cy: 10.8, r: 1, fill: 'currentColor' }),
        )
      case 'db':
        return h(
          'svg',
          common,
          h('ellipse', { cx: 8, cy: 4.2, rx: 5, ry: 2, stroke: 'currentColor', strokeWidth: 1.3 }),
          h('path', {
            d: 'M3 4.2v7.6c0 1.1 2.2 2 5 2s5-.9 5-2V4.2M3 8c0 1.1 2.2 2 5 2s5-.9 5-2',
            stroke: 'currentColor',
            strokeWidth: 1.3,
          }),
        )
      case 'defect':
        return h(
          'svg',
          common,
          h('ellipse', { cx: 8, cy: 9, rx: 3.4, ry: 4.2, stroke: 'currentColor', strokeWidth: 1.3 }),
          h('path', {
            d: 'M6 4.8L4.8 3M10 4.8L11.2 3M2.5 8h2M11.5 8h2M3 11.5l1.8-.8M13 11.5l-1.8-.8',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
          }),
        )
      default:
        return h('svg', common, h('circle', { cx: 8, cy: 8, r: 5.5, stroke: 'currentColor', strokeWidth: 1.3 }))
    }
  }

  const renderSubmenuIcon = (pageId: string): JSX.Element => {
    const common = {
      className: 'tp-nav-ico',
      width: 13.5,
      height: 13.5,
      viewBox: '0 0 16 16',
      fill: 'none',
      'aria-hidden': 'true',
    } as const
    switch (pageId) {
      case 'quickstart':
        // 火箭快速开始
        return h(
          'svg',
          common,
          h('path', {
            d: 'M9.8 2.4c1.9 0 3.6 1.7 3.8 3.6-1.2 1.8-2.9 3.5-4.7 4.7l-2.1-.6-1.5-1.5-.6-2.1C6 4.7 7.7 3 9.8 2.4z',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M5.2 10.8l-2 2M6.8 12.4l-1.4 1.4',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
        )
      case 'overview':
        // 仪表概览
        return h(
          'svg',
          common,
          h('rect', { x: 2.3, y: 2.3, width: 5, height: 5, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('rect', { x: 8.7, y: 2.3, width: 5, height: 3.4, rx: 1.1, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('rect', { x: 8.7, y: 7.2, width: 5, height: 6.5, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('rect', { x: 2.3, y: 8.8, width: 5, height: 4.9, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.25 }),
        )
      case 'parity':
        // 功能对齐工作台
        return h(
          'svg',
          common,
          h('rect', { x: 2.3, y: 2.5, width: 11.4, height: 11, rx: 2, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M5 6h6M5 8.5h6M5 11h3.5',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
        )
      case 'case-specs':
        // 规范清单尺标
        return h(
          'svg',
          common,
          h('rect', { x: 2.6, y: 2.4, width: 10.8, height: 11.2, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M5.2 6h5.6M5.2 8.5h4.2M5.2 11h2.8',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
        )
      case 'settings':
        // 齿轮设置
        return h(
          'svg',
          common,
          h('circle', { cx: 8, cy: 8, r: 2.2, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M8 2.2v1.4M8 12.4v1.4M2.2 8h1.4M12.4 8h1.4M3.9 3.9l1 1M11.1 11.1l1 1M12.1 3.9l-1 1M4.9 11.1l-1 1',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
        )
      // 项目知识库
      case 'docs':
        // 折角文档
        return h(
          'svg',
          common,
          h('path', {
            d: 'M4 2.2h5.2L12.5 5.5v8.3H4V2.2z',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M9 2.2v3.3h3.5M6 8.2h4M6 10.7h3',
            stroke: 'currentColor',
            strokeWidth: 1.2,
            strokeLinecap: 'round',
          }),
        )
      case 'experience':
        // 灯泡
        return h(
          'svg',
          common,
          h('path', {
            d: 'M5.6 10.6c-.9-.8-1.5-2-1.5-3.2a3.9 3.9 0 117.8 0c0 1.2-.6 2.4-1.5 3.2-.4.4-.6.9-.6 1.4H6.2c0-.5-.2-1-.6-1.4z',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinejoin: 'round',
          }),
          h('path', { d: 'M6.5 13.8h3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
        )

      // 测试设计
      case 'function-modules':
        // 四宫格模块
        return h(
          'svg',
          common,
          h('rect', { x: 2.3, y: 2.3, width: 4.7, height: 4.7, rx: 1, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('rect', { x: 9, y: 2.3, width: 4.7, height: 4.7, rx: 1, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('rect', { x: 2.3, y: 9, width: 4.7, height: 4.7, rx: 1, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('rect', { x: 9, y: 9, width: 4.7, height: 4.7, rx: 1, stroke: 'currentColor', strokeWidth: 1.25 }),
        )
      case 'business-rules':
        // 盾牌规则
        return h(
          'svg',
          common,
          h('path', {
            d: 'M8 2l5 2v4c0 3.2-2.1 5.3-5 6.2C5.1 13.3 3 11.2 3 8V4l5-2z',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M5.8 8l1.5 1.5 3-3',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      case 'testpoints':
        // 靶心
        return h(
          'svg',
          common,
          h('circle', { cx: 8, cy: 8, r: 5.5, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('circle', { cx: 8, cy: 8, r: 2.8, stroke: 'currentColor', strokeWidth: 1.2 }),
          h('circle', { cx: 8, cy: 8, r: 0.9, fill: 'currentColor' }),
        )
      case 'cases':
        // 清单打勾
        return h(
          'svg',
          common,
          h('rect', { x: 2.6, y: 2.5, width: 10.8, height: 11, rx: 1.8, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M5.2 6.4l1.3 1.3 2.5-2.5M5.2 10.4h5.6',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      case 'clarifications':
        // 问号气泡
        return h(
          'svg',
          common,
          h('path', {
            d: 'M3 3.2h10a1.4 1.4 0 011.4 1.4v6a1.4 1.4 0 01-1.4 1.4H7.2L4.2 14v-2H3a1.4 1.4 0 01-1.4-1.4v-6A1.4 1.4 0 013 3.2z',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M6.8 6.4a1.3 1.3 0 012.4.6c0 .8-1.2 1-1.2 1.8',
            stroke: 'currentColor',
            strokeWidth: 1.2,
            strokeLinecap: 'round',
          }),
          h('circle', { cx: 8, cy: 10.2, r: 0.65, fill: 'currentColor' }),
        )

      // 代码分析
      case 'change-impact':
        // 闪电影响
        return h(
          'svg',
          common,
          h('path', {
            d: 'M9 2L3.8 8.8h4L7 14l5.2-6.8h-4L9 2z',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinejoin: 'round',
          }),
        )

      // 质量与覆盖
      case 'traceability':
        // 链路链接
        return h(
          'svg',
          common,
          h('path', {
            d: 'M6.6 9.4l2.8-2.8M6.5 11.5l-1.2 1.2a2.4 2.4 0 01-3.4-3.4l1.2-1.2M9.5 4.5l1.2-1.2a2.4 2.4 0 013.4 3.4l-1.2 1.2',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
        )
      case 'connections':
        // 数据库圆柱
        return h(
          'svg',
          common,
          h('ellipse', { cx: 8, cy: 4, rx: 4.8, ry: 1.9, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M3.2 4v8c0 1.1 2.1 1.9 4.8 1.9s4.8-.8 4.8-1.9V4M3.2 8c0 1.1 2.1 1.9 4.8 1.9s4.8-.8 4.8-1.9',
            stroke: 'currentColor',
            strokeWidth: 1.25,
          }),
        )
      case 'settings-data':
        // 归档存储箱
        return h(
          'svg',
          common,
          h('rect', { x: 2.2, y: 2.8, width: 11.6, height: 3, rx: 0.9, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M3.4 5.8v6.6a1.2 1.2 0 001.2 1.2h6.8a1.2 1.2 0 001.2-1.2V5.8M6.4 9h3.2',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
        )

      // 接口自动化
      case 'interfaces':
        // 接口端点/代码尖括号
        return h(
          'svg',
          common,
          h('path', {
            d: 'M5.4 4.6L2.4 8l3 3.4M10.6 4.6L13.6 8l-3 3.4M8.7 3.5L7.3 12.5',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      case 'dependency-graph':
        // 依赖拓扑节点
        return h(
          'svg',
          common,
          h('circle', { cx: 3.8, cy: 8, r: 1.6, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('circle', { cx: 12.2, cy: 4.2, r: 1.6, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('circle', { cx: 12.2, cy: 11.8, r: 1.6, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', { d: 'M5.4 7.3l5.2-2.4M5.4 8.7l5.2 2.4', stroke: 'currentColor', strokeWidth: 1.2 }),
        )
      case 'specs':
        // 规范清单/检查表
        return h(
          'svg',
          common,
          h('rect', { x: 3.2, y: 2.4, width: 9.6, height: 11.2, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M5.6 5.4h4.8M5.6 8h4.8M5.6 10.6l1.2 1.2 2.2-2.4',
            stroke: 'currentColor',
            strokeWidth: 1.2,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      case 'flow':
      case 'flows':
        // 业务流程图
        return h(
          'svg',
          common,
          h('rect', { x: 2.2, y: 2.8, width: 4.2, height: 3.8, rx: 1, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('rect', { x: 9.6, y: 9.4, width: 4.2, height: 3.8, rx: 1, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M6.4 4.7h2.2a1 1 0 011 1v3.7',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
        )
      case 'fixtures':
        // 夹具立方体
        return h(
          'svg',
          common,
          h('path', {
            d: 'M8 2.2l5 2.7v6.2l-5 2.7-5-2.7V4.9L8 2.2z',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinejoin: 'round',
          }),
          h('path', { d: 'M3 4.9L8 7.6l5-2.7M8 7.6v6.2', stroke: 'currentColor', strokeWidth: 1.2 }),
        )
      case 'environments':
      case 'env':
        // 地球环境
        return h(
          'svg',
          common,
          h('circle', { cx: 8, cy: 8, r: 5.5, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M2.7 8h10.6M8 2.5c1.5 1.6 2.2 3.5 2.2 5.5S9.5 11.9 8 13.5M8 2.5C6.5 4.1 5.8 6 5.8 8s.7 3.9 2.2 5.5',
            stroke: 'currentColor',
            strokeWidth: 1.15,
          }),
        )
      case 'suites':
      case 'suite':
        // 堆叠套件
        return h(
          'svg',
          common,
          h('path', {
            d: 'M8 2.5l5.4 2.8L8 8.1 2.6 5.3 8 2.5z',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M2.6 8.2L8 11l5.4-2.8M2.6 10.9L8 13.7l5.4-2.8',
            stroke: 'currentColor',
            strokeWidth: 1.2,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      case 'plans':
        // 日历执行计划
        return h(
          'svg',
          common,
          h('rect', { x: 2.4, y: 3.4, width: 11.2, height: 10, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M5.4 2v2.4M10.6 2v2.4M2.4 6.6h11.2M6.4 9.8h3.2',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
        )
      case 'reports':
      case 'report':
        // 柱状报告图
        return h(
          'svg',
          common,
          h('path', {
            d: 'M3.4 12.8V8.8M8 12.8V4.2M12.6 12.8V6.6',
            stroke: 'currentColor',
            strokeWidth: 1.5,
            strokeLinecap: 'round',
          }),
        )

      // Web / APP 专属
      case 'devices':
        // 手机设备
        return h(
          'svg',
          common,
          h('rect', { x: 4.5, y: 2, width: 7, height: 12, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', { d: 'M7.2 11.6h1.6', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }),
        )
      case 'device-workbench':
        // 投屏工作台
        return h(
          'svg',
          common,
          h('rect', { x: 2.2, y: 3, width: 11.6, height: 8, rx: 1.4, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', { d: 'M5.6 13.4h4.8M8 11v2.4', stroke: 'currentColor', strokeWidth: 1.25, strokeLinecap: 'round' }),
        )
      case 'env-simulator':
        // 芯片模拟器
        return h(
          'svg',
          common,
          h('rect', { x: 4.4, y: 4.4, width: 7.2, height: 7.2, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M6.4 2.2v2.2M9.6 2.2v2.2M6.4 11.6v2.2M9.6 11.6v2.2M2.2 6.4h2.2M2.2 9.6h2.2M11.6 6.4h2.2M11.6 9.6h2.2',
            stroke: 'currentColor',
            strokeWidth: 1.2,
            strokeLinecap: 'round',
          }),
        )
      case 'serial-suites':
        // 顺序串行列表
        return h(
          'svg',
          common,
          h('path', {
            d: 'M6 4.2h7.4M6 8h7.4M6 11.8h7.4',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
          }),
          h('circle', { cx: 3.4, cy: 4.2, r: 0.9, fill: 'currentColor' }),
          h('circle', { cx: 3.4, cy: 8, r: 0.9, fill: 'currentColor' }),
          h('circle', { cx: 3.4, cy: 11.8, r: 0.9, fill: 'currentColor' }),
        )

      // 性能测试专属
      case 'collectors':
        // 心电监控波形
        return h(
          'svg',
          common,
          h('path', {
            d: 'M2 8.2h2.6l1.7-4.4 2.6 8.4 1.8-4H14',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      case 'datasets':
      case 'schema':
        // 数据表格
        return h(
          'svg',
          common,
          h('rect', { x: 2.4, y: 3, width: 11.2, height: 10, rx: 1.5, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', { d: 'M2.4 6.4h11.2M6.8 6.4V13', stroke: 'currentColor', strokeWidth: 1.2 }),
        )
      case 'scenarios':
        // 性能火焰/仪表
        return h(
          'svg',
          common,
          h('path', {
            d: 'M2.5 11.4a5.5 5.5 0 1111 0',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
          h('path', { d: 'M8 10.6l2.6-3', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }),
          h('circle', { cx: 8, cy: 10.8, r: 1, fill: 'currentColor' }),
        )
      case 'records':
        // 趋势折线图
        return h(
          'svg',
          common,
          h('path', {
            d: 'M2.5 12.6h11M3.4 10.2l3-3 2.4 2 3.8-4.4',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M10.4 4.8h2.2V7',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )

      // 数据库配置专属
      case 'sql-query':
        // 终端命令 >_
        return h(
          'svg',
          common,
          h('rect', { x: 2.2, y: 2.8, width: 11.6, height: 10.4, rx: 1.8, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M5 6.4L7.2 8.2 5 10M8.4 10h2.8',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )

      // 缺陷管理
      case 'defects':
        // 缺陷虫子
        return h(
          'svg',
          common,
          h('ellipse', { cx: 8, cy: 9, rx: 3.3, ry: 4, stroke: 'currentColor', strokeWidth: 1.25 }),
          h('path', {
            d: 'M6.1 4.9L4.9 3.1M9.9 4.9l1.2-1.8M2.6 8.2h2M11.4 8.2h2M3.2 11.4l1.6-.7M12.8 11.4l-1.6-.7',
            stroke: 'currentColor',
            strokeWidth: 1.25,
            strokeLinecap: 'round',
          }),
        )

      default:
        return h('svg', common, h('circle', { cx: 8, cy: 8, r: 2.4, stroke: 'currentColor', strokeWidth: 1.3 }))
    }
  }

  return { inferButtonIcon, SidebarToggleIcon, renderModuleIcon, renderSubmenuIcon }
}
