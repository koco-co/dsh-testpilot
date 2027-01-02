/**
 * 接口详情抽屉的三栏视图渲染辅助：文档（Doc）、分栏调试工作台（Debug）、关联用例（Cases）。
 * 从 interfaces-workbench.ts 拆出，降低单文件体积与维护冲突面。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { SOURCE_LABEL } from '../../workbench-config.js'
import { buildCurlCommand } from '../../../shared/curl.js'
import type { AssertionDraft, ExtractDraft, RulesErrors } from '../../rules-editor.js'
import type { EnvVarSuggestion } from './env-var-autocomplete.js'
import { extractJsonLeaves, filterJsonLeaves } from './response-json-picker.js'
import { API_ACTIONS, type ApiItem, type EnvItem, type RunRecord } from './types.js'

export interface DocTabProps {
  visible: boolean
  item: ApiItem
  headersText: string
  setHeadersText: (next: string) => void
  headersError: string | null
  setHeadersError: (next: string | null) => void
  headersMessage: string | null
  setHeadersMessage: (next: string | null) => void
  headersSaving: boolean
  saveHeaders: () => Promise<void>
  assertionDrafts: AssertionDraft[]
  extractDrafts: ExtractDraft[]
  rulesErrors: RulesErrors | null
  rulesSaving: boolean
  rulesMessage: string | null
  setAssertionDrafts: (next: AssertionDraft[]) => void
  setExtractDrafts: (next: ExtractDraft[]) => void
  setRulesErrors: (next: RulesErrors | null) => void
  setRulesMessage: (next: string | null) => void
  saveRules: () => Promise<void>
  requestParams: Array<{ in: string; name: string; required?: boolean; type?: string }>
  responseFields: string[]
  responseExamples: string[]
  errorCodes: Array<{
    code?: string | number
    status?: string | number
    description?: string
    message?: string
    reason?: string
  }>
  assertions: unknown[]
  extracts: unknown[]
}

export interface DataRowResult {
  runId: string
  index: number
  name: string
  status: string
  statusCode: number | null
  ms: number
}

export interface DebugTabProps {
  visible: boolean
  item: ApiItem
  envs: EnvItem[]
  environmentId: string
  headersText: string
  setHeadersText: (next: string) => void
  bodyText: string
  setBodyText: (next: string) => void
  bodyError: string | null
  setBodyError: (next: string | null) => void
  validateBodyText: (raw: string) => string | null
  bodyFields: Array<{ name: string; required?: boolean; type?: string }>
  bodyWarnings: string[]
  variablesText: string
  setVariablesText: (next: string) => void
  headersAreaRef: React.RefObject<HTMLTextAreaElement>
  bodyAreaRef: React.RefObject<HTMLTextAreaElement>
  variablesAreaRef: React.RefObject<HTMLTextAreaElement>
  variablesFieldRef: React.RefObject<HTMLDivElement>
  resultAnchorRef: React.RefObject<HTMLDivElement>
  envVarSuggestions: EnvVarSuggestion[]
  envOnlySuggestions: EnvVarSuggestion[]
  quickAddDebugVariable: (name: string) => void
  execFieldError: { field: 'env' | 'headers' | 'variables' | 'body'; message: string } | null
  setExecFieldError: (next: { field: 'env' | 'headers' | 'variables' | 'body'; message: string } | null) => void
  running: boolean
  execute: () => Promise<void>
  formatBodyText: () => void
  savingBody: boolean
  saveInterfaceBody: () => Promise<void>
  requestError: string | null
  setActionError: (next: string | null) => void
  setCurlPasteText: (next: string) => void
  setCurlPasteError: (next: string | null) => void
  setCurlModalOpen: (next: boolean) => void
  dataRowsText: string
  setDataRowsText: (next: string) => void
  dataBusy: boolean
  dataRunId: string | null
  dataConfirmStop: boolean
  setDataConfirmStop: (next: boolean) => void
  executeDataDriven: () => Promise<void>
  stopDataDriven: () => Promise<void>
  dataResult: {
    rows: DataRowResult[]
    summary: { total: number; passed: number; failed: number; skipped?: number }
  } | null
  pagedDataRows: { items: DataRowResult[]; page: number; setPage: (page: number) => void }
  execResult: RunRecord | null
  execFlash: boolean
  execCopied: boolean
  copyExecError: () => Promise<void>
  adoptNotice: string | null
  leafFilter: string
  setLeafFilter: (next: string) => void
  adoptingKey: string | null
  adoptSchemaAssertionFromResponse: () => Promise<void>
  adoptAssertionFromResponse: (path: string, value: unknown) => Promise<void>
  adoptExistsAssertionFromResponse: (path: string) => Promise<void>
  adoptExtractFromResponse: (path: string, varName: string) => Promise<void>
  /** A6 多协议调试参数 */
  protocolAction: string
  setProtocolAction: (next: string) => void
  protocolWaitMessage: boolean
  setProtocolWaitMessage: (next: boolean) => void
  protocolQos: 0 | 1
  setProtocolQos: (next: 0 | 1) => void
  protocolRetain: boolean
  setProtocolRetain: (next: boolean) => void
  protocolTimeoutMs: string
  setProtocolTimeoutMs: (next: string) => void
}

export interface CasesTabProps {
  visible: boolean
  apiId: string
  item: ApiItem
  linkedCases: Array<{ id: string; title: string; priority: string; status: string }>
  pagedLinkedCases: {
    items: Array<{ id: string; title: string; priority: string; status: string }>
    page: number
    setPage: (page: number) => void
  }
  onClose: () => void
  onOpenGenerate: () => void
  onRefresh?: () => void
  onRunAll?: () => void | Promise<void>
  running?: boolean
  runnableCount?: number
}

export interface InterfaceDependencyTabProps {
  visible: boolean
  item: ApiItem
  loading: boolean
  graph: {
    nodes: Array<{ id: string; name: string; method: string; path: string }>
    mappings: Array<{
      id: string
      sourceInterfaceId: string
      sourceField: string
      targetInterfaceId: string
      targetParam: string
      targetIn: string
      basis: string
      status: string
      origin?: string
      confidence?: string
      note?: string
    }>
  } | null
  onRefresh: () => void
  /** A8：在详情内维护参数映射并回写依赖图谱。 */
  busy?: string | null
  message?: string | null
  error?: string | null
  formOpen?: boolean
  direction?: 'source' | 'target'
  otherId?: string
  sourceField?: string
  targetParam?: string
  targetIn?: 'path' | 'query' | 'header' | 'body'
  onToggleForm?: () => void
  onCancelForm?: () => void
  setDirection?: (next: 'source' | 'target') => void
  setOtherId?: (next: string) => void
  setSourceField?: (next: string) => void
  setTargetParam?: (next: string) => void
  setTargetIn?: (next: 'path' | 'query' | 'header' | 'body') => void
  onCreate?: () => void
  onConfirm?: (id: string) => void
  onDelete?: (id: string, status: string) => void
}

export function createInterfaceWorkbenchTabs(
  kit: ClientKit,
  helpers: {
    rulesEditor: {
      renderRules: (props: {
        drafts: { assertions: AssertionDraft[]; extracts: ExtractDraft[] }
        errors: RulesErrors | null
        onChange: (next: { assertions: AssertionDraft[]; extracts: ExtractDraft[] }) => void
      }) => React.ReactNode
    }
    VarAutocompleteField: (props: any) => JSX.Element
    VarPreviewStrip: (props: {
      text: string
      suggestions: EnvVarSuggestion[]
      onQuickAddMissing: (name: string) => void
    }) => JSX.Element | null
    KvJsonEditor: (props: any) => JSX.Element
  },
) {
  const {
    React,
    h,
    useState,
    requestPageAction,
    nowText,
    Badge,
    Button,
    Select,
    showToast,
    Modal,
    DrawerSection,
    Kv,
    Empty,
    Field,
    AssertionsTable,
    CsvImportButton,
    TableFrame,
    Pager,
  } = kit
  const { rulesEditor, VarAutocompleteField, VarPreviewStrip, KvJsonEditor } = helpers

  function protocolTable(columns: string[], rows: Array<Array<React.ReactNode>>, emptyText: string): JSX.Element {
    if (rows.length === 0) return h(Empty, { text: emptyText })
    return h(
      'div',
      { style: { overflowX: 'auto' } },
      h(
        'table',
        { className: 'tp-table' },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            columns.map((column) => h('th', { key: column }, column)),
          ),
        ),
        h(
          'tbody',
          null,
          rows.map((row, rowIndex) =>
            h(
              'tr',
              { key: rowIndex },
              row.map((cell, cellIndex) => h('td', { key: cellIndex }, cell)),
            ),
          ),
        ),
      ),
    )
  }

  function ProtocolDocPanel(props: { item: ApiItem }): JSX.Element {
    const { item } = props
    const doc = item.protocolDoc ?? null
    const [active, setActive] = useState('connection')
    if (!doc) return h('div', { className: 'tp-hint' }, '该接口暂无协议文档。')
    const isWebSocket = (item.protocol ?? doc.protocol) === 'websocket'
    const tabs = isWebSocket
      ? [
          { key: 'connection', label: '连接与鉴权' },
          { key: 'client', label: '客户端消息' },
          { key: 'server', label: '服务端消息' },
          { key: 'subscribe', label: '订阅主题' },
          { key: 'close', label: '错误关闭码' },
          { key: 'source', label: '文档来源' },
        ]
      : [
          { key: 'connection', label: '连接与鉴权' },
          { key: 'attrs', label: '主题属性' },
          { key: 'source', label: '文档来源' },
        ]
    const activeTab = tabs.some((entry) => entry.key === active) ? active : tabs[0].key
    const kvList = (entries: Array<{ label: string; value: string }>, emptyText: string): JSX.Element =>
      entries.length === 0
        ? h(Empty, { text: emptyText })
        : h(
            'dl',
            { className: 'tp-kv' },
            entries.map((entry, index) =>
              h(
                Kv,
                { key: `${entry.label}-${index}`, label: entry.label },
                h('span', { className: 'tp-mono' }, entry.value || '—'),
              ),
            ),
          )
    let body: JSX.Element
    if (activeTab === 'connection') {
      body = kvList(doc.connection, '文档未提供连接与鉴权信息。')
    } else if (activeTab === 'client' || activeTab === 'server' || activeTab === 'subscribe') {
      const list =
        activeTab === 'client' ? doc.clientMessages : activeTab === 'server' ? doc.serverMessages : doc.subscribeTopics
      body = protocolTable(
        [activeTab === 'subscribe' ? '主题' : '类型', '说明', '字段'],
        list.map((entry) => [
          h('span', { className: 'tp-mono' }, entry.name),
          entry.description || '—',
          entry.fields.length > 0 ? entry.fields.join(', ') : '—',
        ]),
        '暂无记录',
      )
    } else if (activeTab === 'close') {
      body = protocolTable(
        ['关闭码', '含义', '处理建议'],
        doc.closeCodes.map((entry) => [entry.code, entry.meaning || '—', entry.action || '—']),
        '暂无错误关闭码记录',
      )
    } else if (activeTab === 'attrs') {
      body = kvList(doc.attributes, '暂无主题属性')
    } else {
      body = h(
        'dl',
        { className: 'tp-kv' },
        h(Kv, { label: '文档名称' }, doc.title || '—'),
        h(Kv, { label: '版本' }, doc.version || '—'),
        h(Kv, { label: '协议' }, doc.protocol === 'websocket' ? 'WebSocket' : 'MQTT'),
        h(Kv, { label: '来源文件' }, h('span', { className: 'tp-mono' }, doc.sourceFile || '—')),
        h(Kv, { label: '来源章节' }, doc.sourceSection || '—'),
      )
    }
    return h(
      React.Fragment,
      null,
      h(
        'div',
        { className: 'tp-tabs', role: 'tablist', 'aria-label': '协议文档子页签' },
        tabs.map((entry) =>
          h(
            'button',
            {
              key: entry.key,
              type: 'button',
              role: 'tab',
              'aria-selected': activeTab === entry.key,
              className: `tp-seg-item${activeTab === entry.key ? ' tp-seg-item-active' : ''}`,
              onClick: () => setActive(entry.key),
            },
            entry.label,
          ),
        ),
      ),
      h('div', { className: 'tp-mt-2' }, body),
    )
  }

  function basicInfo(item: ApiItem): JSX.Element {
    return h(
      DrawerSection,
      { title: '基本信息' },
      h(
        'dl',
        { className: 'tp-kv' },
        h(Kv, { label: '编号' }, h('span', { className: 'tp-mono' }, item.id)),
        h(Kv, { label: '名称' }, item.name),
        h(Kv, { label: '方法 / 路径' }, h('span', { className: 'tp-mono' }, `${item.method} ${item.path}`)),
        item.protocol && item.protocol !== 'http'
          ? h(Kv, { label: '协议' }, item.protocol === 'websocket' ? 'WebSocket' : 'MQTT')
          : null,
        h(Kv, { label: '模块' }, item.module || '—'),
        h(Kv, { label: '来源' }, item.source ? (SOURCE_LABEL[item.source] ?? item.source) : '—'),
        h(Kv, { label: '状态' }, h(Badge, { status: item.status })),
        h(Kv, { label: '说明' }, item.summary || '—'),
        h(Kv, { label: '更新时间' }, nowText(item.updatedAt)),
      ),
    )
  }

  function renderDocTab(p: DocTabProps): JSX.Element {
    const { item } = p
    const protocol = item.protocol ?? item.protocolDoc?.protocol ?? 'http'
    if (protocol !== 'http') {
      return h(
        'div',
        { style: { display: p.visible ? undefined : 'none' } },
        basicInfo(item),
        h(DrawerSection, { title: '协议文档' }, h(ProtocolDocPanel, { item: item })),
      )
    }
    return h(
      React.Fragment,
      null,
      h(
        'div',
        { style: { display: p.visible ? undefined : 'none' } },
        basicInfo(item),
        h(
          DrawerSection,
          { title: '请求定义' },
          h(
            Field,
            { label: '请求头（JSON 对象）' },
            h('textarea', {
              value: p.headersText,
              rows: 3,
              className: p.headersError ? 'tp-input-err' : undefined,
              onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                p.setHeadersText(event.target.value)
                p.setHeadersError(null)
                p.setHeadersMessage(null)
              },
              placeholder: '{"Authorization":"Bearer {{token}}"}',
            }),
            p.headersError ? h('div', { className: 'tp-field-err' }, p.headersError) : null,
            h(
              'div',
              { className: 'tp-flex-row tp-gap-2 tp-mt-2' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  disabled: p.headersSaving,
                  onClick: () => {
                    void p.saveHeaders()
                  },
                },
                p.headersSaving ? '保存中…' : '保存请求头',
              ),
              h('span', { className: 'tp-hint' }, '支持 {{变量}}，如 Authorization: Bearer {{token}}。'),
              p.headersMessage ? h('span', { className: 'tp-success' }, p.headersMessage) : null,
            ),
          ),
          h('div', { className: 'tp-hint tp-mt-2' }, '请求体'),
          h(
            'dl',
            { className: 'tp-kv tp-mt-1' },
            h(Kv, { label: '内容类型' }, h('span', { className: 'tp-mono' }, item.contentType ?? 'application/json')),
          ),
          (item.formData ?? []).length > 0
            ? h(
                'div',
                { className: 'tp-mt-2' },
                h('div', { className: 'tp-hint' }, '表单字段'),
                h(
                  'ul',
                  { className: 'tp-ul-compact' },
                  (item.formData ?? [])
                    .slice(0, 30)
                    .map((field) =>
                      h(
                        'li',
                        { key: field.name },
                        h('span', { className: 'tp-mono' }, field.name),
                        field.type === 'file' ? '（文件）' : '（文本）',
                        field.required ? '必填' : '可选',
                      ),
                    ),
                ),
              )
            : null,
          item.body && item.body.trim()
            ? h('pre', { className: 'tp-code' }, item.body)
            : h(
                'div',
                { className: 'tp-hint' },
                '该接口未配置请求体；可在「调试」标签编辑后保存为接口请求体，节点流执行时会自动发送。',
              ),
          (item.contentType ?? '').includes('multipart/form-data')
            ? h(
                'div',
                { className: 'tp-hint tp-mt-2' },
                '文件字段的值在调试请求体中填写本机绝对路径（单个文件不超过 5 MB），例如 {"file":"/tmp/avatar.png"}；执行时按 multipart/form-data 上传，路径不会入库。',
              )
            : null,
          (item.contentType ?? '').includes('x-www-form-urlencoded')
            ? h(
                'div',
                { className: 'tp-hint tp-mt-2' },
                '表单字段在调试请求体中按 JSON 对象填写，例如 {"username":"demo","password":"pass"}，执行时按 application/x-www-form-urlencoded 发送。',
              )
            : null,
          h(
            'div',
            { className: 'tp-mt-3' },
            rulesEditor.renderRules({
              drafts: { assertions: p.assertionDrafts, extracts: p.extractDrafts },
              errors: p.rulesErrors,
              onChange: (next) => {
                p.setAssertionDrafts(next.assertions)
                p.setExtractDrafts(next.extracts)
                p.setRulesErrors(null)
                p.setRulesMessage(null)
              },
            }),
          ),
          h(
            'div',
            { className: 'tp-flex-row tp-mt-3' },
            h(
              'button',
              {
                type: 'button',
                className: item.status === 'draft' ? 'tp-btn' : 'tp-btn tp-btn-primary',
                disabled: p.rulesSaving,
                onClick: () => {
                  void p.saveRules()
                },
              },
              p.rulesSaving ? '保存中…' : '保存断言与提取',
            ),
            p.rulesMessage ? h('span', { className: 'tp-success' }, p.rulesMessage) : null,
          ),
          h(
            'div',
            { className: 'tp-hint tp-mt-2' },
            '保存后对接口调试、批量执行与节点流执行生效；节点流步骤未单独配置时沿用此处的断言与提取规则。',
          ),
        ),
      ),
      h(
        'div',
        { style: { display: p.visible ? undefined : 'none' } },
        h(
          DrawerSection,
          { title: '响应说明' },
          item.docSource
            ? h(
                'dl',
                { className: 'tp-kv' },
                h(Kv, { label: '来源文档' }, item.docSource.title),
                item.docSource.version ? h(Kv, { label: '文档版本' }, item.docSource.version) : null,
                item.docSource.fileName
                  ? h(Kv, { label: '文件名' }, h('span', { className: 'tp-mono' }, item.docSource.fileName))
                  : null,
                item.docSource.sourceId
                  ? h(Kv, { label: '契约来源' }, h('span', { className: 'tp-mono' }, item.docSource.sourceId))
                  : null,
                item.docSource.lastImportedAt
                  ? h(Kv, { label: '上次同步' }, nowText(item.docSource.lastImportedAt))
                  : null,
                item.docSource.reviewRequired
                  ? h(
                      Kv,
                      { label: '契约状态' },
                      h('span', { className: 'tp-badge tp-badge-draft' }, '契约已变更，相关用例待复核'),
                    )
                  : null,
              )
            : h('div', { className: 'tp-hint' }, '手工登记的接口没有来源文档信息。'),
          h('div', { className: 'tp-hint tp-mt-3' }, '请求参数（路径 / 查询 / 请求头）'),
          p.requestParams.length > 0
            ? h(
                'ul',
                { className: 'tp-ul-compact' },
                p.requestParams
                  .slice(0, 30)
                  .map((param) =>
                    h(
                      'li',
                      { key: `${param.in}:${param.name}` },
                      h('span', { className: 'tp-mono' }, param.name),
                      `（${param.in === 'path' ? '路径' : param.in === 'query' ? '查询' : '请求头'}）`,
                      param.required ? '必填' : '可选',
                      param.type ? `，类型 ${param.type}` : '',
                    ),
                  ),
              )
            : h(
                'div',
                { className: 'tp-hint' },
                item.source === 'manual' ? '手工接口未登记参数。' : '文档未解析到路径 / 查询 / 请求头参数。',
              ),
          h('div', { className: 'tp-hint tp-mt-3' }, '响应字段'),
          p.responseFields.length > 0
            ? h(
                'div',
                { className: 'tp-hint' },
                p.responseFields.slice(0, 40).join('、') + (p.responseFields.length > 40 ? ' 等' : ''),
              )
            : h('div', { className: 'tp-hint' }, '文档未解析到响应字段。'),
          h('div', { className: 'tp-hint tp-mt-3' }, '响应示例'),
          p.responseExamples.length > 0
            ? p.responseExamples.map((example, index) =>
                h(
                  'div',
                  { key: `example-${index}`, className: 'tp-mt-2' },
                  h('div', { className: 'tp-hint' }, `示例 ${index + 1}`),
                  h('pre', { className: 'tp-code' }, example),
                ),
              )
            : h('div', { className: 'tp-hint' }, '文档未提供 2xx 响应示例；可切到「调试」查看真实响应。'),
          h('div', { className: 'tp-hint tp-mt-3' }, '错误码'),
          p.errorCodes.length > 0
            ? h(
                'ul',
                { className: 'tp-ul-compact' },
                p.errorCodes.map((entry, index) =>
                  h(
                    'li',
                    { key: `${entry.code ?? entry.status ?? index}` },
                    h(
                      'span',
                      { className: 'tp-mono' },
                      entry.status && entry.code && String(entry.code) !== String(entry.status)
                        ? `${entry.status} · ${entry.code}`
                        : String(entry.status ?? entry.code ?? '—'),
                    ),
                    entry.description || entry.message || entry.reason
                      ? `：${entry.description ?? entry.message ?? entry.reason}`
                      : '',
                  ),
                ),
              )
            : h(
                'div',
                { className: 'tp-hint' },
                item.source === 'manual'
                  ? '手工登记的接口暂未提供错误码定义；可在「调试」中执行异常用例后查看真实状态码。'
                  : '接口文档未解析到错误码定义；可参考响应示例与「调试」返回的状态码。',
              ),
          h(
            'div',
            { className: 'tp-hint tp-mt-3' },
            `当前配置：断言 ${p.assertions.length} 条，变量提取 ${p.extracts.length} 条。`,
          ),
          h(
            'div',
            { className: 'tp-hint' },
            '断言与变量提取在上方「请求定义」中配置并保存；运行详情会展示每条断言的预期值与实际值，以及本次提取到的变量。',
          ),
        ),
      ),
    )
  }

  function renderDebugTab(p: DebugTabProps): JSX.Element {
    const { item, execResult } = p
    const protocol = item.protocol ?? item.protocolDoc?.protocol ?? 'http'
    if (protocol !== 'http') {
      const isWs = protocol === 'websocket'
      const actionOptions = isWs
        ? [
            { value: 'connect', label: '连接（connect）' },
            { value: 'send', label: '发送（send）' },
            { value: 'receive', label: '接收消息（receive）' },
          ]
        : [
            { value: 'publish', label: '发布消息（publish）' },
            { value: 'subscribe', label: '订阅主题（subscribe）' },
            { value: 'receive', label: '订阅并接收（receive）' },
          ]
      const status = execResult?.response?.status ?? null
      const statusLabel = isWs ? `WS ${status ?? '—'}` : `MQTT 返回码 ${status ?? '—'}`
      const statusOk = isWs ? status === 101 : status === 0
      return h(
        'div',
        { style: { display: p.visible ? undefined : 'none' } },
        h(
          DrawerSection,
          { title: '协议调试' },
          h(
            'div',
            { className: 'tp-split-workbench' },
            h(
              'div',
              { className: 'tp-split-pane' },
              h(
                'div',
                { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                h(
                  'span',
                  { className: 'tp-hint tp-m-0' },
                  `运行环境：${p.environmentId ? (p.envs.find((env) => env.id === p.environmentId)?.name ?? p.environmentId) : '未选择'}（${isWs ? 'WebSocket 地址由环境 baseUrl 或接口路径拼接，支持 http/https/ws/wss' : 'MQTT Broker 地址取自环境 baseUrl，支持 mqtt/mqtts/ws/wss/tcp/tls'}）`,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: item.status === 'draft' ? 'tp-btn' : 'tp-btn tp-btn-primary',
                    disabled: p.running || Boolean(p.bodyError),
                    onClick: () => {
                      void p.execute()
                    },
                  },
                  p.running ? '执行中…' : '执行',
                ),
              ),
              p.execFieldError && p.execFieldError.field !== 'env'
                ? h('div', { className: 'tp-field-err' }, p.execFieldError.message)
                : null,
              p.running
                ? h('div', { className: 'tp-hint tp-m-0' }, '正在执行协议请求，完成后会自动定位到结果区…')
                : null,
              h(
                Field,
                { label: '调试动作' },
                h(
                  'select',
                  {
                    className: 'tp-input',
                    'aria-label': '协议调试动作',
                    value: p.protocolAction,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => p.setProtocolAction(event.target.value),
                  },
                  actionOptions.map((opt) => h('option', { key: opt.value, value: opt.value }, opt.label)),
                ),
              ),
              h(
                Field,
                { label: '超时（ms）' },
                h('input', {
                  className: 'tp-input',
                  type: 'number',
                  'aria-label': '协议执行超时',
                  min: 1000,
                  max: 60000,
                  value: p.protocolTimeoutMs,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => p.setProtocolTimeoutMs(event.target.value),
                }),
              ),
              !isWs
                ? h(
                    React.Fragment,
                    null,
                    h(
                      Field,
                      { label: 'QoS' },
                      h(
                        'select',
                        {
                          className: 'tp-input',
                          'aria-label': 'MQTT QoS',
                          value: String(p.protocolQos),
                          onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                            p.setProtocolQos(event.target.value === '1' ? 1 : 0),
                        },
                        h('option', { value: '0' }, 'QoS 0（最多一次）'),
                        h('option', { value: '1' }, 'QoS 1（至少一次）'),
                      ),
                    ),
                    h(
                      'label',
                      { className: 'tp-flex-row tp-gap-2', style: { alignItems: 'center' } },
                      h('input', {
                        type: 'checkbox',
                        checked: p.protocolRetain,
                        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                          p.setProtocolRetain(event.target.checked),
                      }),
                      h('span', { className: 'tp-hint tp-m-0' }, 'retain（保留消息）'),
                    ),
                    h(
                      'div',
                      { className: 'tp-hint' },
                      '发布 / 订阅主题使用本接口的路径字段（如 devices/telemetry）；变量中可用 MQTT_USERNAME、MQTT_PASSWORD 传递 Broker 鉴权，MQTT_REPLY_TOPIC 指定发布后等待回复的主题。',
                    ),
                  )
                : h(
                    React.Fragment,
                    null,
                    h(
                      'label',
                      { className: 'tp-flex-row tp-gap-2', style: { alignItems: 'center' } },
                      h('input', {
                        type: 'checkbox',
                        checked: p.protocolWaitMessage,
                        disabled: p.protocolAction === 'receive',
                        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                          p.setProtocolWaitMessage(event.target.checked),
                      }),
                      h('span', { className: 'tp-hint tp-m-0' }, '发送 / 连接后等待一条消息（receive 始终等待）'),
                    ),
                    h(
                      'div',
                      { className: 'tp-hint' },
                      'WebSocket 地址由环境 baseUrl 与接口路径拼接，支持 http/https/ws/wss；请求头用于握手 Header，请求体作为发送文本；receive 动作不发送消息只等待消息。',
                    ),
                  ),
              isWs
                ? h(
                    Field,
                    { label: '请求头（握手 Headers，覆盖接口定义）' },
                    h(KvJsonEditor, {
                      value: p.headersText,
                      rows: 3,
                      textareaRef: p.headersAreaRef,
                      hasError: p.execFieldError?.field === 'headers',
                      placeholder: '{"Authorization":"Bearer {{token}}"}',
                      keyPlaceholder: 'Header 名称',
                      valuePlaceholder: 'Header 值（输入 {{ 补全变量）',
                      suggestions: p.envVarSuggestions,
                      onChange: (next: string) => {
                        p.setHeadersText(next)
                        if (p.execFieldError?.field === 'headers') p.setExecFieldError(null)
                      },
                    }),
                  )
                : null,
              h(
                Field,
                { label: isWs ? '发送内容（文本 / JSON，可空）' : '发布消息内容（文本 / JSON，可空）' },
                h('textarea', {
                  className: p.bodyError ? 'tp-input tp-input-err' : 'tp-input',
                  rows: 4,
                  value: p.bodyText,
                  'aria-label': '协议请求内容',
                  placeholder: isWs ? '{"type":"ping"}' : '{"deviceId":"demo","temperature":26}',
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                    p.setBodyText(event.target.value)
                    p.setBodyError(null)
                  },
                }),
              ),
              h(
                Field,
                { label: '变量（可选）' },
                h(KvJsonEditor, {
                  value: p.variablesText,
                  rows: 2,
                  textareaRef: p.variablesAreaRef,
                  hasError: p.execFieldError?.field === 'variables',
                  placeholder: '{"token":"demo"}',
                  keyPlaceholder: '变量名',
                  valuePlaceholder: '变量值（输入 {{ 补全变量）',
                  suggestions: p.envOnlySuggestions,
                  onChange: (next: string) => {
                    p.setVariablesText(next)
                    if (p.execFieldError?.field === 'variables') p.setExecFieldError(null)
                  },
                }),
              ),
              p.requestError ? h('div', { className: 'tp-error' }, p.requestError) : null,
            ),
            h(
              'div',
              { className: 'tp-split-pane tp-split-pane-resp' },
              p.running
                ? h(
                    'div',
                    { className: 'tp-exec-box tp-exec-running', ref: p.resultAnchorRef },
                    h('span', { className: 'tp-hint tp-m-0' }, '正在执行协议请求…'),
                  )
                : null,
              !p.running && !execResult && !p.requestError
                ? h(Empty, { text: '点击「执行」开始协议调试；执行结果与交互日志会写入运行记录。' })
                : null,
              !p.running && execResult
                ? (() => {
                    const logs = execResult.protocolLogs ?? []
                    return h(
                      'div',
                      {
                        className: `tp-exec-box${execResult.status === 'passed' ? ' tp-exec-passed' : ' tp-exec-failed'}${p.execFlash ? ' tp-exec-flash' : ''}`,
                        ref: p.resultAnchorRef,
                      },
                      h(
                        'div',
                        { className: 'tp-flex-between tp-gap-2 tp-flex-wrap' },
                        h('span', { className: 'tp-mono' }, `${execResult.request.method} ${execResult.request.url}`),
                        h(
                          'div',
                          { className: 'tp-flex-row tp-gap-1 tp-flex-wrap' },
                          h(
                            'span',
                            { className: `tp-pill ${statusOk ? 'tp-pill-green' : 'tp-pill-red'} tp-mono` },
                            statusLabel,
                          ),
                          h('span', { className: 'tp-pill tp-pill-gray tp-mono' }, `${execResult.response?.ms ?? 0}ms`),
                          h(Badge, { status: execResult.status }),
                        ),
                      ),
                      logs.length > 0
                        ? h(
                            'div',
                            null,
                            h('div', { className: 'tp-field-label' }, '协议交互日志'),
                            h(
                              'pre',
                              {
                                className: 'tp-mono',
                                style: {
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-word',
                                  margin: '4px 0',
                                  maxHeight: 260,
                                  overflowY: 'auto',
                                  fontSize: 12,
                                },
                              },
                              logs.join('\n'),
                            ),
                          )
                        : null,
                      execResult.response?.bodyPreview
                        ? h(
                            'div',
                            null,
                            h('div', { className: 'tp-field-label' }, isWs ? '最近一条消息' : '消息载荷'),
                            h(
                              'pre',
                              {
                                className: 'tp-mono',
                                style: {
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-word',
                                  margin: '4px 0',
                                  maxHeight: 200,
                                  overflowY: 'auto',
                                  fontSize: 12,
                                },
                              },
                              execResult.response.bodyPreview,
                            ),
                          )
                        : null,
                      execResult.error ? h('div', { className: 'tp-error' }, execResult.error) : null,
                      h(AssertionsTable, { items: execResult.assertions ?? [] }),
                      Object.keys(execResult.extracted ?? {}).length > 0
                        ? h(
                            'div',
                            null,
                            h('div', { className: 'tp-field-label' }, '提取变量'),
                            h(
                              'div',
                              { className: 'tp-flex-row tp-gap-2 tp-flex-wrap' },
                              Object.entries(execResult.extracted ?? {}).map(([key, value]) =>
                                h('span', { key, className: 'tp-pill tp-pill-gray tp-mono' }, `${key} = ${value}`),
                              ),
                            ),
                          )
                        : null,
                    )
                  })()
                : null,
            ),
          ),
        ),
      )
    }
    return h(
      'div',
      { style: { display: p.visible ? undefined : 'none' } },
      h(
        DrawerSection,
        { title: '调试工作台' },
        h(
          'div',
          { className: 'tp-split-workbench' },
          h(
            'div',
            { className: 'tp-split-pane' },
            h(
              'div',
              { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
              h(
                'span',
                { className: 'tp-hint tp-m-0' },
                `运行环境：${p.environmentId ? (p.envs.find((env) => env.id === p.environmentId)?.name ?? p.environmentId) : '未选择（使用接口相对路径）'}`,
              ),
              h(
                'div',
                { className: 'tp-flex-row tp-gap-1 tp-flex-wrap' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    onClick: () => {
                      p.setCurlPasteText('')
                      p.setCurlPasteError(null)
                      p.setCurlModalOpen(true)
                    },
                  },
                  '粘贴 cURL',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    onClick: () => {
                      const selectedEnv = p.envs.find((env) => env.id === p.environmentId)
                      const baseUrl = (selectedEnv?.baseUrl ?? '').replace(/\/$/, '')
                      const fullUrl = baseUrl
                        ? `${baseUrl}${item.path.startsWith('/') ? '' : '/'}${item.path}`
                        : item.path
                      let parsedHeaders: Record<string, string>
                      try {
                        parsedHeaders = JSON.parse(p.headersText || '{}')
                      } catch {
                        parsedHeaders = {}
                      }
                      const cmd = buildCurlCommand({
                        method: item.method,
                        url: fullUrl,
                        headers: parsedHeaders,
                        body: p.bodyText,
                      })
                      void copyText(cmd).then((ok) => {
                        if (ok) showToast.success('已复制为 cURL 命令')
                        else showToast.error('复制 cURL 失败，请检查剪贴板权限')
                      })
                    },
                  },
                  '复制 cURL',
                ),
                h(
                  'button',
                  {
                    className: item.status === 'draft' ? 'tp-btn' : 'tp-btn tp-btn-primary',
                    disabled: p.running || Boolean(p.bodyError),
                    onClick: () => {
                      void p.execute()
                    },
                  },
                  p.running ? '执行中…' : '执行',
                ),
              ),
            ),
            p.execFieldError && p.execFieldError.field !== 'env'
              ? h('div', { className: 'tp-field-err' }, p.execFieldError.message)
              : null,
            p.running ? h('div', { className: 'tp-hint tp-m-0' }, '正在发送请求，完成后会自动定位到结果区…') : null,
            h('div', { className: 'tp-hint' }, '运行环境在详情顶部统一选择；切换后调试与数据驱动执行都会使用该环境。'),
            h(
              'div',
              { className: 'tp-hint' },
              '接口 path 拼到环境 baseUrl 后，变量以 {{name}} 替换；路径参数 {name} 可用同名变量填充；执行结果写入运行记录。',
            ),
            h(
              Field,
              { label: '请求头（覆盖接口定义）' },
              h(KvJsonEditor, {
                value: p.headersText,
                rows: 3,
                textareaRef: p.headersAreaRef,
                hasError: p.execFieldError?.field === 'headers',
                placeholder: '{"token":"demo"}',
                keyPlaceholder: 'Header 名称',
                valuePlaceholder: 'Header 值（输入 {{ 补全变量）',
                suggestions: p.envVarSuggestions,
                onChange: (next: string) => {
                  p.setHeadersText(next)
                  if (p.execFieldError?.field === 'headers') p.setExecFieldError(null)
                },
              }),
              h(VarPreviewStrip, {
                text: p.headersText,
                suggestions: p.envVarSuggestions,
                onQuickAddMissing: p.quickAddDebugVariable,
              }),
              p.execFieldError?.field === 'headers'
                ? h('div', { className: 'tp-field-err' }, p.execFieldError.message)
                : null,
              h('div', { className: 'tp-hint tp-mt-1' }, '请求头以本面板为准：留空或 {} 表示不携带接口默认请求头。'),
            ),
            h(
              Field,
              { label: '请求体（JSON / 文本，可空）' },
              h(VarAutocompleteField, {
                as: 'textarea',
                value: p.bodyText,
                rows: 4,
                textareaRef: p.bodyAreaRef,
                className: p.bodyError ? 'tp-input-err' : undefined,
                suggestions: p.envVarSuggestions,
                onChange: (nextValue: string) => {
                  p.setBodyText(nextValue)
                  p.setBodyError(p.validateBodyText(nextValue))
                },
                placeholder: '{"product_id":"P-1001","quantity":1}（输入 {{ 补全变量）',
              }),
              h(VarPreviewStrip, {
                text: p.bodyText,
                suggestions: p.envVarSuggestions,
                onQuickAddMissing: p.quickAddDebugVariable,
              }),
              p.bodyError ? h('div', { className: 'tp-field-err' }, p.bodyError) : null,
              p.bodyFields.length > 0
                ? h(
                    'div',
                    { className: 'tp-hint' },
                    `接口字段：${p.bodyFields
                      .slice(0, 12)
                      .map(
                        (param) =>
                          `${param.name}${param.required ? '（必填）' : ''}${param.type ? `：${param.type}` : ''}`,
                      )
                      .join('、')}${p.bodyFields.length > 12 ? ' 等' : ''}`,
                  )
                : null,
              p.bodyWarnings.length > 0 ? h('div', { className: 'tp-field-warn' }, p.bodyWarnings.join('；')) : null,
            ),
            h(
              'div',
              { ref: p.variablesFieldRef },
              h(
                Field,
                { label: '变量（可选）' },
                h(KvJsonEditor, {
                  value: p.variablesText,
                  rows: 2,
                  textareaRef: p.variablesAreaRef,
                  hasError: p.execFieldError?.field === 'variables',
                  placeholder: '{"username":"demo"}',
                  keyPlaceholder: '变量名',
                  valuePlaceholder: '变量值（输入 {{ 补全变量）',
                  suggestions: p.envOnlySuggestions,
                  onChange: (next: string) => {
                    p.setVariablesText(next)
                    if (p.execFieldError?.field === 'variables') p.setExecFieldError(null)
                  },
                }),
                p.execFieldError?.field === 'variables'
                  ? h('div', { className: 'tp-field-err' }, p.execFieldError.message)
                  : null,
              ),
            ),
            h(
              'div',
              { className: 'tp-flex-between' },
              h(
                'span',
                { className: 'tp-hint' },
                '调试请求体默认带出接口定义；修改后可保存回接口，批量运行与节点流执行都会复用。',
              ),
              h(
                'div',
                { className: 'tp-flex-row tp-gap-2' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    disabled: !p.bodyText.trim(),
                    onClick: p.formatBodyText,
                  },
                  '格式化 JSON',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    disabled: p.savingBody || Boolean(p.bodyError),
                    onClick: () => {
                      void p.saveInterfaceBody()
                    },
                  },
                  p.savingBody ? '保存中…' : '保存为接口请求体',
                ),
              ),
            ),
            p.requestError ? h('div', { className: 'tp-error' }, p.requestError) : null,
            h(
              'div',
              { className: 'tp-hint' },
              '请求体按原始文本发送（JSON 建议格式化）；请求头 / 变量为空时沿用接口定义与环境变量。',
            ),
            (item?.contentType ?? '').includes('multipart/form-data')
              ? h(
                  'div',
                  { className: 'tp-hint' },
                  '当前接口为 multipart/form-data：请求体填 JSON 对象，文件字段值为本机绝对路径（≤ 5 MB），例如 {"file":"/tmp/a.png","note":"hello"}。',
                )
              : null,
            (item?.contentType ?? '').includes('x-www-form-urlencoded')
              ? h(
                  'div',
                  { className: 'tp-hint' },
                  '当前接口为 x-www-form-urlencoded：请求体填 JSON 对象，执行时按表单字段发送。',
                )
              : null,
            h(
              'div',
              { className: 'tp-hint' },
              '数据驱动：每行对象的键名作为 {{变量}} 值，逐行执行同一接口，每行各记一条运行记录。',
            ),
            h(
              Field,
              { label: '数据行（JSON 数组，可导入 CSV）' },
              h(
                'div',
                { className: 'tp-flex-between' },
                h(
                  'span',
                  { className: 'tp-hint' },
                  'CSV 第一行是表头，每行生成一组 {{变量}}；导入后可继续手工编辑 JSON。',
                ),
                h(CsvImportButton, {
                  disabled: p.dataBusy,
                  onRows: (rows: Array<Record<string, string>>) => p.setDataRowsText(JSON.stringify(rows, null, 2)),
                  onError: p.setActionError,
                }),
              ),
              h('textarea', {
                value: p.dataRowsText,
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => p.setDataRowsText(event.target.value),
                placeholder: '[{"username":"demo","password":"demo123"},{"username":"bad","password":"x"}]',
              }),
            ),
            h(
              'div',
              { className: 'tp-flex-row tp-gap-2 tp-flex-wrap' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  disabled: p.dataBusy || p.environmentId === '',
                  onClick: () => {
                    void p.executeDataDriven()
                  },
                },
                p.dataBusy ? '异步执行中…' : '数据驱动执行',
              ),
              p.dataBusy && p.dataRunId
                ? h(
                    'button',
                    { type: 'button', className: 'tp-btn tp-btn-danger', onClick: () => p.setDataConfirmStop(true) },
                    '停止',
                  )
                : null,
            ),
            p.dataConfirmStop
              ? h(Modal, {
                  title: '停止数据驱动执行',
                  description: '将在当前行完成后终止后续行，已执行的结果会保留。',
                  onClose: () => p.setDataConfirmStop(false),
                  footer: h(
                    React.Fragment,
                    null,
                    h(
                      'button',
                      { type: 'button', className: 'tp-btn', onClick: () => p.setDataConfirmStop(false) },
                      '继续执行',
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-danger',
                        onClick: () => {
                          void p.stopDataDriven()
                        },
                      },
                      '确认停止',
                    ),
                  ),
                })
              : null,
            p.dataResult
              ? h(
                  'div',
                  { className: 'tp-exec-box' },
                  h(
                    'div',
                    { className: 'tp-hint' },
                    `进度 ${p.dataResult.rows.length}/${p.dataResult.summary.total} 行 · 通过 ${p.dataResult.summary.passed} · 失败 ${p.dataResult.summary.failed}${p.dataResult.summary.skipped ? ` · 跳过 ${p.dataResult.summary.skipped}` : ''}`,
                  ),
                  h(
                    TableFrame,
                    {
                      className: 'tp-table',
                      tableId: 'api-interface-data-rows',
                      columns: [
                        { label: '行', width: '8%', align: 'right', compact: true, narrow: 'secondary' },
                        { label: '数据', width: '28%', align: 'left', narrow: 'primary' },
                        { label: '状态', width: '14%', align: 'center', compact: true, narrow: 'badge' },
                        { label: '状态码', width: '12%', align: 'right', compact: true, narrow: 'secondary' },
                        { label: '耗时', width: '14%', align: 'right', compact: true, narrow: 'hidden' },
                        { label: '步骤', width: '24%', align: 'left', narrow: 'hidden' },
                      ],
                    },
                    h(
                      'tbody',
                      null,
                      p.pagedDataRows.items.map((row) =>
                        h(
                          'tr',
                          { key: row.runId },
                          h('td', null, String(row.index)),
                          h('td', null, row.name),
                          h('td', null, h(Badge, { status: row.status })),
                          h('td', { className: 'tp-mono' }, row.statusCode === null ? '—' : String(row.statusCode)),
                          h('td', { className: 'tp-mono' }, `${row.ms}ms`),
                          h('td', { className: 'tp-mono' }, row.runId),
                        ),
                      ),
                    ),
                  ),
                  h(Pager, {
                    page: p.pagedDataRows.page,
                    total: p.dataResult.rows.length,
                    onPage: p.pagedDataRows.setPage,
                  }),
                )
              : null,
          ),
          h(
            'div',
            { className: 'tp-split-pane tp-split-pane-resp' },
            p.running
              ? h(
                  'div',
                  { className: 'tp-exec-box tp-exec-running', ref: p.resultAnchorRef },
                  h('span', { className: 'tp-hint tp-m-0' }, '正在执行请求…'),
                )
              : null,
            p.requestError
              ? h(
                  'div',
                  {
                    className: `tp-exec-box tp-exec-failed${p.execFlash ? ' tp-exec-flash' : ''}`,
                    ref: p.resultAnchorRef,
                  },
                  h(
                    'div',
                    { className: 'tp-flex-between tp-gap-2' },
                    h('span', null, '执行失败'),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm',
                        onClick: () => {
                          void p.copyExecError()
                        },
                      },
                      p.execCopied ? '已复制' : '复制错误',
                    ),
                  ),
                  h('div', { className: 'tp-error' }, p.requestError),
                  h(
                    'div',
                    { className: 'tp-hint' },
                    '可先确认运行环境地址与请求头 / 变量是否符合接口要求，再重新执行。',
                  ),
                )
              : null,
            !p.running && execResult
              ? (() => {
                  const leaves = extractJsonLeaves(execResult.response?.bodyPreview)
                  return h(
                    'div',
                    {
                      className: `tp-exec-box${execResult.status === 'passed' ? ' tp-exec-passed' : ' tp-exec-failed'}${p.execFlash ? ' tp-exec-flash' : ''}`,
                      ref: p.resultAnchorRef,
                    },
                    h(
                      'div',
                      { className: 'tp-flex-between tp-gap-2 tp-flex-wrap' },
                      h(
                        'div',
                        { className: 'tp-resp-pills' },
                        h('span', { className: 'tp-mono' }, `${execResult.request.method} ${execResult.request.url}`),
                        h(
                          'span',
                          {
                            className: `tp-pill ${(execResult.response?.status ?? 0) >= 200 && (execResult.response?.status ?? 0) < 400 ? 'tp-pill-green' : 'tp-pill-red'} tp-mono`,
                          },
                          `HTTP ${execResult.response?.status ?? '—'}`,
                        ),
                        h('span', { className: 'tp-pill tp-pill-gray tp-mono' }, `${execResult.response?.ms ?? 0}ms`),
                        execResult.response?.bodyPreview
                          ? h(
                              'span',
                              { className: 'tp-pill tp-pill-gray tp-mono' },
                              execResult.response.bodyPreview.length >= 1024
                                ? `${(execResult.response.bodyPreview.length / 1024).toFixed(1)} KB`
                                : `${execResult.response.bodyPreview.length} B`,
                            )
                          : null,
                        h(Badge, { status: execResult.status }),
                      ),
                      h(
                        'div',
                        { className: 'tp-flex-row tp-gap-1' },
                        execResult.response?.bodyPreview
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'tp-btn tp-btn-sm',
                                onClick: () => {
                                  void copyText(execResult.response?.bodyPreview ?? '').then((ok) => {
                                    if (ok) showToast.success('已复制响应体')
                                  })
                                },
                              },
                              '复制响应体',
                            )
                          : null,
                        execResult.status === 'passed'
                          ? null
                          : h(
                              'button',
                              {
                                type: 'button',
                                className: 'tp-btn tp-btn-sm',
                                onClick: () => {
                                  void p.copyExecError()
                                },
                              },
                              p.execCopied ? '已复制' : '复制错误',
                            ),
                      ),
                    ),
                    execResult.error ? h('div', { className: 'tp-error' }, execResult.error) : null,
                    p.adoptNotice ? h('div', { className: 'tp-hint tp-text-success' }, p.adoptNotice) : null,
                    h(AssertionsTable, { items: execResult.assertions ?? [] }),
                    h(
                      'div',
                      { className: 'tp-hint' },
                      `提取变量：${
                        Object.keys(execResult.extracted ?? {}).length > 0
                          ? Object.entries(execResult.extracted ?? {})
                              .map(([key, value]) => `${key}=${value}`)
                              .join('，')
                          : '无'
                      }`,
                    ),
                    leaves.length > 0
                      ? (() => {
                          const visibleLeaves = filterJsonLeaves(leaves, p.leafFilter)
                          return h(
                            'div',
                            { className: 'tp-resp-picks' },
                            h(
                              'div',
                              { className: 'tp-resp-picks-head tp-gap-2 tp-flex-wrap' },
                              h('span', null, `响应字段速采（${visibleLeaves.length}/${leaves.length}）`),
                              h('input', {
                                className: 'tp-input tp-text-sm',
                                style: { width: 180, height: 24, padding: '2px 8px' },
                                value: p.leafFilter,
                                placeholder: '筛选字段路径或值…',
                                'aria-label': '筛选响应字段',
                                onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                  p.setLeafFilter(event.target.value),
                              }),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn tp-btn-sm',
                                  disabled: p.adoptingKey !== null,
                                  title: '根据当前 JSON 响应自动推断并添加整包 JSON Schema 契约断言',
                                  onClick: () => {
                                    void p.adoptSchemaAssertionFromResponse()
                                  },
                                },
                                p.adoptingKey === 'schema:$' ? '生成中…' : '+ 生成 Schema 断言',
                              ),
                              h(
                                'span',
                                { className: 'tp-hint tp-m-0 tp-text-sm' },
                                '一键写入接口断言、存在性校验或变量提取',
                              ),
                            ),
                            h(
                              'div',
                              { className: 'tp-resp-picks-list' },
                              visibleLeaves.map((leaf) =>
                                h(
                                  'div',
                                  { key: leaf.path, className: 'tp-resp-pick-row' },
                                  h(
                                    'div',
                                    { className: 'tp-resp-pick-meta', title: `${leaf.path} = ${leaf.display}` },
                                    h('span', { className: 'tp-resp-pick-path' }, leaf.path),
                                    h('span', { className: 'tp-resp-pick-val' }, leaf.display),
                                  ),
                                  h(
                                    'div',
                                    { className: 'tp-resp-pick-actions' },
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'tp-btn tp-btn-sm',
                                        disabled: p.adoptingKey !== null,
                                        title: `添加断言 ${leaf.path} == ${leaf.display}`,
                                        onClick: () => {
                                          void p.adoptAssertionFromResponse(leaf.path, leaf.value)
                                        },
                                      },
                                      p.adoptingKey === `assert:${leaf.path}` ? '保存…' : '+ 断言',
                                    ),
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'tp-btn tp-btn-sm',
                                        disabled: p.adoptingKey !== null,
                                        title: `添加存在性断言 ${leaf.path} 存在且非空`,
                                        onClick: () => {
                                          void p.adoptExistsAssertionFromResponse(leaf.path)
                                        },
                                      },
                                      p.adoptingKey === `exists:${leaf.path}` ? '保存…' : '+ 存在',
                                    ),
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'tp-btn tp-btn-sm',
                                        disabled: p.adoptingKey !== null,
                                        title: `提取为变量 {{${leaf.varName}}}`,
                                        onClick: () => {
                                          void p.adoptExtractFromResponse(leaf.path, leaf.varName)
                                        },
                                      },
                                      p.adoptingKey === `extract:${leaf.path}` ? '保存…' : '+ 提取',
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          )
                        })()
                      : null,
                    h(
                      'pre',
                      { className: 'tp-code' },
                      (() => {
                        const raw = execResult.response?.bodyPreview
                        if (!raw) return '（空响应体）'
                        const trimmed = raw.trim()
                        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                          try {
                            return JSON.stringify(JSON.parse(trimmed), null, 2).slice(0, 6000)
                          } catch {
                            // 非完整或非标准 JSON 时保留原文展示
                          }
                        }
                        return raw.slice(0, 4000)
                      })(),
                    ),
                  )
                })()
              : null,
            !p.running && !execResult && !p.requestError
              ? h(
                  'div',
                  { className: 'tp-exec-box', ref: p.resultAnchorRef },
                  h(
                    'div',
                    { className: 'tp-hint tp-m-0' },
                    '在左侧配置请求并点击「执行」，响应体、断言结果与一键字段采纳会实时显示在这里。',
                  ),
                )
              : null,
          ),
        ),
      ),
    )
  }

  function renderCasesTab(p: CasesTabProps): JSX.Element {
    const { item } = p
    return h(
      'div',
      { style: { display: p.visible ? undefined : 'none' } },
      h(
        DrawerSection,
        { title: `关联用例（${p.linkedCases.length}）` },
        h(
          'div',
          { className: 'tp-flex-between tp-gap-2 tp-mb-2 tp-flex-wrap' },
          h(
            'span',
            { className: 'tp-hint tp-m-0' },
            '用例由 AI 生成或手工新建后与本接口关联，可在「测试用例」页统一维护。',
          ),
          h(
            'div',
            { className: 'tp-flex-row tp-gap-2' },
            p.onRefresh ? h(Button, { size: 'sm', onClick: p.onRefresh }, '刷新用例') : null,
            h(
              Button,
              { size: 'sm', variant: item.status === 'draft' ? 'default' : 'primary', onClick: p.onOpenGenerate },
              '生成用例',
            ),
            (p.runnableCount ?? 0) > 0 && p.onRunAll
              ? h(
                  Button,
                  {
                    size: 'sm',
                    variant: 'primary',
                    disabled: Boolean(p.running),
                    onClick: () => {
                      void p.onRunAll?.()
                    },
                  },
                  p.running ? '运行中…' : '运行全部用例',
                )
              : null,
            h(
              Button,
              {
                size: 'sm',
                onClick: () => {
                  p.onClose()
                  requestPageAction('api', 'cases', API_ACTIONS.filterCases, {
                    interfaceId: p.apiId,
                    label: `接口：${item.name}`,
                  })
                },
              },
              '在测试用例页查看',
            ),
          ),
        ),
        (p.runnableCount ?? 0) > 0
          ? h(
              'div',
              { className: 'tp-hint tp-mb-2' },
              `当前接口被 ${p.runnableCount} 条可执行业务流用例覆盖，点击「运行全部用例」将按当前运行环境真实执行。`,
            )
          : null,
        p.linkedCases.length === 0
          ? h(Empty, {
              text: '暂无关联用例',
              hint: '可点击下方「生成用例」，或在「测试用例」页新建用例后关联本接口。',
              action: h(Button, { size: 'sm', variant: 'default', onClick: p.onOpenGenerate }, '生成用例'),
            })
          : h(
              'div',
              null,
              h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'api-interface-linked-cases',
                  columns: [
                    { label: '用例编号', width: '14%', align: 'left', compact: true, narrow: 'secondary' },
                    { label: '标题', width: '48%', align: 'left', narrow: 'primary' },
                    { label: '优先级', width: '10%', align: 'center', compact: true, narrow: 'badge' },
                    { label: '状态', width: '12%', align: 'center', compact: true, narrow: 'badge' },
                    { label: '操作', width: '16%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  p.pagedLinkedCases.items.map((entry) =>
                    h(
                      'tr',
                      { key: entry.id },
                      h('td', { className: 'tp-mono' }, entry.id),
                      h(
                        'td',
                        {
                          title: entry.title,
                          style: {
                            whiteSpace: 'normal',
                            wordBreak: 'break-word',
                            lineHeight: 1.45,
                          },
                        },
                        entry.title,
                      ),
                      h('td', { className: 'tp-mono' }, entry.priority),
                      h('td', null, h(Badge, { status: entry.status })),
                      h(
                        'td',
                        null,
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-sm',
                            onClick: () => {
                              p.onClose()
                              requestPageAction('api', 'cases', API_ACTIONS.filterCases, {
                                interfaceId: p.apiId,
                                openId: entry.id,
                                label: `接口：${item.name}`,
                              })
                            },
                          },
                          '查看',
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              h(Pager, {
                page: p.pagedLinkedCases.page,
                total: p.linkedCases.length,
                onPage: p.pagedLinkedCases.setPage,
              }),
            ),
      ),
    )
  }

  function renderDependencyTab(p: InterfaceDependencyTabProps): JSX.Element {
    const allMappings = p.graph?.mappings ?? []
    const mappings = allMappings.filter(
      (mapping) => mapping.sourceInterfaceId === p.item.id || mapping.targetInterfaceId === p.item.id,
    )
    const nodeById = new Map((p.graph?.nodes ?? []).map((node) => [node.id, node]))
    const otherNodes = (p.graph?.nodes ?? []).filter((node) => node.id !== p.item.id)
    const nodeText = (id: string): string => {
      const node = nodeById.get(id)
      return node ? `${node.method} ${node.path}` : id
    }
    const statusLabel = (status: string): string =>
      status === 'draft' ? '草稿' : status === 'manual' ? '已确认' : '待验证'
    return h(
      'div',
      { style: { display: p.visible ? undefined : 'none' } },
      h(
        DrawerSection,
        { title: '参数依赖' },
        h(
          'div',
          { className: 'tp-flex-between tp-flex-wrap tp-gap-2 tp-mb-2' },
          h(
            'span',
            { className: 'tp-hint tp-m-0' },
            p.loading ? '正在加载依赖图谱…' : `共 ${mappings.length} 条与当前接口相关的参数映射（响应字段 → 请求参数）`,
          ),
          h(
            'div',
            { className: 'tp-flex-row tp-gap-2' },
            h(
              Button,
              { size: 'sm', variant: p.formOpen ? 'default' : 'primary', onClick: p.onToggleForm },
              p.formOpen ? '收起映射表单' : '新增映射',
            ),
            h(Button, { size: 'sm', onClick: p.onRefresh }, '刷新依赖'),
          ),
        ),
        p.message ? h('div', { className: 'tp-hint tp-mb-2', role: 'status' }, p.message) : null,
        p.error ? h('div', { className: 'tp-field-err tp-mb-2', role: 'alert' }, p.error) : null,
        p.formOpen
          ? h(
              'div',
              {
                className: 'tp-panel tp-mb-2',
                style: { padding: '12px 14px' },
                'data-testid': 'interface-dependency-form',
              },
              h(
                'div',
                { className: 'tp-hint tp-mb-2' },
                '手工映射保存后即为已确认并立即回写依赖图谱；确认或丢弃草稿后，图谱统计同步更新。',
              ),
              h(
                'div',
                { className: 'tp-stack tp-gap-2' },
                h(
                  Field,
                  { label: '映射方向' },
                  h(
                    Select,
                    {
                      value: p.direction ?? 'source',
                      'aria-label': '依赖方向',
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                        p.setDirection?.(event.target.value as 'source' | 'target'),
                    },
                    h('option', { value: 'source' }, '当前接口作为源（响应 → 下游参数）'),
                    h('option', { value: 'target' }, '当前接口作为目标（上游响应 → 请求参数）'),
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-hint tp-m-0' },
                  p.direction === 'target'
                    ? `目标接口：当前 ${p.item.id} ${p.item.method} ${p.item.path}`
                    : `源接口：当前 ${p.item.id} ${p.item.method} ${p.item.path}`,
                ),
                h(
                  Field,
                  { label: p.direction === 'target' ? '源接口' : '目标接口' },
                  h(
                    Select,
                    {
                      value: p.otherId ?? '',
                      'aria-label': '关联接口',
                      searchable: true,
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => p.setOtherId?.(event.target.value),
                    },
                    h('option', { value: '' }, '选择关联接口…'),
                    otherNodes.map((node) =>
                      h(
                        'option',
                        { key: node.id, value: node.id },
                        `${node.id} ${node.method} ${node.path} · ${node.name}`,
                      ),
                    ),
                  ),
                ),
                h(
                  Field,
                  { label: '源响应字段' },
                  h('input', {
                    className: 'tp-input',
                    value: p.sourceField ?? '',
                    'aria-label': '源响应字段',
                    placeholder: '例如 data.access_token',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => p.setSourceField?.(event.target.value),
                  }),
                ),
                h(
                  Field,
                  { label: '目标请求参数' },
                  h('input', {
                    className: 'tp-input',
                    value: p.targetParam ?? '',
                    'aria-label': '目标请求参数',
                    placeholder: '例如 Authorization / access_token',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => p.setTargetParam?.(event.target.value),
                  }),
                ),
                h(
                  Field,
                  { label: '参数位置' },
                  h(
                    Select,
                    {
                      value: p.targetIn ?? 'body',
                      'aria-label': '依赖参数位置',
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                        p.setTargetIn?.(event.target.value as 'path' | 'query' | 'header' | 'body'),
                    },
                    ['path', 'query', 'header', 'body'].map((value) => h('option', { key: value, value }, value)),
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-flex-row tp-gap-2' },
                  h(
                    Button,
                    {
                      size: 'sm',
                      variant: 'primary',
                      disabled: p.busy === 'create',
                      onClick: p.onCreate,
                    },
                    p.busy === 'create' ? '保存中…' : '保存映射',
                  ),
                  h(Button, { size: 'sm', onClick: p.onCancelForm }, '取消'),
                ),
              ),
            )
          : null,
        protocolTable(
          ['源字段', '目标参数', '位置', '状态', '依据', '操作'],
          mappings.map((mapping) => [
            h(
              'span',
              { key: 'source' },
              h('span', { className: 'tp-mono' }, `${nodeText(mapping.sourceInterfaceId)} · ${mapping.sourceField}`),
            ),
            h(
              'span',
              { key: 'target' },
              h('span', { className: 'tp-mono' }, `${nodeText(mapping.targetInterfaceId)} · ${mapping.targetParam}`),
            ),
            mapping.targetIn,
            h(
              'span',
              {
                className: `tp-badge tp-badge-${mapping.status === 'draft' ? 'draft' : mapping.status === 'manual' ? 'confirmed' : 'draft'}`,
              },
              statusLabel(mapping.status),
            ),
            h(
              'span',
              { className: 'tp-deps-basis' },
              mapping.basis,
              mapping.confidence ? h('span', { className: 'tp-hint' }, ` · 置信度 ${mapping.confidence}`) : null,
              mapping.note ? h('div', { className: 'tp-hint' }, mapping.note) : null,
            ),
            mapping.status === 'draft'
              ? h(
                  'span',
                  { className: 'tp-flex-row tp-gap-1' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      disabled: p.busy === mapping.id,
                      'aria-label': `确认映射 ${mapping.id}`,
                      onClick: () => p.onConfirm?.(mapping.id),
                    },
                    '确认',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      disabled: p.busy === mapping.id,
                      'aria-label': `丢弃映射 ${mapping.id}`,
                      onClick: () => p.onDelete?.(mapping.id, mapping.status),
                    },
                    '丢弃',
                  ),
                )
              : mapping.status === 'manual'
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      disabled: p.busy === mapping.id,
                      'aria-label': `删除映射 ${mapping.id}`,
                      onClick: () => p.onDelete?.(mapping.id, mapping.status),
                    },
                    '删除',
                  )
                : h('span', { className: 'tp-hint' }, '由字段名推断'),
          ]),
          '暂无参数依赖映射',
        ),
        mappings.length === 0
          ? h(
              'div',
              { className: 'tp-hint tp-mt-2' },
              '可点击「新增映射」手工声明上下游参数关系，保存后同步写入依赖图谱。',
            )
          : null,
      ),
    )
  }

  return { renderDocTab, renderDebugTab, renderCasesTab, renderDependencyTab }
}
