/**
 * TestPilot 工作区快照、登记清单、导入工作区激活与跨工作区恢复提示暂存。
 * 从 src/client/client.tsx 拆出，降低主壳层文件体积与改动冲突面。
 */
import type React from 'react'
import type { ImportedWorkspace, PendingRestoreNotice } from '../kit.js'
import type { WorkspaceOption } from '../ui/workspace-switcher.js'

export interface WorkspaceSnapshot {
  items: WorkspaceOption[]
  activeId: string
  registered: string[] | null
}

export function createWorkspaceState(deps: {
  useState: typeof React.useState
  useEffect: typeof React.useEffect
  call: (path: string, init?: RequestInit) => Promise<any>
}) {
  const { useState, useEffect, call } = deps

  let workspaceSnapshot: WorkspaceSnapshot = {
    items: [],
    activeId: '',
    registered: null,
  }
  const workspaceMetaById = new Map<string, { path?: string; createdAt?: string }>()
  let workspaceRegistryState: 'unloaded' | 'uninitialized' | 'ready' = 'unloaded'
  const workspaceListeners = new Set<() => void>()
  const locallyAddedWorkspaces = new Map<string, WorkspaceOption>()
  let pendingRestoreNotice: PendingRestoreNotice | null = null

  const notifyWorkspaceListeners = (): void => {
    for (const listener of workspaceListeners) listener()
  }

  function visibleWorkspaces(snap: WorkspaceSnapshot): WorkspaceOption[] {
    if (!snap.registered) return []
    const registered = new Set(snap.registered)
    return snap.items.filter((item) => registered.has(item.workspaceId))
  }

  function reconcileWorkspaceSnapshot(next: WorkspaceSnapshot): WorkspaceSnapshot {
    const visible = visibleWorkspaces(next)
    const activeId = visible.some((item) => item.workspaceId === next.activeId)
      ? next.activeId
      : (visible[0]?.workspaceId ?? '')
    return { ...next, activeId }
  }

  function setActiveWorkspaceId(workspaceId: string): void {
    if (workspaceSnapshot.activeId === workspaceId) return
    workspaceSnapshot = { ...workspaceSnapshot, activeId: workspaceId }
    notifyWorkspaceListeners()
  }

  async function saveWorkspaceRegistry(workspaceIds: string[]): Promise<void> {
    const data = await call('/tp/api/workspace-registry', { method: 'PUT', body: JSON.stringify({ workspaceIds }) })
    workspaceRegistryState = 'ready'
    workspaceSnapshot = reconcileWorkspaceSnapshot({ ...workspaceSnapshot, registered: data.workspaceIds as string[] })
    notifyWorkspaceListeners()
  }

  async function seedWorkspaceRegistryIfNeeded(): Promise<void> {
    if (workspaceRegistryState !== 'uninitialized' || workspaceSnapshot.items.length === 0) return
    const preferred = workspaceSnapshot.items[0]
    workspaceRegistryState = 'ready'
    try {
      await saveWorkspaceRegistry([preferred.workspaceId])
    } catch {
      workspaceRegistryState = 'uninitialized'
    }
  }

  async function loadWorkspaceRegistry(): Promise<void> {
    try {
      const data = await call('/tp/api/workspace-registry')
      if (Array.isArray(data?.meta)) {
        for (const entry of data.meta as Array<{ workspaceId?: string; path?: string; createdAt?: string }>) {
          if (entry?.workspaceId) {
            workspaceMetaById.set(entry.workspaceId, { path: entry.path, createdAt: entry.createdAt })
          }
        }
      }
      if (data.initialized) {
        workspaceRegistryState = 'ready'
        workspaceSnapshot = reconcileWorkspaceSnapshot({
          ...workspaceSnapshot,
          items: workspaceSnapshot.items.map((item) => {
            const meta = workspaceMetaById.get(item.workspaceId)
            return meta
              ? { ...item, path: item.path ?? meta.path, createdAt: item.createdAt ?? meta.createdAt }
              : item
          }),
          registered: data.workspaceIds as string[],
        })
        notifyWorkspaceListeners()
      } else {
        workspaceRegistryState = 'uninitialized'
        await seedWorkspaceRegistryIfNeeded()
      }
    } catch (error) {
      console.error('[dsh-testpilot] workspace registry unavailable:', error)
    }
  }

  function syncWorkspaceItems(items: WorkspaceOption[]): void {
    // 合并本地 overlay：DSH workspaces 列表快照可能晚于恢复响应，未同步前不得丢掉刚导入的新工作区。
    const rawIds = new Set(items.map((item) => item.workspaceId))
    const withLocal: WorkspaceOption[] = items.slice().map((item) => {
      const meta = workspaceMetaById.get(item.workspaceId)
      return meta
        ? { ...item, path: item.path ?? meta.path, createdAt: item.createdAt ?? meta.createdAt }
        : item
    })
    for (const [id, option] of locallyAddedWorkspaces) {
      if (rawIds.has(id)) {
        locallyAddedWorkspaces.delete(id)
        continue
      }
      withLocal.push(option)
    }
    workspaceSnapshot = reconcileWorkspaceSnapshot({ ...workspaceSnapshot, items: withLocal })
    notifyWorkspaceListeners()
    void seedWorkspaceRegistryIfNeeded()
  }

  function queueRestoreNotice(notice: PendingRestoreNotice): void {
    const workspaceId = String(notice?.workspaceId ?? '').trim()
    if (!workspaceId) return
    pendingRestoreNotice = {
      workspaceId,
      message: String(notice?.message ?? ''),
      missingCredentials: Array.isArray(notice?.missingCredentials) ? notice.missingCredentials : [],
      newWorkspace: Boolean(notice?.newWorkspace),
    }
  }

  function consumeRestoreNotice(workspaceId: string): PendingRestoreNotice | null {
    const pending = pendingRestoreNotice
    if (!pending || pending.workspaceId !== String(workspaceId ?? '')) return null
    pendingRestoreNotice = null
    return pending
  }

  async function activateImportedWorkspace(workspace: ImportedWorkspace): Promise<void> {
    const workspaceId = String(workspace?.workspaceId ?? '').trim()
    if (!workspaceId) return
    const option: WorkspaceOption = {
      workspaceId,
      title: String(workspace?.title || workspaceId),
      path: workspace?.path,
    }
    locallyAddedWorkspaces.set(workspaceId, option)
    if (!workspaceSnapshot.items.some((item) => item.workspaceId === workspaceId)) {
      workspaceSnapshot = { ...workspaceSnapshot, items: [...workspaceSnapshot.items, option] }
    }
    let baseline: string[] = Array.isArray(workspaceSnapshot.registered) ? workspaceSnapshot.registered : []
    if (workspaceSnapshot.registered === null) {
      try {
        const data = await call('/tp/api/workspace-registry')
        baseline = data?.initialized && Array.isArray(data.workspaceIds) ? (data.workspaceIds as string[]) : []
      } catch (error) {
        console.warn('[dsh-testpilot] read workspace registry before activation failed:', error)
        baseline = workspaceSnapshot.items
          .filter((item) => item.workspaceId !== workspaceId)
          .map((item) => item.workspaceId)
      }
    }
    const registered = Array.from(new Set([...baseline, workspaceId]))
    workspaceSnapshot = { ...workspaceSnapshot, registered, activeId: workspaceId }
    notifyWorkspaceListeners()
    try {
      await saveWorkspaceRegistry(registered)
      if (!(workspaceSnapshot.registered ?? []).includes(workspaceId)) {
        workspaceSnapshot = { ...workspaceSnapshot, registered: [...(workspaceSnapshot.registered ?? []), workspaceId] }
      }
      workspaceRegistryState = 'ready'
    } catch (error) {
      console.warn('[dsh-testpilot] register imported workspace failed:', error)
    }
    workspaceSnapshot = { ...workspaceSnapshot, activeId: workspaceId }
    notifyWorkspaceListeners()
  }

  function useHostWorkspaces(): {
    items: WorkspaceOption[]
    allItems: WorkspaceOption[]
    staleIds: string[]
    activeId: string
    setActiveId: (id: string) => void
    addWorkspaces: (ids: string[]) => Promise<void>
    removeWorkspace: (id: string) => Promise<void>
  } {
    const [snap, setSnap] = useState(workspaceSnapshot)
    useEffect(() => {
      setSnap(workspaceSnapshot)
      const onUpdate = (): void => setSnap(workspaceSnapshot)
      workspaceListeners.add(onUpdate)
      return () => {
        workspaceListeners.delete(onUpdate)
      }
    }, [])
    return {
      items: visibleWorkspaces(snap),
      allItems: snap.items,
      staleIds:
        snap.items.length > 0
          ? (snap.registered ?? []).filter((id) => !snap.items.some((item) => item.workspaceId === id))
          : [],
      activeId: snap.activeId,
      setActiveId: setActiveWorkspaceId,
      addWorkspaces: async (ids: string[]) => {
        const current = workspaceSnapshot.registered ?? []
        await saveWorkspaceRegistry([...current, ...ids.filter((id) => !current.includes(id))])
      },
      removeWorkspace: async (id: string) => {
        const current = workspaceSnapshot.registered ?? []
        await saveWorkspaceRegistry(current.filter((item) => item !== id))
      },
    }
  }

  return {
    getSnapshot: () => workspaceSnapshot,
    hasVisibleWorkspaces: () => visibleWorkspaces(workspaceSnapshot).length > 0,
    loadWorkspaceRegistry,
    syncWorkspaceItems,
    queueRestoreNotice,
    consumeRestoreNotice,
    activateImportedWorkspace,
    useHostWorkspaces,
  }
}
