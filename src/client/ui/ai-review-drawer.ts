import type ReactType from 'react'
import type { ClientKit } from '../kit.js'

interface AiGenItem {
  assetType: string
  assetId: string
  op: 'create' | 'update'
  status: 'draft' | 'accepted' | 'rejected' | 'superseded'
}

interface AiGenBatch {
  id: string
  sessionId: string
  kind: string
  items: AiGenItem[]
  model: string
  skill: string
  createdAt: string
  updatedAt: string
}

const KIND_ZH: Record<string, string> = {
  rule: '业务规则',
  point: '测试点',
  clarification: '待澄清',
  testcase: '测试用例',
  scenario: '节点流',
  webscript: 'Web 脚本',
  perfscenario: '压测场景',
  caseSpec: '用例规范',
  docNormalize: '文档规范化',
  defect: '缺陷',
}

export function createAiReviewDrawer(
  kit: Pick<
    ClientKit,
    'React' | 'h' | 'useState' | 'call' | 'useLoad' | 'nowText' | 'Drawer' | 'DrawerSection' | 'Badge' | 'ErrorBanner' | 'Empty'
  >,
) {
  const { React, h, useState, call, useLoad, nowText, Drawer, DrawerSection, Badge, ErrorBanner, Empty } = kit

  function AiReviewDrawer(props: { onClose: () => void; onChanged?: () => void }): JSX.Element {
    const [tab, setTab] = useState<'generations' | 'invocations'>('generations')
    const [kindFilter, setKindFilter] = useState('')
    const [busyId, setBusyId] = useState<string | null>(null)
    const [actionError, setActionError] = useState<string | null>(null)
    const [tip, setTip] = useState<string | null>(null)
    const list = useLoad<{ items: AiGenBatch[]; total?: number }>(
      () => call(`/qa/api/ai/generations${kindFilter ? `?kind=${encodeURIComponent(kindFilter)}` : ''}`),
      [kindFilter],
    )
    const invList = useLoad<{ items: Array<{ id: string; source: string; toolName?: string; skill?: string; model?: { provider?: string; model?: string }; ms: number; status: string; paramsSummary: string; at: string }> }>(
      () => call('/qa/api/ai/invocations?limit=50'),
      [tab],
    )

    const reviewBatch = async (id: string, op: 'accept' | 'reject' | 'undo', assetIds?: string[]): Promise<void> => {
      setBusyId(id)
      setActionError(null)
      setTip(null)
      try {
        if (op === 'undo') {
          await call(`/qa/api/ai/generations/${encodeURIComponent(id)}/undo`, { method: 'POST', body: JSON.stringify({ assetIds }) })
          setTip(`已撤销批次 ${id} 的采纳/废弃状态，恢复为草稿`)
        } else {
          await call(`/qa/api/ai/generations/${encodeURIComponent(id)}/review`, {
            method: 'POST',
            body: JSON.stringify({ action: op, assetIds }),
          })
          setTip(`已完成批次 ${id} 的${op === 'accept' ? '采纳' : '废弃'}操作`)
        }
        list.reload()
        props.onChanged?.()
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusyId(null)
      }
    }

    const batches = list.data?.items ?? []

    return h(
      Drawer,
      {
        title: 'AI 生成统一审阅中心',
        subtitle: '集中审阅 10 类测试资产的 AI 生成草稿，支持采纳、废弃与撤销回滚。',
        onClose: props.onClose,
        width: 720,
      },
      h(
        DrawerSection,
        { title: '视图与筛选' },
        h(
          'div',
          { className: 'qa-row', style: { gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
          h(
            'button',
            { type: 'button', className: `qa-btn qa-btn-sm${tab === 'generations' ? ' qa-btn-primary' : ''}`, onClick: () => setTab('generations') },
            '生成审阅',
          ),
          h(
            'button',
            { type: 'button', className: `qa-btn qa-btn-sm${tab === 'invocations' ? ' qa-btn-primary' : ''}`, onClick: () => setTab('invocations') },
            'AI 调用追溯',
          ),
        ),
        tab === 'generations'
          ? h(
              'div',
              { className: 'qa-row', style: { gap: 8, flexWrap: 'wrap' } },
              h(
                'select',
                {
                  value: kindFilter,
                  onChange: (e: ReactType.ChangeEvent<HTMLSelectElement>) => setKindFilter(e.target.value),
                  style: { minWidth: 160 },
                },
                h('option', { value: '' }, '全部资产类型'),
                Object.entries(KIND_ZH).map(([k, label]) => h('option', { key: k, value: k }, label)),
              ),
              h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => list.reload() }, '刷新'),
            )
          : h(
              'div',
              { className: 'qa-row', style: { gap: 8, flexWrap: 'wrap' } },
              h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => invList.reload() }, '刷新调用记录'),
            ),
      ),
      h(ErrorBanner, { error: (tab === 'generations' ? list.error : invList.error) ?? actionError }),
      tip ? h('div', { className: 'qa-hint', style: { marginBottom: 10 } }, tip) : null,
      tab === 'invocations'
        ? (invList.data?.items ?? []).length > 0
          ? h(
              'div',
              { className: 'qa-stack', style: { gap: 8 } },
              (invList.data?.items ?? []).map((inv) =>
                h(
                  'div',
                  { key: inv.id, className: 'qa-card', style: { padding: 10 } },
                  h(
                    'div',
                    { className: 'qa-row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 } },
                    h('span', null, h('strong', { className: 'qa-mono' }, inv.id), ' · ', inv.toolName || inv.source),
                    h('span', { className: 'qa-hint' }, `${inv.ms}ms · ${inv.status} · ${nowText(inv.at)}`),
                  ),
                  inv.paramsSummary ? h('div', { className: 'qa-hint', style: { marginTop: 4, wordBreak: 'break-all' } }, inv.paramsSummary) : null,
                ),
              ),
            )
          : h(Empty, { text: '暂无 AI 调用追溯记录。' })
        : batches.length > 0
        ? h(
            'div',
            { className: 'qa-stack', style: { gap: 12 } },
            batches.map((batch) => {
              const draftCount = batch.items.filter((i) => i.status === 'draft').length
              const busy = busyId === batch.id
              return h(
                'div',
                { key: batch.id, className: 'qa-card', style: { padding: 12 } },
                h(
                  'div',
                  { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
                  h(
                    'div',
                    null,
                    h('strong', { className: 'qa-mono' }, batch.id),
                    ' · ',
                    h('span', null, KIND_ZH[batch.kind] ?? batch.kind),
                    ' · ',
                    h('span', { className: 'qa-hint' }, `共 ${batch.items.length} 条（待审 ${draftCount}）`),
                  ),
                  h(
                    'div',
                    { className: 'qa-row', style: { gap: 6, flexWrap: 'wrap' } },
                    h('button', { type: 'button', className: 'qa-btn qa-btn-sm qa-btn-primary', disabled: busy, onClick: () => void reviewBatch(batch.id, 'accept') }, '全部采纳'),
                    h('button', { type: 'button', className: 'qa-btn qa-btn-sm', disabled: busy, onClick: () => void reviewBatch(batch.id, 'reject') }, '废弃'),
                    h('button', { type: 'button', className: 'qa-btn qa-btn-sm', disabled: busy, onClick: () => void reviewBatch(batch.id, 'undo') }, '撤销'),
                  ),
                ),
                h(
                  'div',
                  { className: 'qa-hint', style: { marginTop: 4 } },
                  `会话：${batch.sessionId || '—'}${batch.skill ? ` · 技能：${batch.skill}` : ''}${batch.model ? ` · 模型：${batch.model}` : ''} · ${nowText(batch.updatedAt)}`,
                ),
                h(
                  'div',
                  { className: 'qa-row', style: { gap: 6, flexWrap: 'wrap', marginTop: 8 } },
                  batch.items.map((item) =>
                    h(
                      'span',
                      { key: item.assetId, className: 'qa-badge', style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
                      h('span', { className: 'qa-mono' }, item.assetId),
                      h(Badge, { status: item.status === 'accepted' ? 'confirmed' : item.status === 'rejected' ? 'deprecated' : 'draft' }),
                    ),
                  ),
                ),
              )
            }),
          )
        : h(Empty, { text: '当前工作区暂无 AI 生成批次记录；在测试模式会话生成资产后可在此集中审阅。' }),
    )
  }

  return { AiReviewDrawer }
}
