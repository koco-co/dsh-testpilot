/**
 * dsh-testpilot Web Client 模块共享上下文类型（供 src/client/modules/* 强类型注入）。
 */
import type React from 'react'
import type { createTableFrame } from './table.js'
import type { AiSessionTask, createPromptBuilders } from './prompts.js'
import type { statusMeta, runStatusLabel, isRunActive, WorkspaceSettingsData } from './workbench-config.js'
import type { createRunDetailSection } from './modules/run-detail.js'
import type { createQueryBar } from './ui/query-bar.js'
import type { createUiPrimitives } from './ui/primitives.js'
import type { createCommonComponents, jsonText, methodClass, shortRepoPath } from './ui/components.js'
import type { buildWeekTrend, createChartComponents, dayKey } from './ui/charts.js'
import type { createWorkspaceSwitcher } from './ui/workspace-switcher.js'
import type { createGlobalControls } from './ui/command-palette.js'
import type { createHashEntityHook } from './ui/hash-route.js'
import type { createToastSystem } from './ui/toast.js'
import type { BaseRunRecord, RunRecord } from './modules/run-types.js'
import type { DefectStatus } from '../shared/entities.js'

export interface AssertionDisplayItem {
  name?: string
  type?: string
  ok?: boolean
  passed?: boolean
  expected?: unknown
  actual?: unknown
  message?: string
}

export interface GenerateCasesDrawerProps {
  target: 'interface' | 'scenario'
  targetId: string
  targetName: string
  onClose: () => void
}

export interface LoadState<T> {
  data: T | null
  loading: boolean
  error: string | null
  errorDetail: string | null
  reload: () => void
}

export interface RunPollingOptions {
  intervalMs?: number
  timeoutMs?: number
  onTimeout?: () => void
  onError?: (message: string) => void
}

export interface SharedSettingsSnap {
  data: WorkspaceSettingsData | null
  flash: string | null
  error: string | null
}

export interface DefectActionItem {
  next: DefectStatus
  label: string
}

/** 备份恢复时被清空、需要人工补填的凭据条目（new_workspace 模式下 id 为新工作区重映射后的 ID）。 */
export interface MissingCredentialItem {
  kind: 'environment' | 'db'
  id: string
  name: string
}

/** 「导入到新建空白工作区」恢复成功后，后端真实创建并返回的新工作区信息。 */
export interface ImportedWorkspace {
  workspaceId: string
  title: string
  path?: string
}

/** 恢复成功后跨工作区重挂载传递的提示：按 workspaceId 绑定，只在该工作区消费一次。 */
export interface PendingRestoreNotice {
  workspaceId: string
  message: string
  missingCredentials: MissingCredentialItem[]
  newWorkspace: boolean
}

type UiPrimitives = ReturnType<typeof createUiPrimitives>
type CommonComponents = ReturnType<typeof createCommonComponents>
type ChartComponents = ReturnType<typeof createChartComponents>
type QueryBarComponents = ReturnType<typeof createQueryBar>
type PromptBuilders = ReturnType<typeof createPromptBuilders>
type RunDetailParts = Pick<ReturnType<typeof createRunDetailSection>, 'AnalysisPanel'>
type WorkspaceSwitcherParts = Pick<ReturnType<typeof createWorkspaceSwitcher>, 'WorkspaceRegistrySection'>
type GlobalControlsParts = Pick<ReturnType<typeof createGlobalControls>, 'DrawerNav'>

export interface ClientKit
  extends
    UiPrimitives,
    CommonComponents,
    ChartComponents,
    QueryBarComponents,
    PromptBuilders,
    RunDetailParts,
    WorkspaceSwitcherParts,
    GlobalControlsParts {
  React: typeof React
  h: typeof React.createElement
  useState: typeof React.useState
  useEffect: typeof React.useEffect
  useCallback: typeof React.useCallback
  call: <T = any>(path: string, init?: RequestInit) => Promise<T>
  fetchRaw: (path: string, init?: RequestInit) => Promise<Response>
  useLoad: <T>(loader: () => Promise<T>, deps: unknown[]) => LoadState<T>
  useAutoRefresh: (active: boolean, reload: () => void, intervalMs: number) => void
  useRunPolling: <T extends { id: string; status: string } = RunRecord>(
    runIds: string[],
    onUpdate: (run: T) => void,
    options?: RunPollingOptions,
  ) => void
  usePageAction: <T = unknown>(action: string, handler: (payload?: T) => void) => void
  usePageMemory: <T>(key: string, initialValue: T) => [T, React.Dispatch<React.SetStateAction<T>>]
  useHashEntity: ReturnType<typeof createHashEntityHook>
  requestPageAction: (moduleId: string, pageId: string, action: string, payload?: unknown) => void
  navigateWorkbench: (moduleId: string, pageId: string) => void
  /** 「导入到新建空白工作区」前端闭环：并入快照 → 登记 workspace-registry → 切换 active 并通知订阅者。 */
  activateImportedWorkspace: (workspace: ImportedWorkspace) => Promise<void>
  /** 暂存恢复成功提示（模块级，按 workspaceId 绑定）；切到新工作区、页面重挂载后由 consumeRestoreNotice 消费一次。 */
  queueRestoreNotice: (notice: PendingRestoreNotice) => void
  consumeRestoreNotice: (workspaceId: string) => PendingRestoreNotice | null
  startTestModeAiTask: (task: AiSessionTask) => Promise<string>
  showToast: ReturnType<typeof createToastSystem>['showToast']
  confirmDialog: (
    message: string,
    options?: { title?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean },
  ) => Promise<boolean>
  downloadFile: (filename: string, content: string | Blob, mime: string) => void
  nowText: (iso: string | undefined) => string
  formatDate: (value: string | undefined, options?: { withTime?: boolean; withSeconds?: boolean }) => string
  formatMs: (ms: number | null | undefined) => string
  Badge: (props: { status: string }) => JSX.Element
  TableFrame: ReturnType<typeof createTableFrame>
  AssertionsTable: (props: { items: AssertionDisplayItem[] }) => JSX.Element
  AnalysisSection: (props: { run: BaseRunRecord; onChange: (run: RunRecord) => void }) => JSX.Element
  ReportExportSection: (props: { run: BaseRunRecord }) => JSX.Element
  DefectSection: (props: { run: BaseRunRecord; onChange: (run: RunRecord) => void }) => JSX.Element | null
  RunArtifactsLocation: (props: { runId: string }) => JSX.Element
  RunDrawer: (props: {
    runId: string
    nav?: { index: number; total: number; onPrev: () => void; onNext: () => void }
    onClose: () => void
    onRunChange?: () => void
  }) => JSX.Element
  RunCancelButton: (props: {
    runId: string
    onCanceled: (run: RunRecord) => void
    onError?: (message: string) => void
  }) => JSX.Element
  GenerateCasesDrawer: (props: GenerateCasesDrawerProps) => JSX.Element
  DEFECT_ACTIONS: Record<DefectStatus, DefectActionItem[]>
  DefectStatusBadge: (props: { status: DefectStatus }) => JSX.Element
  getCachedToken: () => string | null
  activeWorkspaceId: () => string
  useActiveWorkspaceId: () => string
  getSharedSettingsSnap: () => SharedSettingsSnap
  publishSharedSettings: (next: Partial<SharedSettingsSnap>) => void
  settingsListeners: Set<() => void>
  methodClass: typeof methodClass
  jsonText: typeof jsonText
  shortRepoPath: typeof shortRepoPath
  isRunActive: typeof isRunActive
  runStatusLabel: typeof runStatusLabel
  statusMeta: typeof statusMeta
  dayKey: typeof dayKey
  buildWeekTrend: typeof buildWeekTrend
}

export type DefectModuleKit = Omit<ClientKit, 'DEFECT_ACTIONS' | 'DefectStatusBadge'>
