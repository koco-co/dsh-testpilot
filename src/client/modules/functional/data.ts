/**
 * 知识数据、设置、源码与经验沉淀视图。
 */
import type React from 'react'
import type { ClientKit, MissingCredentialItem } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import type { DocItem, GitCommitItem, ExperienceItem } from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

export function createDataSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    useActiveWorkspaceId,
    activateImportedWorkspace,
    queueRestoreNotice,
    consumeRestoreNotice,
    navigateWorkbench,
    confirmDialog,
    downloadFile,
    nowText,
    formatDate,
    shortRepoPath,
    Badge,
    Button,
    Select,
    FilterBar,
    TagInput,
    QuickLinks,
    RowActions,
    Drawer,
    DrawerSection,
    ErrorBanner,
    Empty,
    Field,
    InfoTip,
    Pager,
    usePaged,
  } = kit

  function KnowledgeDataPage(): JSX.Element {
    const docs = useLoad<{ items: DocItem[] }>(() => call('/tp/api/docs'), [])
    const items = docs.data?.items ?? []
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: docs.error }),
      h(QuickLinks, {
        links: [
          { label: '去项目文档', moduleId: 'testsuite', pageId: 'docs' },
          { label: '看数据表统计', moduleId: 'testsuite', pageId: 'settings-data' },
        ],
      }),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `数据与知识库（${items.length}）`),
          h('span', { className: 'tp-hint' }, '需求文档索引；导入与编辑在「项目文档」页'),
        ),
        items.length === 0
          ? h(Empty, { text: '还没有文档：在「项目文档」粘贴 PRD 或 OpenAPI 文档。' })
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '标题'), h('th', null, '格式'), h('th', null, '状态'), h('th', null, '更新时间'))),
              h(
                'tbody',
                null,
                items.map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', { className: 'tp-mono' }, item.id),
                    h('td', null, item.title),
                    h('td', { className: 'tp-mono' }, item.format),
                    h('td', null, h(Badge, { status: item.status })),
                    h('td', { className: 'tp-hint' }, nowText(item.updatedAt)),
                  ),
                ),
              ),
            ),
      ),
    )
  }

  /* ---------- 项目设置与数据（v1.3）：备份 / 恢复 ---------- */

  interface BackupPayload {
    exportedAt: string
    formatVersion: number
    tables: Record<string, Record<string, Record<string, unknown>>>
  }

  function SettingsDataPage(): JSX.Element {
    const backup = useLoad<BackupPayload>(() => call('/tp/api/backup'), [])
    const audit = useLoad<{ items: Array<{ id: string; at: string; action: string; target: string; detail: string }> }>(() => call('/tp/api/audit?limit=20'), [])
    const [message, setMessage] = useState<string | null>(null)
    const [localError, setLocalError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [restoreText, setRestoreText] = useState('')
    const [confirmText, setConfirmText] = useState('')
    const [restoreMode, setRestoreMode] = useState<'overwrite' | 'new_workspace'>('overwrite')
    const [missingCredentials, setMissingCredentials] = useState<MissingCredentialItem[]>([])
    // 当前激活工作区：new_workspace 恢复会切到新工作区并让本页按 workspaceId 重挂载，下面据此消费一次暂存提示。
    const currentWorkspaceId = useActiveWorkspaceId()
    useEffect(() => {
      const pending = consumeRestoreNotice(currentWorkspaceId)
      if (!pending) return
      setMessage(pending.message)
      setMissingCredentials(pending.missingCredentials)
    }, [currentWorkspaceId])
    const tables = backup.data?.tables ?? {}
    const names = Object.keys(tables).sort()
    const total = names.reduce((sum, name) => sum + Object.keys(tables[name] ?? {}).length, 0)
    async function exportAssets(): Promise<void> {
      setBusy(true)
      setLocalError(null)
      try {
        const exported = (await call('/tp/api/assets/export?format=yaml')) as { filename: string; content: string; contentType: string }
        downloadFile(exported.filename, exported.content, exported.contentType || 'application/yaml; charset=utf-8')
        setMessage('已导出资产 YAML（含接口/用例/文档等，不含密钥）。')
      } catch (err) {
        setLocalError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    async function sanitizeTraces(): Promise<void> {
      setBusy(true)
      setLocalError(null)
      setMessage(null)
      try {
        const res = (await call('/tp/api/artifacts/sanitize-traces', { method: 'POST' })) as { scanned?: number; sanitized?: number }
        setMessage(`历史 trace 扫描完成：共扫描 ${res.scanned ?? 0} 个，已脱敏更新 ${res.sanitized ?? 0} 个。`)
      } catch (err) {
        setLocalError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    function download(): void {
      if (!backup.data) return
      downloadFile(
        `dsh-testpilot-backup-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(backup.data, null, 2),
        'application/json',
      )
    }
    async function restore(): Promise<void> {
      setBusy(true)
      setLocalError(null)
      setMessage(null)
      setMissingCredentials([])
      try {
        const parsed = JSON.parse(restoreText) as unknown
        const data = (await call('/tp/api/backup/restore', {
          method: 'POST',
          body: JSON.stringify({ backup: parsed, confirm: confirmText, mode: restoreMode }),
        })) as {
          counts?: Record<string, number>
          snapshotName?: string
          plansPaused?: boolean
          missingCredentials?: Array<{ kind: 'environment' | 'db'; id: string; name: string }>
          /** mode='new_workspace' 时后端真实创建的新工作区；overwrite 不带此字段。 */
          newWorkspace?: { workspaceId?: string; title?: string; path?: string } | null
        }
        const restoredEntries = Object.entries((data?.counts ?? {}) as Record<string, number>)
        const rowCount = restoredEntries.reduce((sum, [, value]) => sum + (Number(value) || 0), 0)
        const snapshotTip = data?.snapshotName ? `（已自动生成恢复前快照 ${String(data.snapshotName)}）` : ''
        const pausedTip = data?.plansPaused ? '；所有定时计划已暂停，计划授权凭证已作废' : ''
        const modeTip = restoreMode === 'new_workspace' ? '；安全配置已重置为最严默认值' : ''
        // missingCredentials 里的 id 是「恢复后工作区」里的新 ID：只有切到新工作区，下面的直达链接才可达。
        const missingList: MissingCredentialItem[] = (Array.isArray(data?.missingCredentials) ? data.missingCredentials : [])
          .map((item) => ({ kind: item.kind, id: String(item.id ?? ''), name: String(item.name || item.id || '') }))
          .filter((item) => item.id.length > 0)
        const newWorkspaceId = String(data?.newWorkspace?.workspaceId ?? '').trim()
        const newWorkspaceTitle = String(data?.newWorkspace?.title || newWorkspaceId)
        const switched = Boolean(newWorkspaceId && newWorkspaceId !== currentWorkspaceId)
        const switchTip = switched ? `；已自动切换到新工作区「${newWorkspaceTitle}」` : ''
        const restoredMessage = `已恢复备份：${restoredEntries.length} 张表、${rowCount} 条记录${snapshotTip}${pausedTip}${modeTip}${switchTip}`
        if (switched) {
          // 切工作区会让本页（SettingsDataPage）按 workspaceId 重挂载：先把成功提示 + 缺失凭据清单暂存为按新工作区绑定的 pending notice，
          // 由重挂载后的 SettingsDataPage 消费一次；否则这次的新 ID 凭据清单会随旧实例一起丢失。
          queueRestoreNotice({ workspaceId: newWorkspaceId, message: restoredMessage, missingCredentials: missingList, newWorkspace: true })
          await activateImportedWorkspace({ workspaceId: newWorkspaceId, title: newWorkspaceTitle, path: data?.newWorkspace?.path })
        } else {
          setMessage(restoredMessage)
          setMissingCredentials(missingList)
        }
        setRestoreText('')
        setConfirmText('')
        backup.reload()
        audit.reload()
      } catch (err) {
        setLocalError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const disabled = busy || restoreText.trim() === '' || confirmText !== 'RESTORE'
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: backup.error ?? localError }),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `项目设置与数据（${names.length} 张表 / ${total} 条记录）`),
          h('span', { className: 'tp-hint' }, `备份生成时间 ${backup.data ? nowText(backup.data.exportedAt) : '—'}`),
        ),
        h(
          'div',
          { className: 'tp-row' },
          h('button', { type: 'button', className: 'tp-btn', onClick: download, disabled: !backup.data }, '导出备份 JSON'),
          h('button', { type: 'button', className: 'tp-btn', onClick: () => { void exportAssets() }, disabled: busy }, '导出资产 YAML'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-ghost', onClick: () => { void sanitizeTraces() }, disabled: busy }, '脱敏历史 trace'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-ghost', onClick: () => backup.reload() }, '刷新统计'),
        ),
        h('div', { className: 'tp-hint' }, '导出文件已对运行记录、接口请求头/体及环境变量中的凭据（Authorization/Cookie/token/password）做脱敏处理。'),
        names.length === 0
          ? h(Empty, { text: '还没有可备份的数据。' })
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '数据表'), h('th', null, '记录数'))),
              h(
                'tbody',
                null,
                names.map((name) =>
                  h('tr', { key: name }, h('td', { className: 'tp-mono' }, name), h('td', null, String(Object.keys(tables[name] ?? {}).length))),
                ),
              ),
            ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '恢复备份'),
          h('span', { className: 'tp-hint' }, '恢复会清空当前全部测试资产并写入备份内容，请先导出当前备份'),
        ),
        h(
          'div',
          { style: { padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 12 } },
          h(
            Field,
            { label: '备份 JSON' },
            h('textarea', {
              value: restoreText,
              onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setRestoreText(event.target.value),
              placeholder: '粘贴「导出备份」得到的 JSON 内容…',
            }),
          ),
          h(
            Field,
            {
              label: '恢复方式',
              hint:
                restoreMode === 'new_workspace'
                  ? '导入到新建空白工作区：后端会真实创建一个新的空白工作区并写入备份，完成后自动切换到新工作区（保留本页提示与待补填凭据清单）；安全配置重置为最严默认值。'
                  : '覆盖当前工作区业务数据：当前安全配置（白名单/脱敏/AI 外发开关）保留，历史审计日志保留并合并。',
            },
            h(
              'select',
              {
                className: 'tp-input',
                value: restoreMode,
                'aria-label': '恢复方式',
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                  setRestoreMode(event.target.value === 'new_workspace' ? 'new_workspace' : 'overwrite'),
              },
              h('option', { value: 'overwrite' }, '覆盖当前工作区（保留当前安全配置）'),
              h('option', { value: 'new_workspace' }, '导入到新建空白工作区（重置安全配置）'),
            ),
          ),
          h(
            'div',
            { className: 'tp-row' },
            h(
              Field,
              { label: '确认口令' },
              h('input', {
                className: 'tp-input',
                value: confirmText,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setConfirmText(event.target.value),
                placeholder: '输入 RESTORE',
              }),
            ),
            h('button', { type: 'button', className: 'tp-btn tp-btn-danger', onClick: () => { void restore() }, disabled, title: busy ? undefined : restoreText.trim() === '' ? '请先粘贴导出的备份 JSON' : confirmText !== 'RESTORE' ? '请输入确认口令 RESTORE' : undefined }, busy ? '恢复中…' : '恢复备份'),
          ),
          message ? h('div', { className: 'tp-hint' }, message) : null,
          missingCredentials.length > 0
            ? h(
                'div',
                { className: 'tp-summary tp-summary-warn', role: 'status', 'data-testid': 'tp-missing-credentials' },
                h(
                  'div',
                  { className: 'tp-summary-head' },
                  h(
                    'div',
                    { className: 'tp-summary-heading' },
                    h('span', { className: 'tp-summary-title' }, `恢复完成，有 ${missingCredentials.length} 项凭据待补填`),
                    h(
                      'span',
                      { className: 'tp-summary-sub' },
                      '备份不包含密钥，以下环境或数据库连接的密钥字段已清空；逐条点击右侧按钮可直达对应配置页补填，补填后相关节点流与计划才能正常调用。',
                    ),
                  ),
                ),
                h(
                  'ul',
                  { className: 'tp-cred-list' },
                  missingCredentials.map((item) => {
                    const isEnv = item.kind === 'environment'
                    const moduleId = isEnv ? 'api' : 'db'
                    const pageId = isEnv ? 'environments' : 'connections'
                    const actionLabel = isEnv ? '去修复' : '去配置'
                    const kindLabel = isEnv ? '环境' : '数据库'
                    const displayName = item.name || item.id
                    return h(
                      'li',
                      {
                        key: `${item.kind}:${item.id}`,
                        className: 'tp-cred-item',
                        'data-credential-kind': item.kind,
                        'data-credential-id': item.id,
                      },
                      h(
                        'div',
                        { className: 'tp-cred-main' },
                        h('span', { className: 'tp-cred-kind' }, kindLabel),
                        h('span', { className: 'tp-cred-name', title: displayName }, displayName),
                        h('span', { className: 'tp-cred-id tp-mono' }, `（${item.id}）`),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm tp-btn-primary tp-cred-action',
                          'data-testid': `tp-credential-fix-${item.kind}-${item.id}`,
                          title: isEnv
                            ? `前往「接口自动化 → 环境」修复 ${displayName} 的凭据`
                            : `前往「数据库配置 → 连接」修复 ${displayName} 的凭据`,
                          'aria-label': `${actionLabel}：${kindLabel} ${displayName}（${item.id}）`,
                          onClick: () => navigateWorkbench(moduleId, pageId),
                        },
                        actionLabel,
                      ),
                    )
                  }),
                ),
                h(QuickLinks, {
                  hint: '批量入口：',
                  links: [
                    { label: '接口测试环境列表', moduleId: 'api', pageId: 'environments' },
                    { label: '数据库连接列表', moduleId: 'db', pageId: 'connections' },
                  ],
                }),
              )
            : null,
        ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '审计日志'),
          h('span', { className: 'tp-hint' }, '记录环境变量导入、密钥轮换等敏感操作（最近 20 条）'),
        ),
        audit.data?.items?.length
          ? h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '时间'), h('th', null, '操作'), h('th', null, '对象'), h('th', null, '说明'))),
              h(
                'tbody',
                null,
                audit.data.items.map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', { className: 'tp-hint' }, nowText(item.at)),
                    h('td', { className: 'tp-mono' }, item.action),
                    h('td', { className: 'tp-mono' }, item.target),
                    h('td', null, item.detail || '—'),
                  ),
                ),
              ),
            )
          : h(Empty, { text: '暂无审计记录：导入环境变量或轮换密钥后会出现在这里。' }),
      ),
    )
  }

  /* ---------- 数据库配置：SQLite / MySQL / PostgreSQL 只读客户端 ---------- */


  function SourcePage(): JSX.Element {
    const overview = useLoad<{ available?: boolean; reason?: string; branch: string; repo: string; status: string[]; commits: GitCommitItem[]; sourceDir?: string; baseline?: string; baselineAt?: string; range?: string }>(() => call('/tp/api/source/overview'), [])
    const sourceReady = Boolean(overview.data && overview.data.available !== false)
    const commits = sourceReady ? (overview.data?.commits ?? []) : []
    const [dirDraft, setDirDraft] = useState('')
    const [configBusy, setConfigBusy] = useState(false)
    const [configMsg, setConfigMsg] = useState<string | null>(null)
    const [configError, setConfigError] = useState<string | null>(null)
    /** 源码目录可能来自工作区路径；加载完成后仅在没有编辑草稿时同步，避免覆盖用户输入。 */
    React.useEffect(() => {
      if (overview.data?.sourceDir) setDirDraft(overview.data.sourceDir)
    }, [overview.data?.sourceDir])
    const saveDir = async (): Promise<void> => {
      setConfigBusy(true)
      setConfigError(null)
      setConfigMsg(null)
      try {
        const data = (await call('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: dirDraft.trim() }) })) as { sourceDir?: string }
        setConfigMsg('源码目录已保存：' + (data.sourceDir ?? dirDraft.trim()) + '；后续变更影响按该仓库分析。')
        overview.reload()
      } catch (error) {
        setConfigError(toErrorMessage(error))
      } finally {
        setConfigBusy(false)
      }
    }
    const saveBaseline = async (): Promise<void> => {
      setConfigBusy(true)
      setConfigError(null)
      setConfigMsg(null)
      try {
        const data = (await call('/tp/api/source/baseline', { method: 'POST' })) as { baseline?: string; baselineAt?: string }
        setConfigMsg('已保存当前版本作为分析基线：' + (data.baseline ?? '') + '；之后的分析会比较「基线..HEAD」。')
        overview.reload()
      } catch (error) {
        setConfigError(toErrorMessage(error))
      } finally {
        setConfigBusy(false)
      }
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(QuickLinks, {
        hint: '源码与版本页负责登记分析目录与基线；具体业务影响分析请到「变更影响」「业务分析」。',
        links: [
          { label: '去变更影响', moduleId: 'testsuite', pageId: 'change-impact' },
          { label: '去业务分析', moduleId: 'testsuite', pageId: 'business-analysis' },
          { label: '去回归清单', moduleId: 'testsuite', pageId: 'regression' },
        ],
      }),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '仓库配置与提交概览', h(InfoTip, { text: '登记被测 Git 仓库并设置分析基线，留空时默认使用当前工作区路径。' }))),
        h(
          'div',
          { className: 'tp-stack', style: { padding: '0 16px 14px' } },
          h(
            'label',
            { className: 'tp-field' },
            h('span', null, '源码目录'),
            h('input', {
              className: 'tp-input tp-mono',
              value: dirDraft,
              placeholder: '源码目录（留空则使用当前测试工作区路径）',
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDirDraft(event.target.value),
              'aria-label': '源码目录',
            }),
            h('span', { className: 'tp-hint' }, '例如 ~/Projects/testing/crapi-e2e；必须是 Git 仓库，保存时会校验。'),
          ),
          h('div', { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
            h('button', { className: 'tp-btn', disabled: configBusy, onClick: () => { void saveDir() } }, configBusy ? '保存中…' : '保存目录'),
            h('button', { className: 'tp-btn', disabled: configBusy || !sourceReady, onClick: () => { void saveBaseline() } }, configBusy ? '保存中…' : '保存当前版本'),
            h(InfoTip, { text: '将当前 HEAD 设为基线，后续仅分析新增提交。' }),
          ),
          configMsg ? h('div', { className: 'tp-success' }, configMsg) : null,
          configError ? h('div', { className: 'tp-error' }, configError) : null,
        ),
        sourceReady && overview.data
          ? h(
              'div',
              { className: 'tp-stack', style: { padding: '0 16px 16px' } },
              h('div', { className: 'tp-hint', title: overview.data.sourceDir ?? overview.data.repo }, `分析目录：${overview.data.sourceDir ?? shortRepoPath(overview.data.repo)}`),
              overview.data.baseline ? h('div', { className: 'tp-hint' }, `分析基线：${overview.data.baseline}${overview.data.baselineAt ? `（${nowText(overview.data.baselineAt)} 保存）` : ''}`) : h('div', { className: 'tp-hint' }, '分析基线：未设置（默认分析最近一次提交）'),
              overview.data.range ? h('div', { className: 'tp-hint' }, `分析范围：${overview.data.range}`) : null,
              h('div', { className: 'tp-hint' }, `分支：${overview.data.branch}`),
              h('div', { className: 'tp-hint' }, `工作区变更：${overview.data.status.length} 个文件`),
              overview.data.status.length > 0 ? h('pre', { className: 'tp-mono tp-doc-editor' }, overview.data.status.slice(0, 12).join('\n')) : null,
              h('h4', null, '最近提交'),
              h(
                'table',
                { className: 'tp-table' },
                h('thead', null, h('tr', null, h('th', null, '提交'), h('th', null, '日期'), h('th', null, '作者'), h('th', null, '说明'))),
                h('tbody', null, commits.map((commit) => h('tr', { key: commit.hash }, h('td', { className: 'tp-mono' }, commit.hash), h('td', null, formatDate(commit.date)), h('td', null, commit.author), h('td', null, commit.subject)))),
              ),
            )
          : overview.loading
            ? h('div', { className: 'tp-hint', style: { padding: '0 16px 16px' } }, '加载中…')
            : h(Empty, { text: '源码不可用', hint: (overview.data?.reason || overview.error || '当前工作区不是 Git 仓库或未登记源码目录') + '；可在上方填写 Git 仓库路径后重试。' }),
      ),
      h('div', { className: 'tp-analysis-muted' }, '需要基于提交 diff 做变更影响分析？到「变更影响」页发起 AI 分析。'),
    )
  }

  /** 经验沉淀（EXP-###，项目知识库）：支持新建/查看/编辑/删除、标签筛选、复制与分页。 */
  function ExperiencePage(): JSX.Element {
    const list = useLoad<{ items: ExperienceItem[] }>(() => call('/tp/api/experiences?limit=200'), [])
    const [query, setQuery] = useState('')
    const [tagFilter, setTagFilter] = useState('')
    const [createOpen, setCreateOpen] = useState(false)
    const [detailId, setDetailId] = useState<string | null>(null)
    const [editMode, setEditMode] = useState(false)
    const [title, setTitle] = useState('')
    const [content, setContent] = useState('')
    const [tags, setTags] = useState<string[]>([])
    const [editTitle, setEditTitle] = useState('')
    const [editContent, setEditContent] = useState('')
    const [editTags, setEditTags] = useState<string[]>([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)

    const items = list.data?.items ?? []
    const allTags = Array.from(new Set(items.flatMap((item) => item.tags ?? []))).sort()

    const openDetail = (item: ExperienceItem, startEdit = false): void => {
      setDetailId(item.id)
      setEditTitle(item.title)
      setEditContent(item.content ?? '')
      setEditTags([...(item.tags ?? [])])
      setEditMode(startEdit)
      setError(null)
    }

    const submitCreate = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!title.trim()) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/experiences', { method: 'POST', body: JSON.stringify({ title: title.trim(), content: content.trim(), tags }) })
        setTitle('')
        setContent('')
        setTags([])
        setCreateOpen(false)
        setNotice('已新建经验沉淀')
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const submitEdit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!detailId || !editTitle.trim()) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/experiences/${encodeURIComponent(detailId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: editTitle.trim(), content: editContent.trim(), tags: editTags }),
        })
        setEditMode(false)
        setNotice(`已更新经验 ${detailId}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (id: string): Promise<void> => {
      try {
        await call(`/tp/api/experiences/${id}`, { method: 'DELETE' })
        if (detailId === id) {
          setDetailId(null)
          setEditMode(false)
        }
        setNotice(`已删除经验 ${id}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const kw = query.trim().toLowerCase()
    const visible = items.filter((item) => {
      if (tagFilter && !(item.tags ?? []).includes(tagFilter)) return false
      if (kw && ![item.id, item.title, item.content, ...(item.tags ?? [])].join(' ').toLowerCase().includes(kw)) return false
      return true
    })
    const pagedExp = usePaged(visible)
    const detailItem = detailId ? items.find((item) => item.id === detailId) ?? null : null
    const activeFilterCount = [query.trim(), tagFilter].filter(Boolean).length

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      notice
        ? h(
            'div',
            { className: 'tp-callout tp-callout-success', role: 'status' },
            h('span', null, notice),
            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setNotice(null) }, '知道了'),
          )
        : null,
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `经验沉淀（${visible.length}${visible.length !== items.length ? ` / ${items.length}` : ''}）`),
          h(Button, { variant: 'primary', onClick: () => { setError(null); setCreateOpen(true) } }, '新建经验'),
        ),
        h(
          FilterBar,
          { activeCount: activeFilterCount },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            placeholder: '搜索编号、标题、标签或正文…',
            'aria-label': '搜索经验沉淀',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
          }),
          allTags.length > 0
            ? h(
                Select,
                { className: 'tp-select', value: tagFilter, 'aria-label': '按标签筛选', onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setTagFilter(e.target.value) },
                h('option', { value: '' }, '全部标签'),
                ...allTags.map((tag) => h('option', { key: tag, value: tag }, tag)),
              )
            : null,
          activeFilterCount > 0 ? h(Button, { size: 'sm', onClick: () => { setQuery(''); setTagFilter('') } }, '清空筛选') : null,
        ),
        items.length === 0
          ? h(Empty, { text: '还没有经验沉淀', hint: '沉淀排障与测试经验，供 AI 会话与团队复看。', action: h(Button, { onClick: () => setCreateOpen(true) }, '新建经验') })
          : visible.length === 0
            ? h(Empty, { text: '没有匹配的经验条目', action: h(Button, { onClick: () => { setQuery(''); setTagFilter('') } }, '清除筛选') })
            : h(
                'div',
                { className: 'tp-stack', style: { padding: '0 16px 16px', gap: 10 } },
                pagedExp.items.map((item) =>
                  h(
                    'div',
                    { key: item.id, className: 'tp-exp-card' },
                    h(
                      'div',
                      { className: 'tp-exp-card-head' },
                      h(
                        'button',
                        { type: 'button', className: 'tp-exp-card-title', onClick: () => openDetail(item) },
                        h('span', { className: 'tp-mono', style: { marginRight: 8, color: 'var(--tp-text-tertiary)', fontWeight: 500 } }, item.id),
                        item.title,
                      ),
                      h(RowActions, {
                        direct: [
                          { label: '查看', onClick: () => openDetail(item) },
                          { label: '编辑', onClick: () => openDetail(item, true) },
                        ],
                        overflow: [
                          {
                            label: '复制正文',
                            onClick: () => {
                              void copyText(item.content || item.title).then(() => setNotice(`已复制 ${item.id} 正文`))
                            },
                          },
                          {
                            label: '删除',
                            danger: true,
                            onClick: () => {
                              void confirmDialog(`删除经验 ${item.id}？删除后不可恢复。`, { title: '删除经验沉淀', confirmLabel: '确认删除', danger: true }).then((ok) => {
                                if (ok) void remove(item.id)
                              })
                            },
                          },
                        ],
                      }),
                    ),
                    item.tags.length > 0
                      ? h(
                          'div',
                          { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap' } },
                          item.tags.map((tag) =>
                            h(
                              'button',
                              {
                                key: tag,
                                type: 'button',
                                className: 'tp-tag',
                                style: { cursor: 'pointer', border: tagFilter === tag ? '1px solid var(--tp-fill-primary)' : undefined },
                                onClick: () => setTagFilter((prev) => (prev === tag ? '' : tag)),
                              },
                              tag,
                            ),
                          ),
                        )
                      : null,
                    item.content ? h('div', { className: 'tp-clamp-3 tp-hint', style: { lineHeight: 1.6 } }, item.content) : null,
                    h(
                      'div',
                      { className: 'tp-row', style: { gap: 12, fontSize: 'var(--tp-fs-xs)', color: 'var(--tp-text-tertiary)' } },
                      h('span', null, '更新于 ' + nowText(item.meta.updatedAt)),
                      typeof item.citeCount === 'number' && item.citeCount > 0 ? h('span', null, `已引用 ${item.citeCount} 次`) : null,
                    ),
                  ),
                ),
              ),
        visible.length > 0 ? h(Pager, { page: pagedExp.page, total: visible.length, onPage: pagedExp.setPage }) : null,
      ),
      createOpen
        ? h(
            Drawer,
            {
              title: '新建经验沉淀',
              subtitle: '沉淀测试方法、环境踩坑或接口编排经验，供团队与 AI 会话检索。',
              wide: true,
              onClose: () => setCreateOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(Button, { disabled: busy, onClick: () => setCreateOpen(false) }, '取消'),
                h('button', { type: 'submit', form: 'tp-exp-create-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存经验'),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'form',
              { id: 'tp-exp-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(Field, { label: '标题' }, h('input', { className: 'tp-input', value: title, required: true, placeholder: '例如：Petstore v3 接口 path 需带 /api/v3 前缀', onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTitle(event.target.value) })),
              h(Field, { label: '标签' }, h(TagInput, { value: tags, onChange: setTags, allowComma: true, placeholder: '输入标签后回车（如 接口编排 / 节点流）' })),
              h(Field, { label: '内容' }, h('textarea', { className: 'tp-input', rows: 10, value: content, placeholder: '记录背景、根因、实测结论或注意事项…', onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value) })),
            ),
          )
        : null,
      detailItem
        ? h(
            Drawer,
            {
              title: editMode ? `编辑经验 · ${detailItem.id}` : detailItem.title,
              subtitle: `${detailItem.id} · 更新于 ${nowText(detailItem.meta.updatedAt)}${typeof detailItem.citeCount === 'number' && detailItem.citeCount > 0 ? ` · 已引用 ${detailItem.citeCount} 次` : ''}`,
              wide: true,
              onClose: () => {
                setDetailId(null)
                setEditMode(false)
              },
              footer: editMode
                ? h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h(Button, { disabled: busy, onClick: () => setEditMode(false) }, '取消'),
                    h('button', { type: 'submit', form: 'tp-exp-edit-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存修改'),
                  )
                : h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      h(Button, { size: 'sm', onClick: () => setEditMode(true) }, '编辑'),
                      h(Button, { size: 'sm', onClick: () => { void copyText(detailItem.content || detailItem.title).then(() => setNotice(`已复制 ${detailItem.id} 正文`)) } }, '复制正文'),
                      h(
                        Button,
                        {
                          size: 'sm',
                          variant: 'danger',
                          onClick: () => {
                            void confirmDialog(`删除经验 ${detailItem.id}？删除后不可恢复。`, { title: '删除经验沉淀', confirmLabel: '确认删除', danger: true }).then((ok) => {
                              if (ok) void remove(detailItem.id)
                            })
                          },
                        },
                        '删除',
                      ),
                    ),
                    h(Button, { onClick: () => setDetailId(null) }, '关闭'),
                  ),
            },
            h(ErrorBanner, { error }),
            editMode
              ? h(
                  'form',
                  { id: 'tp-exp-edit-form', className: 'tp-stack', onSubmit: submitEdit },
                  h(Field, { label: '标题' }, h('input', { className: 'tp-input', value: editTitle, required: true, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditTitle(e.target.value) })),
                  h(Field, { label: '标签' }, h(TagInput, { value: editTags, onChange: setEditTags, allowComma: true })),
                  h(Field, { label: '内容' }, h('textarea', { className: 'tp-input', rows: 12, value: editContent, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditContent(e.target.value) })),
                )
              : h(
                  'div',
                  { className: 'tp-stack' },
                  detailItem.tags.length > 0
                    ? h(
                        DrawerSection,
                        { title: '标签' },
                        h('div', { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap' } }, detailItem.tags.map((tag) => h('span', { key: tag, className: 'tp-tag' }, tag))),
                      )
                    : null,
                  h(
                    DrawerSection,
                    { title: '经验正文' },
                    detailItem.content
                      ? h('p', { className: 'tp-drawer-text-block' }, detailItem.content)
                      : h('div', { className: 'tp-hint' }, '暂无正文内容'),
                  ),
                ),
          )
        : null,
    )
  }

  /** 需求覆盖（只读派生）：文档/规则/测试点/用例的覆盖口径。 */

  return { KnowledgeDataPage, SettingsDataPage, SourcePage, ExperiencePage }
}
