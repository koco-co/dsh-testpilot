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
    getSharedSettingsSnap,
    publishSharedSettings,
    settingsListeners,
  } = kit

  /** 运行产物根目录设置卡片：默认跟随当前工作区的 artifacts/，仅允许工作区内路径。 */
  function RunsArtifactsCard(): JSX.Element {
    const info = useLoad<{
      config: { artifactsDir: string }
      effective: { root: string; source: 'env' | 'setting' | 'workspace' | 'legacy'; workspaceRoot: string | null }
      legacyRoot: string
      envOverride: boolean
    }>(() => call('/tp/api/runs/config'), [])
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
        setError(err instanceof Error ? err.message : String(err))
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
        setError(err instanceof Error ? err.message : String(err))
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
    const health = useLoad<{ version?: string }>(() => call('/tp/api/health'), [])
    const consistency = useLoad<{ last: ConsistencyAuditReport | null }>(() => call('/tp/api/maintenance/consistency'), [])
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
        setAuditError(err instanceof Error ? err.message : String(err))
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
        publishSharedSettings({ data: previous, error: err instanceof Error ? err.message : String(err) })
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
