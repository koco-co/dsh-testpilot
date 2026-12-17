/**
 * dsh-testpilot 系统设置模块（模块/子菜单树状开关、表格列偏好重置、运行产物根目录、数据一致性巡检）。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import { resetColumnPrefs } from '../table.js'
import {
  MODULES,
  moduleHostKey,
  normalizeSettings,
  submenuKey,
  submenuVisible,
  type WorkbenchPageDef,
  type WorkspaceSettingsData,
} from '../workbench-config.js'
import type {
  AllowlistEntryKind,
} from '../../shared/target-url.js'
import type { GlobalSecurityLimits, WorkspaceSecurityConfig } from '../../shared/entities.js'
import { toErrorMessage } from '../../shared/utils.js'

interface ConsistencyAuditReport {
  at: string
  trigger: 'startup' | 'scheduled' | 'manual'
  cleanedMappings: number
  prunedSuiteRefs: number
  updatedSuites: number
  disabledPlans: number
  checkedSuites: number
  checkedPlans: number
}

export function createSettingsSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    formatDate,
    Button,
    ErrorBanner,
    Empty,
    WorkspaceRegistrySection,
    useActiveWorkspaceId,
    getSharedSettingsSnap,
    publishSharedSettings,
    settingsListeners,
  } = kit

  /** 运行产物根目录设置卡片：默认跟随当前工作区的 artifacts/，仅允许工作区内路径。 */
  function RunsArtifactsCard(): JSX.Element {
    const activeWorkspaceId = useActiveWorkspaceId()
    const info = useLoad<{
      config: { artifactsDir: string }
      effective: { root: string; source: 'env' | 'setting' | 'workspace' | 'legacy'; workspaceRoot: string | null }
      legacyRoot: string
      envOverride: boolean
    }>(() => call('/tp/api/runs/config'), [activeWorkspaceId])
    const [draft, setDraft] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [flash, setFlash] = useState('')
    useEffect(() => {
      if (info.data) setDraft(info.data.config.artifactsDir ?? '')
    }, [info.data])
    const save = async (value: string): Promise<void> => {
      if (!value.trim()) {
        setError('请填写工作区内的路径（如 out/artifacts）；若要跟随默认 artifacts/ 目录，请点「恢复默认」')
        return
      }
      setBusy(true)
      setError('')
      setFlash('')
      try {
        await call('/tp/api/runs/config', { method: 'PATCH', body: JSON.stringify({ artifactsDir: value.trim() }) })
        info.reload()
        setFlash('已保存，之后的运行会写入该目录；本次之前的运行仍按各自记录中的目录打开')
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const restore = async (): Promise<void> => {
      setBusy(true)
      setError('')
      setFlash('')
      try {
        await call('/tp/api/runs/config', { method: 'PATCH', body: JSON.stringify({ artifactsDir: '' }) })
        info.reload()
        setFlash('已恢复默认：产物写入当前工作区的 artifacts/ 目录')
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const effective = info.data?.effective
    const sourceText =
      effective?.source === 'env'
        ? '当前由环境变量 TP_ARTIFACTS_DIR 覆盖'
        : effective?.source === 'setting'
          ? '当前使用设置里填写的目录'
          : effective?.source === 'workspace'
            ? '当前使用工作区内的 artifacts/ 目录'
            : '当前工作区没有可用路径，暂用旧版全局缓存目录'
    return h(
      'div',
      { className: 'tp-tree-card', style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 } },
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
        h('strong', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary,#161616)' } }, '运行产物根目录'),
        h(
          'span',
          { className: 'tp-hint', style: { margin: 0 } },
          '接口、Web 与节点流运行产生的截图、trace 与运行日志，按 runs/<运行编号>/ 写入该目录；上传原件写入其下的 uploads/。只允许填写当前工作区内的路径：填相对路径按工作区根解析，填绝对路径必须仍在工作区内；要放到工作区外请改用 TP_ARTIFACTS_DIR 环境变量。留空表示跟随工作区的 artifacts/ 目录。每次运行都会把实际目录写进运行记录，改设置不会让历史证据找不到。',
        ),
      ),
      h('input', {
        className: 'tp-input',
        placeholder: '留空＝工作区 artifacts/；也可填工作区内路径，如 out/artifacts',
        value: draft,
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          setDraft(event.target.value)
          setError('')
          setFlash('')
        },
        style: error ? { borderColor: 'var(--dsw-alias-state-error-primary,#d93025)' } : undefined,
      }),
      error ? h('span', { className: 'tp-error', style: { fontSize: 12 } }, error) : null,
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
        h(
          Button,
          { size: 'sm', disabled: busy, onClick: () => { void save(draft) } },
          busy ? '保存中…' : '保存目录',
        ),
        h(
          Button,
          { size: 'sm', disabled: busy, onClick: () => { void restore() } },
          '恢复默认',
        ),
        effective?.root
          ? h('span', { className: 'tp-hint', style: { margin: 0, wordBreak: 'break-all' } }, `当前生效：${effective.root}`)
          : null,
      ),
      h('span', { className: 'tp-hint', style: { margin: 0 } }, sourceText),
      flash ? h('span', { className: 'tp-success', style: { fontSize: 12 } }, flash) : null,
    )
  }

  function WorkbenchSettingsPage(props: {
    t: (key: string) => string
    settings: WorkspaceSettingsData
    flash?: string | null
    error: string | null
    onToggleModule: (moduleId: string) => void
    onToggleSubmenu: (moduleId: string, pageId: string) => void
  }): JSX.Element {
    const t = props.t
    const [query, setQuery] = useState('')
    const [expanded, setExpanded] = useState<Record<string, boolean>>(() => ({ testsuite: true, api: true }))
    const [prefMsg, setPrefMsg] = useState('')
    const [auditBusy, setAuditBusy] = useState(false)
    const [auditMsg, setAuditMsg] = useState('')
    const [auditError, setAuditError] = useState('')
    const activeWorkspaceId = useActiveWorkspaceId()
    const health = useLoad<{ version?: string }>(() => call('/tp/api/health'), [])
    const consistency = useLoad<{ last: ConsistencyAuditReport | null }>(() => call('/tp/api/maintenance/consistency'), [activeWorkspaceId])
    const runConsistencyNow = async (): Promise<void> => {
      setAuditBusy(true)
      setAuditError('')
      setAuditMsg('')
      try {
        const data = await call('/tp/api/maintenance/consistency', { method: 'POST' })
        const report: ConsistencyAuditReport | undefined = data?.report
        consistency.reload()
        if (report) {
          const cleaned = report.cleanedMappings + report.prunedSuiteRefs + report.disabledPlans
          setAuditMsg(
            cleaned > 0
              ? `巡检完成：已清理 ${cleaned} 项（映射 ${report.cleanedMappings} · 套件引用 ${report.prunedSuiteRefs} · 执行计划 ${report.disabledPlans}）`
              : '巡检完成：未发现失效引用',
          )
        } else {
          setAuditMsg('巡检完成')
        }
      } catch (err) {
        setAuditError(toErrorMessage(err))
      } finally {
        setAuditBusy(false)
      }
    }
    const versionText = health.data?.version ? `v${health.data.version}` : ''
    const keyword = query.trim().toLowerCase()
    const toggleExpand = (moduleId: string): void => {
      setExpanded((prev) => ({ ...prev, [moduleId]: !prev[moduleId] }))
    }
    const treeModules = MODULES.filter((item) => !item.settings)
      .map((item) => {
        const allPages = item.groups.reduce<WorkbenchPageDef[]>((all, group) => all.concat(group.items), [])
        const matchedPages = keyword
          ? allPages.filter((page) => `${t(page.labelKey)} ${page.id} ${t(item.labelKey)}`.toLowerCase().includes(keyword))
          : allPages
        const moduleMatches = keyword ? t(item.labelKey).toLowerCase().includes(keyword) : true
        return { module: item, allPages, pages: moduleMatches && keyword ? allPages : matchedPages }
      })
      .filter((entry) => !keyword || entry.pages.length > 0)

    return h(
      'div',
      { className: 'tp-stack tp-tree-wrap' },
      h(ErrorBanner, { error: props.error }),
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h('span', { style: { fontSize: 15, fontWeight: 600, color: 'var(--dsw-alias-label-primary,#161616)' } }, 'TestPilot'),
          versionText ? h('span', { className: 'tp-badge tp-badge-deprecated' }, versionText) : null,
          h('span', { className: 'tp-exp-badge' }, '实验性'),
        ),
        props.flash ? h('span', { className: 'tp-success', style: { padding: '2px 8px', fontSize: 12 } }, props.flash) : null,
      ),
      h('p', { className: 'tp-hint', style: { margin: 0 } }, '管理顶部模块与左侧子菜单的显示开关。开启或关闭父模块会批量同步其下全部子菜单；单独调整子菜单不影响父模块状态。'),
      h(WorkspaceRegistrySection),
      h('input', {
        className: 'tp-input',
        placeholder: '搜索模块或子菜单名称（如：接口、报告、缺陷）',
        value: query,
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
        style: { width: '100%' },
      }),
      treeModules.length === 0
        ? h(Empty, {
            text: '没有匹配的菜单项',
            hint: '换个关键词试试，或清空搜索查看全部模块与子菜单。',
            action: h(Button, { onClick: () => setQuery('') }, '清空搜索'),
          })
        : h(
            'div',
            { className: 'tp-tree-card' },
            treeModules.map(({ module: item, allPages, pages }) => {
              const locked = item.id === 'testsuite'
              const enabledCount = allPages.filter((page) => submenuVisible(props.settings, item.id, page.id)).length
              const parentOn = locked ? true : props.settings.modules[moduleHostKey(item.id)] === true
              const isOpen = Boolean(keyword) || Boolean(expanded[item.id])
              return h(
                React.Fragment,
                { key: item.id },
                h(
                  'div',
                  { className: 'tp-tree-parent' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-tree-parent-btn',
                      onClick: () => toggleExpand(item.id),
                      'aria-expanded': isOpen,
                    },
                    h(
                      'svg',
                      {
                        width: 14,
                        height: 14,
                        viewBox: '0 0 16 16',
                        fill: 'none',
                        style: { flex: '0 0 auto', color: 'var(--dsw-alias-label-secondary,#70696b)', transform: isOpen ? 'rotate(0deg)' : 'rotate(-90deg)', transition: 'transform .14s ease' },
                        'aria-hidden': 'true',
                      },
                      h('path', { d: 'M4.5 6.5L8 10L11.5 6.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                    ),
                    h('span', null, t(item.labelKey)),
                    locked ? h('span', { className: 'tp-core-pill' }, '核心基础') : null,
                    h('span', { className: 'tp-tree-parent-meta' }, `${enabledCount}/${allPages.length} 项开启`),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'switch',
                      'aria-checked': parentOn,
                      'aria-label': t(item.labelKey),
                      disabled: locked,
                      className: `tp-switch${parentOn ? ' tp-switch-on' : ''}`,
                      title: locked ? '核心基础功能，不可关闭' : '开启/关闭该模块并同步其下全部子菜单',
                      onClick: () => { if (!locked) props.onToggleModule(item.id) },
                    },
                    h('span', { className: 'tp-switch-thumb' }),
                  ),
                ),
                isOpen
                  ? h(
                      'div',
                      { className: 'tp-tree-children' },
                      pages.map((page) => {
                        const on = submenuVisible(props.settings, item.id, page.id)
                        return h(
                          'div',
                          { key: page.id, className: 'tp-tree-child' },
                          h('span', null, t(page.labelKey)),
                          h(
                            'button',
                            {
                              type: 'button',
                              role: 'switch',
                              'aria-checked': on,
                              'aria-label': `${t(item.labelKey)} / ${t(page.labelKey)}`,
                              className: `tp-switch${on ? ' tp-switch-on' : ''}`,
                              onClick: () => props.onToggleSubmenu(item.id, page.id),
                            },
                            h('span', { className: 'tp-switch-thumb' }),
                          ),
                        )
                      }),
                    )
                  : null,
              )
            }),
          ),
      h(
        'div',
        { className: 'tp-tree-card', style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            h('strong', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary,#161616)' } }, '表格列显示偏好'),
            h('span', { className: 'tp-hint', style: { margin: 0 } }, '列表「显示全部列」的选择按页面与表格分别记住；恢复后，下次进入列表回到默认列显示。'),
          ),
          h(
            Button,
            {
              size: 'sm',
              onClick: () => {
                const removed = resetColumnPrefs()
                setPrefMsg(removed > 0 ? `已恢复 ${removed} 张表格的默认列显示` : '当前没有保存的列显示偏好')
              },
            },
            '恢复表格列默认显示',
          ),
        ),
        prefMsg ? h('span', { className: 'tp-success', style: { fontSize: 12 } }, prefMsg) : null,
      ),
      h(RunsArtifactsCard),
      h(
        'div',
        { className: 'tp-tree-card', style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            h('strong', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary,#161616)' } }, '数据维护'),
            h('span', { className: 'tp-hint', style: { margin: 0 } }, '巡检只清理已删除资产留下的悬空引用（依赖映射、套件引用与执行计划），不校验业务数据正确性。'),
          ),
          h(
            Button,
            { size: 'sm', disabled: auditBusy, onClick: () => { void runConsistencyNow() } },
            auditBusy ? '巡检中…' : '立即巡检',
          ),
        ),
        consistency.data?.last
          ? h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              h(
                'span',
                { className: 'tp-hint', style: { margin: 0 } },
                `最近巡检：${formatDate(consistency.data.last.at, { withTime: true })}（${consistency.data.last.trigger === 'manual' ? '手动触发' : consistency.data.last.trigger === 'scheduled' ? '定时巡检' : '宿主启动'}）｜检查 ${consistency.data.last.checkedSuites} 个套件、${consistency.data.last.checkedPlans} 个计划｜清理映射 ${consistency.data.last.cleanedMappings} 项、修剪引用 ${consistency.data.last.prunedSuiteRefs} 条、停用计划 ${consistency.data.last.disabledPlans} 个`,
              ),
              consistency.data.last.cleanedMappings + consistency.data.last.prunedSuiteRefs + consistency.data.last.disabledPlans > 0
                ? h('span', { className: 'tp-success', style: { fontSize: 12 } }, `已清理 ${consistency.data.last.cleanedMappings + consistency.data.last.prunedSuiteRefs + consistency.data.last.disabledPlans} 项`)
                : h('span', { className: 'tp-hint', style: { margin: 0 } }, '未发现失效引用'),
            )
          : h('span', { className: 'tp-hint', style: { margin: 0 } }, consistency.error ? `巡检状态读取失败：${consistency.error}` : '暂无巡检记录：宿主启动时会自动执行一次，之后每 6 小时执行一次。'),
        auditMsg ? h('span', { className: 'tp-success', style: { fontSize: 12 } }, auditMsg) : null,
        auditError ? h('span', { className: 'tp-error', style: { fontSize: 12 } }, `巡检失败：${auditError}`) : null,
      ),
      h(SecuritySettingsCard, null),
    )
  }

  const ALLOWLIST_KIND_LABEL: Record<AllowlistEntryKind, string> = {
    domain: '域名规则',
    cidr: 'IP 网段 (CIDR)',
    web_third_party: 'Web 第三方依赖域',
  }

  function SecuritySettingsCard(): JSX.Element {
    const activeWorkspaceId = useActiveWorkspaceId()
    const secQuery = useLoad<{ globalLimits: GlobalSecurityLimits; workspaceSecurity: WorkspaceSecurityConfig }>(
      () => call('/tp/api/security/config'),
      [activeWorkspaceId],
    )
    const [secMsg, setSecMsg] = useState<string | null>(null)
    const [secErr, setSecErr] = useState<string | null>(null)
    const [wlKind, setWlKind] = useState<AllowlistEntryKind>('domain')
    const [wlPattern, setWlPattern] = useState('')
    const [wlNote, setWlNote] = useState('')
    const [wlSlash16, setWlSlash16] = useState(false)
    const [redField, setRedField] = useState('')
    const [redPattern, setRedPattern] = useState('')

    const limits = secQuery.data?.globalLimits
    const wsSec = secQuery.data?.workspaceSecurity

    const patchLimits = async (patch: Partial<GlobalSecurityLimits>): Promise<void> => {
      setSecErr(null)
      setSecMsg(null)
      try {
        await call('/tp/api/security/limits', { method: 'PATCH', body: JSON.stringify(patch) })
        setSecMsg('全局 L3 安全配置已保存')
        secQuery.reload()
      } catch (err) {
        setSecErr(toErrorMessage(err))
      }
    }

    const patchEgress = async (patch: Partial<WorkspaceSecurityConfig['aiEgress']>): Promise<void> => {
      setSecErr(null)
      setSecMsg(null)
      try {
        await call('/tp/api/security/egress', { method: 'PATCH', body: JSON.stringify(patch) })
        setSecMsg('当前工作区 AI 外发开关已更新')
        secQuery.reload()
      } catch (err) {
        setSecErr(toErrorMessage(err))
      }
    }

    const addAllowlist = async (): Promise<void> => {
      if (!wlPattern.trim()) {
        setSecMsg(null)
        setSecErr(wlKind === 'cidr' ? '请先输入 IP 网段（如 10.20.30.0/24）' : '请先输入域名规则（如 *.test.internal）')
        return
      }
      setSecErr(null)
      setSecMsg(null)
      try {
        await call('/tp/api/security/allowlist', {
          method: 'POST',
          body: JSON.stringify({ kind: wlKind, pattern: wlPattern.trim(), note: wlNote.trim(), allowSlash16Confirmed: wlKind === 'cidr' ? wlSlash16 : false }),
        })
        setWlPattern('')
        setWlNote('')
        setWlSlash16(false)
        setSecMsg('已添加工作区白名单规则')
        secQuery.reload()
      } catch (err) {
        setSecErr(toErrorMessage(err))
      }
    }

    const removeAllowlist = async (id: string): Promise<void> => {
      setSecErr(null)
      setSecMsg(null)
      try {
        await call(`/tp/api/security/allowlist/${encodeURIComponent(id)}`, { method: 'DELETE' })
        setSecMsg('已移除白名单规则')
        secQuery.reload()
      } catch (err) {
        setSecErr(toErrorMessage(err))
      }
    }

    const addRedactRule = async (): Promise<void> => {
      if (!redField.trim()) {
        setSecMsg(null)
        setSecErr('请先输入需要脱敏的字段名（如 id_number）')
        return
      }
      setSecErr(null)
      setSecMsg(null)
      try {
        await call('/tp/api/security/redact-rules', {
          method: 'POST',
          body: JSON.stringify({ fieldName: redField.trim(), pattern: redPattern.trim() }),
        })
        setRedField('')
        setRedPattern('')
        setSecMsg('已添加自定义脱敏规则')
        secQuery.reload()
      } catch (err) {
        setSecErr(toErrorMessage(err))
      }
    }

    const removeRedactRule = async (id: string): Promise<void> => {
      setSecErr(null)
      setSecMsg(null)
      try {
        await call(`/tp/api/security/redact-rules/${encodeURIComponent(id)}`, { method: 'DELETE' })
        setSecMsg('已移除自定义脱敏规则')
        secQuery.reload()
      } catch (err) {
        setSecErr(toErrorMessage(err))
      }
    }

    return h(
      'div',
      { className: 'tp-stack', style: { gap: 12 } },
      secMsg ? h('span', { className: 'tp-success', style: { fontSize: 12 } }, secMsg) : null,
      secErr ? h('span', { className: 'tp-error', style: { fontSize: 12 } }, secErr) : null,
      h(
        'div',
        { className: 'tp-tree-card', style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 } },
        h('div', { style: { fontWeight: 600, fontSize: 13 } }, '全局配置（L3 仅限界面人工维护，AI 与命令行永不可写）'),
        limits
          ? h(
              'div',
              { className: 'tp-stack', style: { gap: 8 } },
              h(
                'div',
                { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
                h('span', { style: { fontSize: 12 } }, 'APP 生产标签应用执行总开关（默认关闭；开启后仍需界面强二次确认，且永久禁定时）'),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'switch',
                    'aria-checked': limits.appProdExecutionEnabled,
                    className: `tp-switch${limits.appProdExecutionEnabled ? ' tp-switch-on' : ''}`,
                    onClick: () => void patchLimits({ appProdExecutionEnabled: !limits.appProdExecutionEnabled }),
                  },
                  h('span', { className: 'tp-switch-thumb' }),
                ),
              ),
              h(
                'div',
                { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
                h('span', { className: 'tp-hint', style: { margin: 0 } }, `DB 查询上限：${limits.dbMaxRows} 行 / ${limits.dbTimeoutSec} 秒`),
                h('span', { className: 'tp-hint', style: { margin: 0 } }, `压测上限：${limits.perfMaxVus} 并发（>${limits.perfConfirmVus} 强确认）`),
                h('span', { className: 'tp-hint', style: { margin: 0 } }, `自愈上限：${limits.selfHealMaxRetries} 次`),
                h('span', { className: 'tp-hint', style: { margin: 0 } }, `审计保留：${limits.auditRetentionDays} 天`),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    onClick: () => void patchLimits({ dbMaxRows: limits.dbMaxRows === 500 ? 1000 : 500 }),
                  },
                  limits.dbMaxRows === 500 ? '切换 DB 上限至 1000 行' : '恢复 DB 上限 500 行',
                ),
              ),
            )
          : h('span', { className: 'tp-hint', style: { margin: 0 } }, '正在加载全局安全配置…'),
      ),
      h(
        'div',
        { className: 'tp-tree-card', style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 } },
        h('div', { style: { fontWeight: 600, fontSize: 13 } }, '当前工作区配置（L3 仅限界面人工维护，随工作区严格隔离）'),
        wsSec
          ? h(
              'div',
              { className: 'tp-stack', style: { gap: 10 } },
              h('div', { style: { fontWeight: 500, fontSize: 12 } }, '1. 安全白名单（默认仅放行本机回环；IPv4 默认 ≤ /24，IPv6 ≤ /64，禁止顶级域通配）'),
              h(
                'div',
                { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap' } },
                h(
                  'select',
                  {
                    className: 'tp-input',
                    style: { width: 'auto', minWidth: 130 },
                    value: wlKind,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setWlKind(e.target.value as AllowlistEntryKind),
                  },
                  h('option', { value: 'domain' }, '域名规则'),
                  h('option', { value: 'cidr' }, 'IP 网段 (CIDR)'),
                  h('option', { value: 'web_third_party' }, 'Web 第三方依赖域'),
                ),
                h('input', {
                  className: 'tp-input',
                  style: { flex: '1 1 200px' },
                  placeholder: wlKind === 'cidr' ? '例如 10.20.30.0/24' : '例如 *.test.internal',
                  value: wlPattern,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setWlPattern(e.target.value),
                }),
                wlKind === 'cidr'
                  ? h(
                      'label',
                      { style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 } },
                      h('input', {
                        type: 'checkbox',
                        checked: wlSlash16,
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) => setWlSlash16(e.target.checked),
                      }),
                      '确认 /16 宽网段',
                    )
                  : null,
                h('button', { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => void addAllowlist() }, '添加白名单'),
              ),
              wsSec.allowlist.length > 0
                ? h(
                    'div',
                    { className: 'tp-stack', style: { gap: 4 } },
                    wsSec.allowlist.map((entry) =>
                      h(
                        'div',
                        { key: entry.id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 } },
                        h('span', null, `[${ALLOWLIST_KIND_LABEL[entry.kind] ?? entry.kind}] ${entry.pattern}${entry.note ? `（${entry.note}）` : ''}`),
                        h('button', { type: 'button', className: 'tp-btn', onClick: () => void removeAllowlist(entry.id) }, '移除'),
                      ),
                    ),
                  )
                : h('span', { className: 'tp-hint', style: { margin: 0 } }, '当前工作区未登记额外白名单，仅放行本机回环地址。'),
              h('div', { style: { fontWeight: 500, fontSize: 12, marginTop: 4 } }, '2. AI 外发数据范围开关（敏感类默认关闭）'),
              ...(
                [
                  ['docsAndText', '需求文档与文本资产（默认开启）'],
                  ['redactedLogs', '脱敏后的运行日志与报错（默认开启）'],
                  ['sqlResults', '脱敏后的 SQL 查询结果（默认关闭）'],
                  ['screenshotsAndTraces', '页面截图与交互追踪包（默认关闭，开启后发送仍需确认）'],
                ] as const
              ).map(([key, label]) =>
                h(
                  'div',
                  { key, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
                  h('span', { style: { fontSize: 12 } }, label),
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'switch',
                      'aria-checked': wsSec.aiEgress[key],
                      className: `tp-switch${wsSec.aiEgress[key] ? ' tp-switch-on' : ''}`,
                      onClick: () => void patchEgress({ [key]: !wsSec.aiEgress[key] }),
                    },
                    h('span', { className: 'tp-switch-thumb' }),
                  ),
                ),
              ),
              h('div', { style: { fontWeight: 500, fontSize: 12, marginTop: 4 } }, '3. 自定义脱敏字段规则'),
              h(
                'div',
                { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap' } },
                h('input', {
                  className: 'tp-input',
                  style: { flex: '1 1 150px' },
                  placeholder: '字段名（如 id_number）',
                  value: redField,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setRedField(e.target.value),
                }),
                h('input', {
                  className: 'tp-input',
                  style: { flex: '1 1 150px' },
                  placeholder: '可选正则（如 \\d{18}）',
                  value: redPattern,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setRedPattern(e.target.value),
                }),
                h('button', { type: 'button', className: 'tp-btn', onClick: () => void addRedactRule() }, '添加规则'),
              ),
              wsSec.customRedactRules.map((rule) =>
                h(
                  'div',
                  { key: rule.id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 } },
                  h('span', null, `${rule.fieldName}${rule.pattern ? ` / ${rule.pattern}` : ''}`),
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => void removeRedactRule(rule.id) }, '移除'),
                ),
              ),
            )
          : h('span', { className: 'tp-hint', style: { margin: 0 } }, '正在加载工作区安全配置…'),
      ),
    )
  }

  /** DSH 系统设置「TestPilot」挂载入口：独立加载并实时与主面板同步。 */
  function SystemSettingsSection(props: { t: (key: string) => string }): JSX.Element {
    const [snap, setSnap] = useState(() => getSharedSettingsSnap())
    const query = useLoad<{ settings: WorkspaceSettingsData }>(() => call('/tp/api/settings'), [])
    useEffect(() => {
      if (query.data?.settings) {
        publishSharedSettings({ data: normalizeSettings(query.data.settings), error: null })
      }
    }, [query.data])
    useEffect(() => {
      if (query.error) publishSharedSettings({ error: query.error })
    }, [query.error])
    useEffect(() => {
      setSnap(getSharedSettingsSnap())
      const onUpdate = (): void => setSnap(getSharedSettingsSnap())
      settingsListeners.add(onUpdate)
      return () => {
        settingsListeners.delete(onUpdate)
      }
    }, [])

    const currentSettings = snap.data ?? normalizeSettings(undefined)

    const savePatch = async (patch: { modules?: Record<string, boolean>; submenus?: Record<string, boolean> }): Promise<void> => {
      const previous = currentSettings
      const optimistic: WorkspaceSettingsData = {
        modules: { ...previous.modules, ...(patch.modules ?? {}) },
        submenus: { ...previous.submenus, ...(patch.submenus ?? {}) },
      }
      publishSharedSettings({ data: optimistic, error: null })
      try {
        const data = await call('/tp/api/settings', { method: 'PATCH', body: JSON.stringify(patch) })
        publishSharedSettings({ data: data?.settings ? normalizeSettings(data.settings) : optimistic, flash: '已保存', error: null })
        window.setTimeout(() => publishSharedSettings({ flash: null }), 1600)
      } catch (err) {
        publishSharedSettings({ data: previous, error: toErrorMessage(err) })
      }
    }

    const toggleModule = (moduleId: string): void => {
      const mod = MODULES.find((m) => m.id === moduleId)
      if (!mod || moduleId === 'testsuite') return
      const allPages = mod.groups.reduce<WorkbenchPageDef[]>((all, group) => all.concat(group.items), [])
      const hostKey = moduleHostKey(moduleId)
      const nextOn = currentSettings.modules[hostKey] !== true
      const submenusPatch: Record<string, boolean> = {}
      for (const page of allPages) {
        submenusPatch[submenuKey(moduleId, page.id)] = nextOn
      }
      void savePatch({
        modules: { [hostKey]: nextOn },
        submenus: submenusPatch,
      })
    }

    const toggleSubmenu = (moduleId: string, pageId: string): void => {
      const key = submenuKey(moduleId, pageId)
      void savePatch({ submenus: { [key]: currentSettings.submenus[key] === false } })
    }

    return h(WorkbenchSettingsPage, {
      t: props.t,
      settings: currentSettings,
      flash: snap.flash,
      error: snap.error,
      onToggleModule: toggleModule,
      onToggleSubmenu: toggleSubmenu,
    })
  }

  return { RunsArtifactsCard, WorkbenchSettingsPage, SystemSettingsSection }
}
