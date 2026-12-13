/**
 * system-api — the System section's hub reads and writes, each a path the web Admin already uses:
 * `addons.*`, `nodes.clusterAddonStatus` and `addonSettings.listSettingsIndex` for the Addons tab,
 * `logs.query` for the Logs tab, `userManagement.*`, `permissions.*` and `auth.*Sessions` for Access.
 */
import { useCapMutation, type KitMutationResult } from '@dominevo/viewer-kit'
import { parsePackageUpdates, type PackageUpdate } from '../home/home-schemas.js'
import { useAdminRead, type AdminRead } from '../shared/admin-read.js'
import type { UserAccess } from './access-model.js'
import type { LogQueryInput } from './logs-model.js'
import {
  parseClusterAddonStatus,
  parseFeatureCatalog,
  parseInstalledAddons,
  parseLogPage,
  parseRoleOverrides,
  parseSessions,
  parseSettingsIndex,
  parseUsers,
  type ClusterAddonStatus,
  type FeatureEntry,
  type InstalledAddon,
  type LogPage,
  type LoginSession,
  type RoleOverrides,
  type SettingsIndexEntry,
  type UserSummary,
} from './system-schemas.js'

const NO_INPUT = {}
const SLOW_READ_DEADLINE_MS = 30_000
const ADDONS_REFRESH_MS = 30_000
const UPDATES_STALE_MS = 60_000
const INDEX_STALE_MS = 60_000
const CATALOG_STALE_MS = 60_000
/** How often the Logs tab asks again while it follows the tail. */
export const LOG_FOLLOW_INTERVAL_MS = 5_000

export interface AddonsData {
  readonly addons: AdminRead<readonly InstalledAddon[]>
  readonly updates: AdminRead<readonly PackageUpdate[]>
  readonly placement: AdminRead<ClusterAddonStatus>
  readonly settingsIndex: AdminRead<readonly SettingsIndexEntry[]>
  readonly reloadAll: () => void
}

/** The hub's addons. `enabled` false asks nothing (another tab is on screen). */
export function useAddonsData(enabled: boolean): AddonsData {
  const addons = useAdminRead('addons', 'list', undefined, parseInstalledAddons, {
    enabled,
    refetchIntervalMs: ADDONS_REFRESH_MS,
  })
  const updates = useAdminRead('addons', 'listUpdates', NO_INPUT, parsePackageUpdates, {
    enabled,
    deadlineMs: SLOW_READ_DEADLINE_MS,
    staleTimeMs: UPDATES_STALE_MS,
  })
  const placement = useAdminRead(
    'nodes',
    'clusterAddonStatus',
    undefined,
    parseClusterAddonStatus,
    { enabled, deadlineMs: SLOW_READ_DEADLINE_MS },
  )
  const settingsIndex = useAdminRead(
    'addonSettings',
    'listSettingsIndex',
    NO_INPUT,
    parseSettingsIndex,
    { enabled, staleTimeMs: INDEX_STALE_MS },
  )
  const reloadAll = (): void => {
    addons.reload()
    updates.reload()
    placement.reload()
    settingsIndex.reload()
  }
  return { addons, updates, placement, settingsIndex, reloadAll }
}

export interface UpdatePackageInput {
  readonly name: string
  readonly version: string
}
/** Install a newer version of a package on the hub and restart its addons. Answers when it is done. */
export function useUpdatePackage(): KitMutationResult<unknown, UpdatePackageInput> {
  return useCapMutation<UpdatePackageInput, unknown>('addons', 'updatePackage')
}

export interface RestartAddonInput {
  readonly addonId: string
}
/** Restart one addon's runner, same version. One-shot. */
export function useRestartAddon(): KitMutationResult<unknown, RestartAddonInput> {
  return useCapMutation<RestartAddonInput, unknown>('addons', 'restartAddon')
}

/** One page of the hub's log. `input` `null` asks nothing; `follow` asks again on an interval. */
export function useLogPage(input: LogQueryInput | null, follow: boolean): AdminRead<LogPage> {
  return useAdminRead('logs', 'query', input ?? NO_INPUT, parseLogPage, {
    enabled: input !== null,
    deadlineMs: SLOW_READ_DEADLINE_MS,
    ...(follow ? { refetchIntervalMs: LOG_FOLLOW_INTERVAL_MS } : {}),
  })
}

export interface AccessData {
  readonly users: AdminRead<readonly UserSummary[]>
  readonly sessions: AdminRead<readonly LoginSession[]>
  readonly catalog: AdminRead<readonly FeatureEntry[]>
  readonly roleOverrides: AdminRead<RoleOverrides>
  readonly reloadAll: () => void
}

/** People, their sessions and the permissions the hub's addons declare. */
export function useAccessData(enabled: boolean): AccessData {
  const users = useAdminRead('userManagement', 'listUsers', undefined, parseUsers, { enabled })
  const sessions = useAdminRead('auth', 'listSessions', undefined, parseSessions, { enabled })
  const catalog = useAdminRead('permissions', 'getCatalog', undefined, parseFeatureCatalog, {
    enabled,
    staleTimeMs: CATALOG_STALE_MS,
  })
  const roleOverrides = useAdminRead(
    'permissions',
    'getRoleOverrides',
    undefined,
    parseRoleOverrides,
    { enabled },
  )
  const reloadAll = (): void => {
    users.reload()
    sessions.reload()
    catalog.reload()
    roleOverrides.reload()
  }
  return { users, sessions, catalog, roleOverrides, reloadAll }
}

export interface SetAdminInput {
  readonly id: string
  readonly isAdmin: boolean
}
export function useSetUserAdmin(): KitMutationResult<unknown, SetAdminInput> {
  return useCapMutation<SetAdminInput, unknown>('userManagement', 'updateUser')
}

export interface SetUserAccessInput {
  readonly userId: string
  readonly access: UserAccess
}
export function useSetUserAccess(): KitMutationResult<unknown, SetUserAccessInput> {
  return useCapMutation<SetUserAccessInput, unknown>('userManagement', 'setUserAccess')
}

export interface RevokeSessionInput {
  readonly id: string
}
/** End one login session: that device is signed out on its next request. */
export function useRevokeSession(): KitMutationResult<unknown, RevokeSessionInput> {
  return useCapMutation<RevokeSessionInput, unknown>('auth', 'revokeSessions')
}

export interface CreateUserInput {
  readonly username: string
  readonly password: string
  readonly isAdmin: false
}
/** Create a viewer account with a password. Its role and grants are set afterwards. */
export function useCreateUser(): KitMutationResult<unknown, CreateUserInput> {
  return useCapMutation<CreateUserInput, unknown>('userManagement', 'createUser')
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
