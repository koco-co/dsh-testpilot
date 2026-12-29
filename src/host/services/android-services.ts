/** Android 工具链与设备服务容器（懒加载，全局状态 + 按工作区默认 AVD 偏好）。 */

import { join } from 'node:path'
import {
  ANDROID_TOOLCHAIN_SETTINGS_KEY,
  createAndroidToolchainService,
  type AndroidToolchainService,
  type AndroidToolchainState,
} from '../android/toolchain.js'
import { createAndroidImagesService, type AndroidImagesService } from '../android/images.js'
import { createAndroidAvdsService, type AndroidAvdsService } from '../android/avds.js'
import { createAndroidSessionsService, type AndroidSessionsService } from '../android/sessions.js'
import { createAndroidRemoteService, type AndroidRemoteService } from '../android/remote.js'
import { createAndroidStreamService, type AndroidStreamService } from '../android/stream.js'
import { createAndroidAppsService, type AndroidAppsService } from '../android/apps.js'
import { artifactsRoot } from '../web.js'
import { HttpError, nowIso } from '../core/http.js'
import type { Domain, SettingsRow } from '../core/storage.js'

const ANDROID_DEFAULT_AVD_KEY = 'android-default-avd'

export function createAndroidServices(getDomain: () => Domain | null) {
  let androidToolchain: AndroidToolchainService | null = null
  let androidImages: AndroidImagesService | null = null
  let androidAvds: AndroidAvdsService | null = null
  let androidSessions: AndroidSessionsService | null = null
  let androidRemote: AndroidRemoteService | null = null
  let androidStream: AndroidStreamService | null = null
  let androidApps: AndroidAppsService | null = null

  const readAndroidToolchainState = async (): Promise<AndroidToolchainState> => {
    const domain = getDomain()
    if (!domain) return {}
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_TOOLCHAIN_SETTINGS_KEY)
    const value = row?.value
    return value && typeof value === 'object' ? (value as AndroidToolchainState) : {}
  }

  const saveAndroidToolchainState = async (patch: Partial<AndroidToolchainState>): Promise<void> => {
    const domain = getDomain()
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    const current = await readAndroidToolchainState()
    const nextValue: AndroidToolchainState = { ...current, ...patch }
    await domain.table<SettingsRow>('settings').put(ANDROID_TOOLCHAIN_SETTINGS_KEY, {
      key: ANDROID_TOOLCHAIN_SETTINGS_KEY,
      value: nextValue,
    })
  }

  const getAndroidToolchain = (): AndroidToolchainService => {
    if (!androidToolchain) {
      androidToolchain = createAndroidToolchainService({
        readState: readAndroidToolchainState,
        saveState: saveAndroidToolchainState,
      })
    }
    return androidToolchain
  }

  const getAndroidImages = (): AndroidImagesService => {
    if (!androidImages) {
      androidImages = createAndroidImagesService({ probe: () => getAndroidToolchain().probe() })
    }
    return androidImages
  }

  const getAndroidAvds = (): AndroidAvdsService => {
    if (!androidAvds) {
      androidAvds = createAndroidAvdsService({ probe: () => getAndroidToolchain().probe() })
    }
    return androidAvds
  }

  const getAndroidSessions = (): AndroidSessionsService => {
    if (!androidSessions) {
      androidSessions = createAndroidSessionsService({
        probe: () => getAndroidToolchain().probe(),
        listAvds: async () => (await getAndroidAvds().list()).avds,
      })
    }
    return androidSessions
  }

  const getAndroidRemote = (): AndroidRemoteService => {
    if (!androidRemote) {
      androidRemote = createAndroidRemoteService({
        probe: () => getAndroidToolchain().probe(),
        screenshotDir: () => join(artifactsRoot(), 'android', 'screenshots'),
      })
    }
    return androidRemote
  }

  const getAndroidStream = (): AndroidStreamService => {
    if (!androidStream) {
      androidStream = createAndroidStreamService({
        probe: () => getAndroidToolchain().probe(),
      })
    }
    return androidStream
  }

  const getAndroidApps = (): AndroidAppsService => {
    if (!androidApps) {
      androidApps = createAndroidAppsService({
        probe: () => getAndroidToolchain().probe(),
      })
    }
    return androidApps
  }

  const readAndroidDefaultAvd = async (workspaceId: string): Promise<string | null> => {
    const domain = getDomain()
    if (!domain) return null
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_DEFAULT_AVD_KEY)
    const value = row?.value
    if (!value || typeof value !== 'object') return null
    const defaults = (value as { defaults?: unknown }).defaults
    if (!defaults || typeof defaults !== 'object') return null
    const name = (defaults as Record<string, unknown>)[workspaceId]
    return typeof name === 'string' && name ? name : null
  }

  const saveAndroidDefaultAvd = async (workspaceId: string, name: string): Promise<void> => {
    const domain = getDomain()
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_DEFAULT_AVD_KEY)
    const previous = row?.value && typeof row.value === 'object' ? (row.value as { defaults?: unknown }) : {}
    const defaults =
      previous.defaults && typeof previous.defaults === 'object'
        ? ({ ...(previous.defaults as Record<string, unknown>), [workspaceId]: name } as Record<string, string>)
        : { [workspaceId]: name }
    await domain.table<SettingsRow>('settings').put(ANDROID_DEFAULT_AVD_KEY, {
      key: ANDROID_DEFAULT_AVD_KEY,
      value: { defaults, updatedAt: nowIso() },
    })
  }

  const clearAndroidDefaultAvd = async (workspaceId: string, name: string): Promise<void> => {
    const domain = getDomain()
    if (!domain) return
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_DEFAULT_AVD_KEY)
    if (!row?.value || typeof row.value !== 'object') return
    const defaults = (row.value as { defaults?: unknown }).defaults
    if (!defaults || typeof defaults !== 'object') return
    if ((defaults as Record<string, unknown>)[workspaceId] !== name) return
    const next = { ...(defaults as Record<string, unknown>) }
    delete next[workspaceId]
    await domain.table<SettingsRow>('settings').put(ANDROID_DEFAULT_AVD_KEY, {
      key: ANDROID_DEFAULT_AVD_KEY,
      value: { defaults: next, updatedAt: nowIso() },
    })
  }

  return {
    readAndroidToolchainState,
    saveAndroidToolchainState,
    getAndroidToolchain,
    getAndroidImages,
    getAndroidAvds,
    getAndroidSessions,
    getAndroidRemote,
    getAndroidStream,
    getAndroidApps,
    readAndroidDefaultAvd,
    saveAndroidDefaultAvd,
    clearAndroidDefaultAvd,
  }
}
