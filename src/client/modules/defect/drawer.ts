/** 缺陷详情抽屉（从 defect.ts 拆出，P2-1）。 */
import type React from 'react'
import type { DefectModuleKit } from '../../kit.js'
import type { DefectStatus } from '../../../shared/entities.js'
import type { DefectRecord } from '../defect.js'
import { stripStepNumber } from '../../step-text.js'
import { renderMarkdown } from '../../ui/markdown.js'
import { toErrorMessage } from '../../../shared/utils.js'

export function createDefectDrawer(
  kit: DefectModuleKit,
  deps: {
    DEFECT_STATUS_LABEL: Record<DefectStatus, string>
    DEFECT_ACTIONS: Record<DefectStatus, Array<{ next: DefectStatus; label: string }>>
    DEFECT_SEVERITY_LABEL: Record<string, string>
    DefectStatusBadge: (props: { status: DefectStatus }) => JSX.Element
    DefectSeverityBadge: (props: { severity: string }) => JSX.Element
  },
) {
  const {
    h,
    useState,
    useEffect,
    call,
    useLoad,
    nowText,
    showToast,
    startTestModeAiTask,
    buildDefectTriageAiTask,
    ErrorBanner,
    Drawer,
    RunDrawer,
    ActionMenu,
    EntityRef,
    DrawerNav,
  } = kit
  const { DEFECT_STATUS_LABEL, DEFECT_ACTIONS, DEFECT_SEVERITY_LABEL, DefectStatusBadge, DefectSeverityBadge } = deps

  /** 缺陷详情抽屉：字段只读展示 + 相似防重提示 + 已解决一键复测 + 合法状态流转 + 跳转关联运行。 */
  function DefectDrawer(props: {
    defect: DefectRecord
    busy: boolean
    nav?: { index: number; total: number; onPrev: () => void; onNext: () => void }
    onClose: () => void
    onStatus: (status: DefectStatus) => void
    onEdit: () => void
    onDelete: () => void
    onReload?: () => void
    onSelectDefect?: (id: string) => void
  }): JSX.Element {
    const defect = props.defect
    const [openRun, setOpenRun] = useState<string | null>(null)
    const [retestBusy, setRetestBusy] = useState(false)
    const [retestErr, setRetestErr] = useState<string | null>(null)
    const [retestResult, setRetestResult] = useState<{
      retestRunId: string
      outcome: 'passed' | 'failed'
      suggestClose?: boolean
      suggestExperience?: boolean
    } | null>(null)
    const [ghRepo, setGhRepo] = useState(defect.externalRepo ?? '')
    const [ghBusy, setGhBusy] = useState(false)
    const [ghErr, setGhErr] = useState<string | null>(null)
    const ghStatus = useLoad<{
      available: boolean
      authenticated: boolean
      defaultRepo: string | null
      error?: string
    }>(() => call('/tp/api/defects/github/status'), [])
    useEffect(() => {
      if (!ghRepo && (defect.externalRepo || ghStatus.data?.defaultRepo)) {
        setGhRepo(defect.externalRepo || ghStatus.data?.defaultRepo || '')
      }
    }, [defect.externalRepo, ghStatus.data?.defaultRepo, ghRepo])

    const triggerGitHubSync = async (mode: 'push' | 'pull'): Promise<void> => {
      setGhBusy(true)
      setGhErr(null)
      try {
        const res = (await call(`/tp/api/defects/${encodeURIComponent(defect.id)}/sync-github`, {
          method: 'POST',
          body: JSON.stringify({ repo: ghRepo.trim() || undefined, mode }),
        })) as { action?: string; issue?: { repo?: string; number?: string; state?: string } }
        showToast.success(
          res.action === 'pushed'
            ? `已推送至 GitHub Issue ${res.issue?.repo ?? ''}#${res.issue?.number ?? ''}`
            : `已同步 GitHub Issue 状态：${res.issue?.state === 'closed' ? '已关闭' : '打开'}`,
        )
        props.onReload?.()
      } catch (err) {
        setGhErr(toErrorMessage(err))
      } finally {
        setGhBusy(false)
      }
    }

    const dedup = useLoad<{
      windowDays: number
      matchedOpen: DefectRecord[]
      matchedRecentClosed: DefectRecord[]
      matchedRejectedOrCannotRepro: DefectRecord[]
      recommendation: string
    }>(
      () =>
        call('/tp/api/defects/dedup-check', {
          method: 'POST',
          body: JSON.stringify({
            title: defect.title,
            ...(defect.similarSignature ? { similarSignature: defect.similarSignature } : {}),
          }),
        }),
      [defect.id, defect.title, defect.similarSignature],
    )

    const similarOpen = (dedup.data?.matchedOpen ?? []).filter((d: { id: string }) => d.id !== defect.id)
    const similarClosed = (dedup.data?.matchedRecentClosed ?? []).filter((d: { id: string }) => d.id !== defect.id)
    const similarRejected = (dedup.data?.matchedRejectedOrCannotRepro ?? []).filter(
      (d: { id: string }) => d.id !== defect.id,
    )
    const hasSimilar = similarOpen.length > 0 || similarClosed.length > 0 || similarRejected.length > 0

    const triggerRetest = async (): Promise<void> => {
      setRetestBusy(true)
      setRetestErr(null)
      try {
        const res = (await call(`/tp/api/defects/${encodeURIComponent(defect.id)}/retest`, {
          method: 'POST',
          body: JSON.stringify({}),
        })) as {
          retestRunId: string
          outcome: 'passed' | 'failed'
          suggestClose?: boolean
          suggestExperience?: boolean
        }
        setRetestResult(res)
        props.onReload?.()
      } catch (err) {
        setRetestErr(toErrorMessage(err))
      } finally {
        setRetestBusy(false)
      }
    }

    const retestIds = Array.from(
      new Set([...(defect.retestRunIds ?? []), ...(retestResult ? [retestResult.retestRunId] : [])]),
    )

    const nextActions = DEFECT_ACTIONS[defect.status]
    const primaryAction = nextActions[0] ?? null
    const extraActions = nextActions.slice(1)

    return h(
      Drawer,
      {
        title: defect.title,
        subtitle: `${defect.id} · ${DEFECT_STATUS_LABEL[defect.status]}`,
        wide: true,
        backdropDismiss: true,
        headerExtra: props.nav ? h(DrawerNav, { ...props.nav, label: '切换缺陷' }) : undefined,
        onClose: props.onClose,
        footer: h(
          'div',
          { className: 'tp-drawer-foot-split' },
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h(
              'button',
              { type: 'button', className: 'tp-btn tp-btn-danger', disabled: props.busy, onClick: props.onDelete },
              '删除',
            ),
            extraActions.length > 0
              ? h(ActionMenu, {
                  label: '更多流转',
                  size: 'sm',
                  disabled: props.busy,
                  items: extraActions.map((action) => ({
                    key: action.next,
                    label: action.label,
                    onClick: () => props.onStatus(action.next),
                  })),
                })
              : null,
          ),
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h('button', { type: 'button', className: 'tp-btn', onClick: props.onEdit }, '编辑'),
            defect.status === 'resolved'
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: props.busy || retestBusy,
                    onClick: () => {
                      void triggerRetest()
                    },
                  },
                  retestBusy ? '复测中…' : '一键复测',
                )
              : null,
            primaryAction
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: props.busy,
                    onClick: () => props.onStatus(primaryAction.next),
                  },
                  primaryAction.label,
                )
              : h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '关闭'),
          ),
        ),
      },
      retestErr ? h(ErrorBanner, { error: retestErr }) : null,
      hasSimilar
        ? h(
            'div',
            {
              className: 'tp-alert-bar tp-flex-col tp-mb-3 tp-gap-1',
              role: 'status',
            },
            h(
              'strong',
              null,
              `相似缺陷防重提示（窗口 ${dedup.data?.windowDays ?? 30} 天）：检测到 ${similarOpen.length + similarClosed.length + similarRejected.length} 条疑似关联缺陷`,
            ),
            similarOpen.length > 0
              ? h(
                  'div',
                  { className: 'tp-row tp-gap-1 tp-flex-wrap tp-items-center' },
                  h('span', { className: 'tp-pill tp-pill-amber' }, '未关闭相似'),
                  ...similarOpen.slice(0, 4).map((d: { id: string; status: DefectStatus; title: string }) =>
                    h(
                      'button',
                      {
                        key: d.id,
                        type: 'button',
                        className: 'tp-link tp-mono',
                        onClick: () => props.onSelectDefect?.(d.id),
                      },
                      `${d.id}（${DEFECT_STATUS_LABEL[d.status]}）${d.title.slice(0, 28)}`,
                    ),
                  ),
                )
              : null,
            similarClosed.length > 0
              ? h(
                  'div',
                  { className: 'tp-row tp-gap-1 tp-flex-wrap tp-items-center' },
                  h('span', { className: 'tp-pill tp-pill-gray' }, '近期已关闭'),
                  ...similarClosed.slice(0, 4).map((d: { id: string; status: DefectStatus; title: string }) =>
                    h(
                      'button',
                      {
                        key: d.id,
                        type: 'button',
                        className: 'tp-link tp-mono',
                        onClick: () => props.onSelectDefect?.(d.id),
                      },
                      `${d.id} ${d.title.slice(0, 28)}`,
                    ),
                  ),
                )
              : null,
            similarRejected.length > 0
              ? h(
                  'div',
                  { className: 'tp-row tp-gap-1 tp-flex-wrap tp-items-center' },
                  h('span', { className: 'tp-pill tp-pill-red' }, '曾拒绝/无法复现'),
                  ...similarRejected.slice(0, 4).map((d: { id: string; status: DefectStatus; title: string }) =>
                    h(
                      'button',
                      {
                        key: d.id,
                        type: 'button',
                        className: 'tp-link tp-mono',
                        onClick: () => props.onSelectDefect?.(d.id),
                      },
                      `${d.id}（${DEFECT_STATUS_LABEL[d.status]}）${d.title.slice(0, 28)}`,
                    ),
                  ),
                )
              : null,
          )
        : null,
      retestResult
        ? h(
            'div',
            {
              className: 'tp-alert-bar tp-flex-between tp-mb-3 tp-flex-wrap tp-gap-2',
              role: 'status',
            },
            h(
              'span',
              null,
              retestResult.outcome === 'passed'
                ? `一键复测已通过（${retestResult.retestRunId}）：建议关闭该缺陷并沉淀回归经验。`
                : `一键复测未通过（${retestResult.retestRunId}）：已自动重开缺陷为待处理。`,
            ),
            h(
              'div',
              { className: 'tp-row tp-gap-1' },
              h(
                'button',
                { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setOpenRun(retestResult.retestRunId) },
                `查看复测 ${retestResult.retestRunId}`,
              ),
              retestResult.suggestClose && defect.status === 'resolved'
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm tp-btn-primary',
                      disabled: props.busy,
                      onClick: () => props.onStatus('closed'),
                    },
                    '立即关闭缺陷',
                  )
                : null,
            ),
          )
        : null,
      h(
        'div',
        { className: 'tp-row tp-gap-2 tp-flex-wrap' },
        h(DefectSeverityBadge, { severity: defect.severity }),
        h(DefectStatusBadge, { status: defect.status }),
        defect.runId
          ? h(EntityRef, { id: defect.runId, name: '关联运行', onClick: () => setOpenRun(defect.runId as string) })
          : null,
        defect.caseId ? h(EntityRef, { id: defect.caseId, name: '关联用例' }) : null,
        defect.interfaceId ? h(EntityRef, { id: defect.interfaceId, name: '关联接口' }) : null,
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            onClick: () => {
              void startTestModeAiTask(
                buildDefectTriageAiTask(defect, {
                  severityLabel: DEFECT_SEVERITY_LABEL[defect.severity] ?? defect.severity,
                  statusLabel: DEFECT_STATUS_LABEL[defect.status] ?? defect.status,
                }),
              )
            },
          },
          'AI 排查与回归建议',
        ),
      ),
      retestIds.length > 0
        ? h(
            'div',
            { className: 'tp-row tp-gap-1 tp-flex-wrap tp-mt-2 tp-items-center' },
            h('span', { className: 'tp-hint' }, '复测记录：'),
            ...retestIds.map((rid) =>
              h(
                'button',
                { key: rid, type: 'button', className: 'tp-btn tp-btn-sm tp-mono', onClick: () => setOpenRun(rid) },
                rid,
              ),
            ),
          )
        : null,
      !defect.description && !defect.expected && !defect.actual && defect.steps.length === 0
        ? h(
            'div',
            { className: 'tp-hint', style: { padding: '8px 0' } },
            '暂无补充描述或复现步骤，可点击右下角「编辑」补充。',
          )
        : h(
            'dl',
            { className: 'tp-defect-fields' },
            defect.description ? h('dt', null, '描述') : null,
            defect.description ? h('dd', null, renderMarkdown(h, defect.description)) : null,
            defect.expected ? h('dt', null, '预期') : null,
            defect.expected ? h('dd', null, renderMarkdown(h, defect.expected)) : null,
            defect.actual ? h('dt', null, '实际') : null,
            defect.actual ? h('dd', null, renderMarkdown(h, defect.actual)) : null,
            defect.steps.length > 0 ? h('dt', null, '步骤') : null,
            defect.steps.length > 0
              ? h(
                  'dd',
                  null,
                  h(
                    'ol',
                    { className: 'tp-defect-steps' },
                    defect.steps.map((step, index) => h('li', { key: index }, stripStepNumber(step))),
                  ),
                )
              : null,
          ),
      h(
        'div',
        { className: 'tp-panel tp-mt-3 tp-p-3' },
        h(
          'div',
          { className: 'tp-row tp-flex-between tp-gap-2 tp-flex-wrap' },
          h(
            'div',
            { className: 'tp-row tp-gap-2 tp-items-center tp-flex-wrap' },
            h('strong', null, 'GitHub Issues 同步'),
            defect.externalId && defect.externalUrl
              ? h(
                  'a',
                  {
                    href: defect.externalUrl,
                    target: '_blank',
                    rel: 'noreferrer',
                    className: 'tp-link tp-mono',
                  },
                  `${defect.externalRepo ?? ''}${defect.externalId}`,
                )
              : h('span', { className: 'tp-hint' }, '未关联外部 Issue'),
            defect.externalState
              ? h(
                  'span',
                  { className: `tp-pill ${defect.externalState === 'closed' ? 'tp-pill-gray' : 'tp-pill-green'}` },
                  defect.externalState === 'closed' ? '远端已关闭' : '远端打开',
                )
              : null,
            defect.lastSyncedAt
              ? h('span', { className: 'tp-hint' }, `上次同步 ${nowText(defect.lastSyncedAt)}`)
              : null,
          ),
          h(
            'div',
            { className: 'tp-row tp-gap-1 tp-items-center tp-flex-wrap' },
            !defect.externalId
              ? h('input', {
                  className: 'tp-input',
                  style: { width: 200 },
                  value: ghRepo,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setGhRepo(event.target.value),
                  placeholder: 'owner/repo',
                  'aria-label': 'GitHub 仓库',
                })
              : null,
            !defect.externalId
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    disabled: ghBusy || props.busy || (ghStatus.data ? !ghStatus.data.authenticated : false),
                    onClick: () => {
                      void triggerGitHubSync('push')
                    },
                  },
                  ghBusy ? '推送中…' : '推送至 GitHub',
                )
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    disabled: ghBusy || props.busy || (ghStatus.data ? !ghStatus.data.authenticated : false),
                    onClick: () => {
                      void triggerGitHubSync('pull')
                    },
                  },
                  ghBusy ? '同步中…' : '拉取 GitHub 状态',
                ),
          ),
        ),
        ghStatus.data && !ghStatus.data.authenticated
          ? h(
              'div',
              { className: 'tp-hint tp-mt-1' },
              ghStatus.data.error ?? '本机 gh CLI 未就绪，请先执行 gh auth login。',
            )
          : null,
        ghErr ? h('div', { className: 'tp-field-err tp-mt-1' }, ghErr) : null,
      ),
      h(
        'div',
        { className: 'tp-defect-meta' },
        `${defect.milestone ? `里程碑 ${defect.milestone} · ` : ''}${(defect.reopenCount ?? 0) > 0 ? `重开 ${defect.reopenCount} 次 · ` : ''}${defect.assignee ? `指派给 ${defect.assignee} · ` : ''}创建于 ${nowText(defect.createdAt)} · 更新于 ${nowText(defect.updatedAt)}`,
      ),
      openRun ? h(RunDrawer, { runId: openRun, onClose: () => setOpenRun(null) }) : null,
    )
  }

  return { DefectDrawer }
}
