/**
 * 功能测试用例页面的抽屉与弹窗集合：新建用例、详情抽屉、打回修订、批量生成 Web 与编辑用例。
 * 从 cases.ts 拆出，降低单文件体积与维护冲突面。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { renderMarkdown } from '../../ui/markdown.js'
import { caseSpecCoverageLabel } from '../../../shared/case-spec-fields.js'
import type { CaseItem, FunctionModuleItem, StructuredStepItem } from './types.js'

export interface CasesOverlaysProps {
  items: CaseItem[]
  filtered: CaseItem[]
  modules: FunctionModuleItem[]
  moduleMap: Map<string, string>
  moduleName: (id: string | null) => string
  tpMap: Map<string, { id: string; title: string; moduleId?: string | null }>
  sharedStepsList: Array<{ id: string; name: string; steps: string[] }>
  priorityOptions: string[]
  runStatusLabel: (s: string) => string
  appExecCapable: boolean
  busy: boolean
  error: string | null
  // 新建表单
  formOpen: boolean
  setFormOpen: (open: boolean) => void
  submitCreate: (e: React.FormEvent) => void
  title: string
  setTitle: (v: string) => void
  moduleId: string
  setModuleId: (v: string) => void
  caseKind: 'manual' | 'api' | 'web' | 'app'
  setCaseKind: (v: 'manual' | 'api' | 'web' | 'app') => void
  priority: string
  setPriority: (v: string) => void
  testPointId: string
  setTestPointId: (v: string) => void
  createTpOptions: Array<{ id: string; title: string; moduleId?: string | null }>
  newSharedStepIds: string[]
  setNewSharedStepIds: (v: string[]) => void
  newSteps: StructuredStepItem[]
  setNewSteps: React.Dispatch<React.SetStateAction<StructuredStepItem[]>>
  preconditions: string
  setPreconditions: (v: string) => void
  testData: string
  setTestData: (v: string) => void
  tags: string[]
  setTags: (v: string[]) => void
  // 详情抽屉
  detail: CaseItem | null
  setDetailId: (id: string | null) => void
  detailWebScript: { name: string } | null | undefined
  detailAppScript: { name: string } | null | undefined
  detailRuns: {
    loading: boolean
    error: string | null
    data: { items?: Array<{ id: string; status: string; startedAt?: string }> } | null
    reload: () => void
  }
  withdrawReview: (item: CaseItem) => Promise<void>
  confirmNoUpdateCase: (item: CaseItem) => Promise<void>
  startCaseRevisionAi: (item: CaseItem) => Promise<void>
  submitPreReview: (item: CaseItem) => Promise<void>
  patch: (id: string, body: Record<string, unknown>, msg: string) => Promise<void>
  removeCase: (item: CaseItem) => Promise<void>
  openEdit: (item: CaseItem) => void
  cloneCase: (item: CaseItem) => void
  passAndNext: (item: CaseItem) => Promise<void>
  generateWebForCase: (item: CaseItem) => Promise<void>
  generateAppForCase: (item: CaseItem) => Promise<void>
  openRunId: string | null
  setOpenRunId: (id: string | null) => void
  // 打回弹窗
  rejectTarget: CaseItem | null
  setRejectTarget: (item: CaseItem | null) => void
  rejectReason: string
  setRejectReason: (v: string) => void
  submitReject: () => Promise<void>
  // 批量生成 Web 弹窗
  batchModalOpen: boolean
  setBatchModalOpen: (open: boolean) => void
  batchMode: 'picked' | 'doc'
  setBatchMode: (mode: 'picked' | 'doc') => void
  batchDocId: string
  setBatchDocId: (id: string) => void
  batchExcluded: Record<string, boolean>
  setBatchExcluded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  batchTargetCases: CaseItem[]
  batchBusy: boolean
  docMatchedCases: CaseItem[]
  picked: Record<string, boolean>
  docsItems: Array<{ id: string; title: string }>
  startBatchGenerate: (targets: CaseItem[], name: string, docId: string | null) => Promise<void>
  // 导入 & 共享步骤抽屉
  importDrawerOpen: boolean
  setImportDrawerOpen: (open: boolean) => void
  setNotice: (msg: string | null) => void
  reloadList: () => void
  sharedDrawerOpen: boolean
  setSharedDrawerOpen: (open: boolean) => void
  reloadSharedSteps: () => void
  // 批次抽屉
  batchDrawerOpen: boolean
  setBatchDrawerOpen: (open: boolean) => void
  batchesItems: Array<{
    id: string
    name: string
    status: string
    docId?: string | null
    counts: { generated: number; pending: number; unlinked: number; total: number }
    entries: Array<{ caseId: string; title: string; state: string; webScriptId?: string | null }>
  }>
  batchRetryPicked: Record<string, boolean>
  setBatchRetryPicked: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  finishBatch: (id: string) => Promise<void>
  // 编辑抽屉
  editId: string | null
  setEditId: (id: string | null) => void
  editBusy: boolean
  editError: string | null
  editWasPassed: boolean
  saveEdit: (e: React.FormEvent) => void
  editTitle: string
  setEditTitle: (v: string) => void
  editKind: 'manual' | 'api' | 'web' | 'app'
  setEditKind: (v: 'manual' | 'api' | 'web' | 'app') => void
  editPriority: string
  setEditPriority: (v: string) => void
  editModuleId: string
  setEditModuleId: (v: string) => void
  editTestPointId: string
  setEditTestPointId: (v: string) => void
  editTpOptions: Array<{ id: string; title: string; moduleId?: string | null }>
  editPreconditions: string
  setEditPreconditions: (v: string) => void
  editTestData: string
  setEditTestData: (v: string) => void
  editTags: string[]
  setEditTags: (v: string[]) => void
  editSharedStepIds: string[]
  setEditSharedStepIds: (v: string[]) => void
  editSteps: StructuredStepItem[]
  setEditSteps: React.Dispatch<React.SetStateAction<StructuredStepItem[]>>
}

export function createCasesDrawers(
  kit: ClientKit,
  deps: {
    ReviewBadge: (props: { review: string }) => JSX.Element
    SharedStepPicker: (props: any) => JSX.Element | null
    StructuredStepsEditor: (props: any) => JSX.Element
    TableImportDrawer: (props: any) => JSX.Element
    SharedStepsDrawer: (props: any) => JSX.Element
  },
) {
  const {
    React,
    h,
    nowText,
    Badge,
    Button,
    ActionMenu,
    Select,
    Seg,
    Modal,
    ErrorBanner,
    Empty,
    Field,
    Drawer,
    DrawerSection,
    Kv,
    RunDrawer,
    EntityRef,
    TagInput,
    DrawerNav,
    navigateWorkbench,
    TableFrame,
  } = kit
  const { ReviewBadge, SharedStepPicker, StructuredStepsEditor, TableImportDrawer, SharedStepsDrawer } = deps

  function renderCasesOverlays(p: CasesOverlaysProps): JSX.Element {
    const { detail, rejectTarget } = p
    return h(
      React.Fragment,
      null,
      p.formOpen
        ? h(
            Drawer,
            {
              title: '新建结构化测试用例',
              subtitle: '保存为草稿后可提交 AI 预评审或批量审批',
              wide: true,
              dirty: Boolean(
                p.title.trim() ||
                p.preconditions.trim() ||
                p.testData.trim() ||
                p.tags.length > 0 ||
                p.newSteps.some((s) => s.action.trim() || s.expected.trim()),
              ),
              onClose: () => p.setFormOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => p.setFormOpen(false) }, '取消'),
                h(
                  'button',
                  { type: 'submit', form: 'tp-case-create-form', className: 'tp-btn tp-btn-primary', disabled: p.busy },
                  p.busy ? '保存中…' : '保存草稿',
                ),
              ),
            },
            h(ErrorBanner, { error: p.error }),
            h(
              'form',
              { id: 'tp-case-create-form', className: 'tp-stack', onSubmit: p.submitCreate },
              h(
                Field,
                { label: '用例标题' },
                h('input', {
                  className: 'tp-input',
                  value: p.title,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => p.setTitle(e.target.value),
                  placeholder: '例如：错误密码登录返回 401 且不泄露账号存在性',
                  required: true,
                }),
              ),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '功能模块' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: p.moduleId,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                        const nextMod = e.target.value
                        p.setModuleId(nextMod)
                        if (nextMod && p.testPointId && p.tpMap.get(p.testPointId)?.moduleId !== nextMod) {
                          p.setTestPointId('')
                        }
                      },
                    },
                    h('option', { value: '' }, '未指定模块'),
                    ...p.modules.map((module) =>
                      h('option', { key: module.id, value: module.id }, `${module.name}（${module.id}）`),
                    ),
                  ),
                ),
                h(
                  Field,
                  { label: '用例类型' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: p.caseKind,
                      'aria-label': '新建用例类型',
                      id: 'tp-case-create-kind',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                        p.setCaseKind(e.target.value as 'manual' | 'api' | 'web' | 'app'),
                    },
                    h('option', { value: 'manual' }, '功能 / 手工'),
                    h('option', { value: 'web' }, 'Web 端'),
                    h('option', { value: 'app' }, 'APP / 移动端'),
                    h('option', { value: 'api' }, '接口'),
                  ),
                ),
                h(
                  Field,
                  { label: '优先级' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: p.priority,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => p.setPriority(e.target.value),
                    },
                    ...p.priorityOptions.map((value) => h('option', { key: value, value }, value)),
                  ),
                ),
              ),
              h(
                Field,
                {
                  label: p.moduleId
                    ? `关联测试点（已按所选模块过滤，共 ${p.createTpOptions.length} 个）`
                    : '关联测试点（可选）',
                },
                h(
                  Select,
                  {
                    className: 'tp-select',
                    value: p.testPointId,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => p.setTestPointId(e.target.value),
                  },
                  h('option', { value: '' }, '未关联'),
                  ...p.createTpOptions.map((tp) =>
                    h('option', { key: tp.id, value: tp.id }, `${tp.title}（${tp.id}）`),
                  ),
                ),
              ),
              h(SharedStepPicker, {
                sharedSteps: p.sharedStepsList,
                selected: p.newSharedStepIds,
                onChange: p.setNewSharedStepIds,
              }),
              h(
                Field,
                { label: '操作步骤与预期结果' },
                h(StructuredStepsEditor, { rows: p.newSteps, setRows: p.setNewSteps }),
              ),
              h(
                'details',
                { className: 'tp-stack tp-more-fields' },
                h(
                  'summary',
                  { className: 'tp-hint tp-cursor-pointer' },
                  '更多信息（前置条件 / 测试数据 / 标签，可选）',
                ),
                h(
                  Field,
                  { label: '前置条件（可选）' },
                  h('textarea', {
                    className: 'tp-input',
                    rows: 2,
                    value: p.preconditions,
                    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => p.setPreconditions(e.target.value),
                    placeholder: '例如：已存在已激活测试账号，未处于锁定态',
                  }),
                ),
                h(
                  Field,
                  { label: '测试数据（可选）' },
                  h('textarea', {
                    className: 'tp-input',
                    rows: 2,
                    value: p.testData,
                    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => p.setTestData(e.target.value),
                    placeholder: '例如：username=demo_user，password=Wrong#123',
                  }),
                ),
                h(
                  Field,
                  { label: '标签（可选）' },
                  h(TagInput, {
                    value: p.tags,
                    onChange: p.setTags,
                    placeholder: '输入标签后按回车（如 冒烟 / 鉴权 / 边界）',
                    allowComma: true,
                  }),
                ),
              ),
            ),
          )
        : null,
      detail
        ? h(
            Drawer,
            {
              title: `${detail.id} · ${detail.title}`,
              subtitle: `${detail.priority} · ${p.moduleName(detail.moduleId)}`,
              wide: true,
              backdropDismiss: true,
              onClose: () => p.setDetailId(null),
              headerExtra: h(
                'div',
                { className: 'tp-row tp-gap-1 tp-items-center' },
                (() => {
                  const idx = p.filtered.findIndex((c) => c.id === detail.id)
                  return idx >= 0
                    ? h(DrawerNav, {
                        index: idx,
                        total: p.filtered.length,
                        label: '切换用例',
                        onPrev: () => p.setDetailId(p.filtered[idx - 1].id),
                        onNext: () => p.setDetailId(p.filtered[idx + 1].id),
                      })
                    : null
                })(),
                h(ActionMenu, {
                  label: '评审操作',
                  size: 'sm',
                  disabled: p.busy,
                  items: [
                    detail.review === 'passed' || detail.reviewStage === 'pending_review'
                      ? {
                          key: 'withdraw',
                          label: '撤回评审',
                          disabled: p.busy,
                          onClick: () => {
                            void p.withdrawReview(detail)
                          },
                        }
                      : null,
                    detail.pendingUpdate
                      ? {
                          key: 'no-update',
                          label: '确认无需修订',
                          disabled: p.busy,
                          onClick: () => {
                            void p.confirmNoUpdateCase(detail)
                          },
                        }
                      : null,
                    detail.review === 'rejected'
                      ? {
                          key: 'ai-revision',
                          label: '交 AI 修订',
                          disabled: p.busy,
                          onClick: () => {
                            void p.startCaseRevisionAi(detail)
                          },
                        }
                      : null,
                    {
                      key: 'pre-review',
                      label: 'AI 预评审',
                      disabled: p.busy,
                      onClick: () => {
                        void p.submitPreReview(detail)
                      },
                    },
                    {
                      key: 'reject',
                      label: '打回修订',
                      disabled: p.busy,
                      onClick: () => {
                        p.setRejectTarget(detail)
                        p.setRejectReason(detail.rejectReason ?? '')
                      },
                    },
                    detail.review !== 'passed'
                      ? {
                          key: 'pass',
                          label: '评审通过',
                          disabled: p.busy,
                          onClick: () => {
                            void p.patch(
                              detail.id,
                              { review: 'passed', status: 'confirmed' },
                              `${detail.id} 已评审通过`,
                            )
                          },
                        }
                      : null,
                    detail.status !== 'deprecated'
                      ? {
                          key: 'deprecate',
                          label: '标记废弃',
                          disabled: p.busy,
                          onClick: () => {
                            void p.patch(detail.id, { status: 'deprecated' }, `已废弃 ${detail.id}`)
                          },
                        }
                      : {
                          key: 'restore',
                          label: '恢复草稿',
                          disabled: p.busy,
                          onClick: () => {
                            void p.patch(detail.id, { status: 'draft' }, `已恢复 ${detail.id} 为草稿`)
                          },
                        },
                  ],
                }),
              ),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-group' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm tp-btn-danger',
                    disabled: p.busy,
                    onClick: () => {
                      void p.removeCase(detail)
                    },
                  },
                  '删除',
                ),
                h(
                  'button',
                  { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-primary', onClick: () => p.openEdit(detail) },
                  '编辑',
                ),
              ),
            },
            h(ErrorBanner, { error: p.error }),
            h(
              'div',
              { className: 'tp-drawer-meta-bar' },
              h(Badge, { status: detail.status }),
              h(ReviewBadge, { review: detail.review }),
              h('span', { className: 'tp-pill tp-pill-gray tp-mono' }, detail.priority),
              detail.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber' }, '待更新') : null,
              h(EntityRef, {
                id: detail.moduleId,
                name: detail.moduleId ? p.moduleMap.get(detail.moduleId) : null,
                fallback: '未归类',
              }),
              h(
                'div',
                { className: 'tp-row tp-ml-auto tp-gap-1 tp-flex-wrap' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    'data-testid': 'case-clone-btn',
                    disabled: p.busy,
                    onClick: () => p.cloneCase(detail),
                  },
                  '克隆用例',
                ),
                detail.review !== 'passed'
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm',
                        'data-testid': 'case-pass-and-next',
                        disabled: p.busy,
                        onClick: () => {
                          void p.passAndNext(detail)
                        },
                      },
                      p.busy ? '提交中…' : '通过并下一条',
                    )
                  : null,
              ),
            ),
            detail.review === 'rejected' && detail.rejectReason
              ? h(
                  'div',
                  { className: 'tp-callout tp-callout-danger' },
                  h('span', null, `打回原因：${detail.rejectReason}`),
                )
              : null,
            detail.aiPreReview
              ? h(
                  DrawerSection,
                  { title: 'AI 预评审结果' },
                  h(
                    'div',
                    { className: 'tp-row tp-gap-1 tp-flex-wrap' },
                    h(
                      'span',
                      { className: detail.aiPreReview.coverageOk ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-red' },
                      detail.aiPreReview.coverageOk ? '✓ 覆盖度达标' : '✗ 未关联模块/测试点',
                    ),
                    h(
                      'span',
                      { className: detail.aiPreReview.noDuplicate ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-red' },
                      detail.aiPreReview.noDuplicate ? '✓ 无重复标题' : '✗ 存在重复标题',
                    ),
                    h(
                      'span',
                      { className: detail.aiPreReview.specCompliant ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-red' },
                      detail.aiPreReview.specCompliant ? '✓ 步骤完整' : '✗ 步骤缺失',
                    ),
                  ),
                  renderMarkdown(h, String(detail.aiPreReview.summary ?? '')),
                )
              : null,
            h(
              DrawerSection,
              { title: '基础信息' },
              h(
                'dl',
                { className: 'tp-defect-fields' },
                h('dt', null, '功能模块'),
                h(
                  'dd',
                  null,
                  h(EntityRef, {
                    id: detail.moduleId,
                    name: detail.moduleId ? p.moduleMap.get(detail.moduleId) : null,
                    fallback: '未归类',
                  }),
                ),
                h('dt', null, '关联测试点'),
                h(
                  'dd',
                  null,
                  h(EntityRef, {
                    id: detail.testPointId,
                    name: detail.testPointId ? p.tpMap.get(detail.testPointId)?.title : null,
                    fallback: '未关联',
                  }),
                ),
                h('dt', null, '规范来源'),
                h(
                  'dd',
                  null,
                  detail.caseSpecId ? `${detail.caseSpecId}（v${Number(detail.caseSpecVersion) || 0}）` : '内置规范',
                ),
                h('dt', null, '团队覆盖'),
                h('dd', null, caseSpecCoverageLabel(detail)),
                detail.tags && detail.tags.length > 0
                  ? h(
                      React.Fragment,
                      null,
                      h('dt', null, '标签'),
                      h(
                        'dd',
                        null,
                        h(
                          'div',
                          { className: 'tp-tag-input-list' },
                          detail.tags.map((t, i) => h('span', { key: i, className: 'tp-pill tp-pill-gray' }, t)),
                        ),
                      ),
                    )
                  : null,
              ),
            ),
            detail.preconditions?.trim()
              ? h(DrawerSection, { title: '前置条件' }, renderMarkdown(h, String(detail.preconditions ?? '')))
              : null,
            detail.testData?.trim()
              ? h(DrawerSection, { title: '测试数据' }, renderMarkdown(h, String(detail.testData ?? '')))
              : null,
            Array.isArray(detail.sharedStepIds) && detail.sharedStepIds.length > 0
              ? h(
                  DrawerSection,
                  { title: `前置共享步骤（${detail.sharedStepIds.length}）` },
                  h(
                    'div',
                    { className: 'tp-stack tp-gap-2' },
                    detail.sharedStepIds.map((sid) => {
                      const found = p.sharedStepsList.find((s) => s.id === sid)
                      return h(
                        'div',
                        { key: sid, className: 'tp-card tp-p-3' },
                        h(
                          'div',
                          { className: 'tp-flex-row tp-gap-1' },
                          h('span', { className: 'tp-mono tp-pill tp-pill-blue' }, sid),
                          h('strong', null, found ? found.name : '（未找到或已移除）'),
                        ),
                        found && found.steps.length > 0
                          ? h(
                              'ol',
                              { className: 'tp-defect-steps', style: { margin: '4px 0 0 18px' } },
                              found.steps.map((st, idx) => h('li', { key: idx }, st)),
                            )
                          : null,
                      )
                    }),
                  ),
                )
              : null,
            h(
              DrawerSection,
              { title: '测试步骤与预期结果' },
              detail.structuredSteps && detail.structuredSteps.length > 0
                ? h(
                    TableFrame,
                    {
                      className: 'tp-table',
                      tableId: 'case-detail-steps',
                      narrowMode: 'table',
                      columns: [
                        { label: '#', width: '8%', align: 'right', compact: true },
                        { label: '操作步骤', width: '46%', align: 'left' },
                        { label: '预期结果', width: '46%', align: 'left' },
                      ],
                    },
                    h(
                      'tbody',
                      null,
                      detail.structuredSteps.map((st, idx) =>
                        h(
                          'tr',
                          { key: idx },
                          h('td', { className: 'tp-mono' }, String(st.seq ?? idx + 1)),
                          h('td', null, st.action),
                          h('td', null, st.expected || '—'),
                        ),
                      ),
                    ),
                  )
                : detail.steps.length > 0
                  ? h(
                      'ol',
                      { className: 'tp-defect-steps' },
                      detail.steps.map((step, index) => h('li', { key: index }, step)),
                    )
                  : h('div', { className: 'tp-hint' }, '暂无步骤，点击「编辑」补充操作步骤与预期结果。'),
            ),
            h(
              DrawerSection,
              { title: '关联自动化脚本（一对多）' },
              detail.linkedScriptSummaries && detail.linkedScriptSummaries.length > 0
                ? h(
                    'div',
                    { className: 'tp-stack tp-mb-2' },
                    ...detail.linkedScriptSummaries.map((s) =>
                      h(
                        'div',
                        { key: `${s.kind}-${s.id}`, className: 'tp-row tp-gap-1 tp-flex-wrap tp-items-center' },
                        h(
                          'span',
                          { className: 'tp-mono' },
                          `${s.id}（${s.kind === 'web' ? 'Web' : s.kind === 'app' ? 'APP' : '节点流'}）`,
                        ),
                        h(
                          'span',
                          {
                            className:
                              s.syncStatus === 'synced'
                                ? 'tp-pill tp-pill-green'
                                : s.syncStatus === 'upstream_deprecated'
                                  ? 'tp-pill tp-pill-gray'
                                  : 'tp-pill tp-pill-amber',
                          },
                          s.syncStatus === 'synced'
                            ? '已同步'
                            : s.syncStatus === 'upstream_warning'
                              ? '上游变更预警'
                              : s.syncStatus === 'pending_sync'
                                ? '待同步'
                                : '上游已废弃',
                        ),
                        s.latestRunStatus
                          ? h('span', { className: 'tp-hint' }, `最近运行：${p.runStatusLabel(s.latestRunStatus)}`)
                          : h('span', { className: 'tp-hint' }, '尚未正式运行'),
                      ),
                    ),
                  )
                : null,
              detail.webScriptId
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h(
                      'dl',
                      { className: 'tp-kv' },
                      h(
                        Kv,
                        { label: 'Web 脚本' },
                        `${detail.webScriptId}${p.detailWebScript ? ` · ${p.detailWebScript.name}` : ''}`,
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-row' },
                      h(Button, { size: 'sm', onClick: () => navigateWorkbench('web', 'cases') }, '查看 Web 脚本'),
                      h(
                        Button,
                        {
                          size: 'sm',
                          disabled: detail.status !== 'confirmed',
                          title: detail.status !== 'confirmed' ? '先确认用例' : undefined,
                          onClick: () => {
                            void p.generateWebForCase(detail)
                          },
                        },
                        '重新生成 Web',
                      ),
                    ),
                  )
                : h(
                    'div',
                    { className: 'tp-flex-between' },
                    h('span', { className: 'tp-hint' }, '尚未关联 Web 自动化脚本。'),
                    h(
                      Button,
                      {
                        size: 'sm',
                        disabled: detail.status !== 'confirmed',
                        title: detail.status !== 'confirmed' ? '先确认用例' : undefined,
                        onClick: () => {
                          void p.generateWebForCase(detail)
                        },
                      },
                      '生成 Web',
                    ),
                  ),
              detail.appScriptId
                ? h(
                    'div',
                    { className: 'tp-stack tp-mt-2' },
                    h(
                      'dl',
                      { className: 'tp-kv' },
                      h(
                        Kv,
                        { label: 'APP 脚本' },
                        `${detail.appScriptId}${p.detailAppScript ? ` · ${p.detailAppScript.name}` : ''}`,
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-row' },
                      h(Button, { size: 'sm', onClick: () => navigateWorkbench('app', 'cases') }, '查看 APP 脚本'),
                      p.appExecCapable
                        ? h(
                            Button,
                            {
                              size: 'sm',
                              disabled: detail.status !== 'confirmed',
                              title: detail.status !== 'confirmed' ? '先确认用例' : undefined,
                              onClick: () => {
                                void p.generateAppForCase(detail)
                              },
                            },
                            '重新生成 APP',
                          )
                        : null,
                    ),
                  )
                : p.appExecCapable
                  ? h(
                      'div',
                      { className: 'tp-flex-between tp-mt-2' },
                      h('span', { className: 'tp-hint' }, '尚未关联 APP 自动化脚本。'),
                      h(
                        Button,
                        {
                          size: 'sm',
                          disabled: detail.status !== 'confirmed',
                          title: detail.status !== 'confirmed' ? '先确认用例' : undefined,
                          onClick: () => {
                            void p.generateAppForCase(detail)
                          },
                        },
                        '生成 APP',
                      ),
                    )
                  : null,
            ),
            h(
              DrawerSection,
              { title: '最近运行记录（最多 50 条）' },
              p.detailRuns.loading
                ? h('div', { className: 'tp-hint' }, '加载中…')
                : p.detailRuns.error
                  ? h(ErrorBanner, { error: p.detailRuns.error })
                  : (p.detailRuns.data?.items ?? []).length === 0
                    ? h('div', { className: 'tp-hint' }, '暂无关联运行记录')
                    : h(
                        'div',
                        { className: 'tp-stack' },
                        (p.detailRuns.data?.items ?? []).map((r) =>
                          h(
                            'div',
                            { key: r.id, className: 'tp-flex-between' },
                            h(
                              'span',
                              { className: 'tp-mono' },
                              `${r.id} · ${p.runStatusLabel(r.status)} · ${nowText(r.startedAt)}`,
                            ),
                            h(Button, { size: 'sm', onClick: () => p.setOpenRunId(r.id) }, '查看运行'),
                          ),
                        ),
                      ),
            ),
          )
        : null,
      p.openRunId
        ? h(RunDrawer, {
            runId: p.openRunId,
            onClose: () => p.setOpenRunId(null),
            onRunChange: () => p.detailRuns.reload(),
          })
        : null,
      rejectTarget
        ? h(
            Modal,
            {
              title: `打回用例修订 · ${rejectTarget.id}`,
              description: rejectTarget.title,
              onClose: () => p.setRejectTarget(null),
              footer: h(
                'div',
                { className: 'tp-flex-row tp-flex-end tp-gap-2' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => p.setRejectTarget(null) }, '取消'),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-danger',
                    disabled: p.busy || !p.rejectReason.trim(),
                    onClick: () => {
                      void p.submitReject()
                    },
                  },
                  p.busy ? '提交中…' : '确认打回',
                ),
              ),
            },
            h(
              Field,
              { label: '打回原因（将展示在用例详情中供修订参考）' },
              h('textarea', {
                className: 'tp-input',
                rows: 4,
                value: p.rejectReason,
                placeholder: '说明缺失的边界条件、步骤歧义或不符合用例规范之处…',
                onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => p.setRejectReason(e.target.value),
              }),
            ),
          )
        : null,
      p.batchModalOpen
        ? h(
            Modal,
            {
              title: '批量生成 Web 自动化脚本',
              description: '将按顺序在单个测试模式会话中逐条生成，用例较多时预计耗时较长；仅包含「已确认」用例。',
              onClose: () => p.setBatchModalOpen(false),
              footer: h(
                React.Fragment,
                null,
                h(Button, { onClick: () => p.setBatchModalOpen(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: p.batchTargetCases.length === 0 || p.batchBusy,
                    onClick: () => {
                      const docObj = p.docsItems.find((d) => d.id === p.batchDocId)
                      const bName =
                        p.batchMode === 'doc' && docObj
                          ? `需求 ${docObj.title.slice(0, 24)}`
                          : `勾选 ${p.batchTargetCases.length} 条用例`
                      void p.startBatchGenerate(
                        p.batchTargetCases,
                        bName,
                        p.batchMode === 'doc' ? p.batchDocId || null : null,
                      )
                    },
                  },
                  p.batchBusy ? '创建中…' : `发起批量生成（${p.batchTargetCases.length} 条）`,
                ),
              ),
            },
            h(Seg, {
              value: p.batchMode,
              onChange: (v: string) => p.setBatchMode(v === 'doc' ? 'doc' : 'picked'),
              items: [
                {
                  value: 'picked',
                  label: `按勾选用例（${p.items.filter((c) => p.picked[c.id] && c.status === 'confirmed').length}）`,
                },
                { value: 'doc', label: '按需求名称' },
              ],
            }),
            p.batchMode === 'doc'
              ? h(
                  'div',
                  { className: 'tp-stack tp-mt-2' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: p.batchDocId,
                      'aria-label': '选择需求文档',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                        p.setBatchDocId(e.target.value)
                        p.setBatchExcluded({})
                      },
                    },
                    h('option', { value: '' }, '请选择需求文档…'),
                    ...p.docsItems.map((d) => h('option', { key: d.id, value: d.id }, `${d.title}（${d.id}）`)),
                  ),
                  p.batchDocId
                    ? p.docMatchedCases.length === 0
                      ? h('div', { className: 'tp-hint' }, '该需求下暂无已确认用例。')
                      : h(
                          'div',
                          { className: 'tp-stack', style: { maxHeight: 180, overflowY: 'auto' } },
                          h(
                            'div',
                            { className: 'tp-hint' },
                            `命中 ${p.docMatchedCases.length} 条已确认用例（已选 ${p.batchTargetCases.length} 条）：`,
                          ),
                          p.docMatchedCases.map((c) =>
                            h(
                              'label',
                              { key: c.id, className: 'tp-row tp-gap-1 tp-items-center tp-cursor-pointer' },
                              h('input', {
                                type: 'checkbox',
                                checked: !p.batchExcluded[c.id],
                                onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                  p.setBatchExcluded((prev) => ({ ...prev, [c.id]: !e.target.checked })),
                              }),
                              h('span', { className: 'tp-mono' }, c.id),
                              h('span', { className: 'tp-hint' }, c.title),
                            ),
                          ),
                        )
                    : null,
                )
              : h(
                  'div',
                  { className: 'tp-hint tp-mt-2' },
                  p.batchTargetCases.length > 0
                    ? `已选 ${p.batchTargetCases.length} 条已确认用例。`
                    : '请先在列表勾选「已确认」用例，或切换到「按需求名称」。',
                ),
          )
        : null,
      p.importDrawerOpen
        ? h(TableImportDrawer, {
            modules: p.modules,
            onClose: () => p.setImportDrawerOpen(false),
            onImported: (msg: string) => {
              p.setNotice(msg)
              p.reloadList()
            },
          })
        : null,
      p.sharedDrawerOpen
        ? h(SharedStepsDrawer, {
            sharedSteps: p.sharedStepsList,
            onReload: () => p.reloadSharedSteps(),
            onClose: () => p.setSharedDrawerOpen(false),
          })
        : null,
      p.batchDrawerOpen
        ? h(
            Drawer,
            {
              title: 'Web 自动化批量生成批次',
              subtitle: '进度按「是否出现新关联脚本」实时判定；可结束批次并对未生成项发起重试。',
              wide: true,
              backdropDismiss: true,
              onClose: () => p.setBatchDrawerOpen(false),
            },
            p.batchesItems.length === 0
              ? h(Empty, {
                  text: '暂无批量生成批次',
                  hint: '勾选已确认用例后在批量操作条点「批量生成 Web」即可创建批次。',
                })
              : h(
                  'div',
                  { className: 'tp-stack' },
                  p.batchesItems.map((b) => {
                    const retryIds = b.entries
                      .filter((e) => e.state !== 'generated' && p.batchRetryPicked[e.caseId])
                      .map((e) => e.caseId)
                    return h(
                      DrawerSection,
                      { key: b.id, title: `${b.id} · ${b.name}（${b.status === 'finished' ? '已结束' : '进行中'}）` },
                      h(
                        'div',
                        { className: 'tp-hint' },
                        `已生成 ${b.counts.generated} / 待生成 ${b.counts.pending} / 未生成 ${b.counts.unlinked}（共 ${b.counts.total} 条）`,
                      ),
                      h(
                        'div',
                        { className: 'tp-row tp-gap-1 tp-mt-1' },
                        b.status === 'active'
                          ? h(
                              Button,
                              {
                                size: 'sm',
                                onClick: () => {
                                  void p.finishBatch(b.id)
                                },
                              },
                              '结束批次',
                            )
                          : null,
                        retryIds.length > 0
                          ? h(
                              Button,
                              {
                                size: 'sm',
                                variant: 'primary',
                                onClick: () => {
                                  const targets = p.items.filter((c) => retryIds.includes(c.id))
                                  p.setBatchRetryPicked({})
                                  void p.startBatchGenerate(targets, `重试 ${b.id}`, b.docId ?? null)
                                },
                              },
                              `重试选中（${retryIds.length}）`,
                            )
                          : null,
                      ),
                      h(
                        'div',
                        { className: 'tp-stack tp-mt-2', style: { maxHeight: 200, overflowY: 'auto' } },
                        b.entries.map((entry) =>
                          h(
                            'div',
                            { key: entry.caseId, className: 'tp-row tp-flex-between' },
                            h(
                              'label',
                              {
                                className: 'tp-row tp-gap-1 tp-items-center',
                                style: { cursor: entry.state !== 'generated' ? 'pointer' : 'default' },
                              },
                              entry.state !== 'generated'
                                ? h('input', {
                                    type: 'checkbox',
                                    checked: p.batchRetryPicked[entry.caseId] === true,
                                    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                      p.setBatchRetryPicked((prev) => ({ ...prev, [entry.caseId]: e.target.checked })),
                                  })
                                : null,
                              h('span', { className: 'tp-mono' }, entry.caseId),
                              h('span', { className: 'tp-hint' }, entry.title),
                            ),
                            h(
                              'span',
                              { className: 'tp-mono' },
                              entry.state === 'generated'
                                ? `已生成 ${entry.webScriptId}`
                                : entry.state === 'pending'
                                  ? '待生成'
                                  : '未生成',
                            ),
                          ),
                        ),
                      ),
                    )
                  }),
                ),
          )
        : null,
      p.editId
        ? h(
            Drawer,
            {
              title: `编辑用例 · ${p.editId}`,
              subtitle: '支持结构化前置条件、测试数据、标签与步骤预期编辑',
              wide: true,
              dirty: (() => {
                const cur = p.items.find((item) => item.id === p.editId)
                return Boolean(
                  cur &&
                  (p.editTitle !== cur.title ||
                    p.editPriority !== cur.priority ||
                    p.editModuleId !== (cur.moduleId ?? '') ||
                    p.editPreconditions !== (cur.preconditions ?? '') ||
                    p.editTestData !== (cur.testData ?? '')),
                )
              })(),
              onClose: () => p.setEditId(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm tp-btn-danger',
                    disabled: p.editBusy,
                    onClick: () => {
                      const current = p.items.find((item) => item.id === p.editId)
                      if (current) void p.removeCase(current)
                    },
                  },
                  '删除用例',
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => p.setEditId(null) }, '取消'),
                  h(
                    'button',
                    {
                      type: 'submit',
                      form: 'tp-case-edit-form',
                      className: 'tp-btn tp-btn-primary',
                      disabled: p.editBusy,
                    },
                    p.editBusy ? '保存中…' : '保存修改',
                  ),
                ),
              ),
            },
            p.editError ? h(ErrorBanner, { error: p.editError }) : null,
            p.editWasPassed
              ? h(
                  'div',
                  { className: 'tp-callout tp-callout-warn' },
                  h(
                    'span',
                    null,
                    '提示：该用例当前为「评审通过」状态；保存内容修订后将自动重置为草稿待复审，并向关联的自动化脚本发出上游变更预警。',
                  ),
                )
              : null,
            h(
              'form',
              { id: 'tp-case-edit-form', className: 'tp-stack', onSubmit: p.saveEdit },
              h(
                Field,
                { label: '标题' },
                h('input', {
                  className: 'tp-input',
                  value: p.editTitle,
                  maxLength: 200,
                  required: true,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => p.setEditTitle(e.target.value),
                }),
              ),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '用例类型' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: p.editKind,
                      'aria-label': '编辑用例类型',
                      id: 'tp-case-edit-kind',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                        p.setEditKind(e.target.value as 'manual' | 'api' | 'web' | 'app'),
                    },
                    h('option', { value: 'manual' }, '功能 / 手工'),
                    h('option', { value: 'web' }, 'Web 端'),
                    h('option', { value: 'app' }, 'APP / 移动端'),
                    h('option', { value: 'api' }, '接口'),
                  ),
                ),
                h(
                  Field,
                  { label: '优先级' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: p.editPriority,
                      'aria-label': '编辑用例优先级',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => p.setEditPriority(e.target.value),
                    },
                    ...p.priorityOptions.map((value) => h('option', { key: value, value }, value)),
                  ),
                ),
                h(
                  Field,
                  { label: '功能模块' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: p.editModuleId,
                      'aria-label': '编辑所属模块',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                        const nextMod = e.target.value
                        p.setEditModuleId(nextMod)
                        if (nextMod && p.editTestPointId && p.tpMap.get(p.editTestPointId)?.moduleId !== nextMod) {
                          p.setEditTestPointId('')
                        }
                      },
                    },
                    h('option', { value: '' }, '未指定模块'),
                    ...p.modules.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`)),
                  ),
                ),
              ),
              h(
                Field,
                {
                  label: p.editModuleId
                    ? `关联测试点（已按所选模块过滤，共 ${p.editTpOptions.length} 个）`
                    : '关联测试点',
                },
                h(
                  Select,
                  {
                    className: 'tp-select',
                    value: p.editTestPointId,
                    'aria-label': '编辑关联测试点',
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => p.setEditTestPointId(e.target.value),
                  },
                  h('option', { value: '' }, '未关联'),
                  ...p.editTpOptions.map((tp) => h('option', { key: tp.id, value: tp.id }, `${tp.title}（${tp.id}）`)),
                ),
              ),
              h(
                Field,
                { label: '前置条件' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 2,
                  value: p.editPreconditions,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => p.setEditPreconditions(e.target.value),
                }),
              ),
              h(
                Field,
                { label: '测试数据' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 2,
                  value: p.editTestData,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => p.setEditTestData(e.target.value),
                }),
              ),
              h(
                Field,
                { label: '标签' },
                h(TagInput, { value: p.editTags, onChange: p.setEditTags, allowComma: true }),
              ),
              h(SharedStepPicker, {
                sharedSteps: p.sharedStepsList,
                selected: p.editSharedStepIds,
                onChange: p.setEditSharedStepIds,
              }),
              h(
                Field,
                { label: '操作步骤与预期结果' },
                h(StructuredStepsEditor, { rows: p.editSteps, setRows: p.setEditSteps }),
              ),
            ),
          )
        : null,
    )
  }

  return { renderCasesOverlays }
}
