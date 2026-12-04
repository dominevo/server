/**
 * The role modal's model (D1130): a person is an ADMIN or has grant items — every device
 * or a picked list of devices, plus the apps (an addon's user functions) it may open.
 *
 *   - "All devices" stores `all-devices`; "Only these devices" stores one `device` item per
 *     picked id (an empty list cannot be saved). A child follows its parent on the server.
 *   - Each ticked app is one `app` item.
 *
 * Switching mode keeps the picked ids. Pure: no React, no I/O, so every decision the modal makes
 * about what it will SAVE is pinned by a unit spec rather than by clicking.
 */
import { accessOfUser, type GrantItem, type UserAccess, type UserScope } from '@dominevo/types'

/** Which devices the grant covers. */
export type ViewerDeviceMode = 'all' | 'only'

/** The two roles a person can hold. */
export type RoleChoice = 'admin' | 'viewer'

/** An app a person can be granted: the addon whose user functions it opens. */
export interface AppOption {
  readonly id: string
  readonly label: string
  readonly description: string
}

/** The apps the modal offers (an addon's user functions, D1130). */
export const GRANTABLE_APPS: readonly AppOption[] = [
  {
    id: 'pipeline-analytics',
    label: 'Analytics',
    description: 'Faces, plates, training data and monitored scenes.',
  },
  {
    id: 'media-library',
    label: 'Media',
    description: 'Browse the media library and play its series and movies.',
  },
]

/** The modal's whole draft — one object, so a role switch cannot half-apply. */
export interface RoleDraft {
  readonly role: RoleChoice
  readonly mode: ViewerDeviceMode
  /** The ids in the picker. The same list survives a mode switch. */
  readonly pickedIds: readonly number[]
  /** The apps ticked. */
  readonly apps: readonly string[]
  /** A non-admin nobody has given any grant yet. */
  readonly unconfigured: boolean
}

/** What a Save writes: the admin flag, then the access. */
export interface RoleSaveRequest {
  readonly isAdmin: boolean
  readonly access: UserAccess
}

/** Why a draft cannot be saved, or `null` when it can. */
export type RoleInvalidReason = 'no-allowed-device' | null

/** The parts of a user the model reads. */
export interface RoleSubject {
  readonly isAdmin: boolean
  readonly scopes?: readonly UserScope[]
}

/** Read a stored user back into a draft. */
export function draftFromUser(user: RoleSubject): RoleDraft {
  const access = accessOfUser({ isAdmin: user.isAdmin, scopes: user.scopes ?? [] })
  const items: readonly GrantItem[] = access.kind === 'grants' ? access.items : []
  const pickedIds = uniqueIds(items.flatMap((i) => (i.kind === 'device' ? [i.deviceId] : [])))
  const apps = items.flatMap((i) => (i.kind === 'app' ? [i.addonId] : []))
  const all = items.some((i) => i.kind === 'all-devices')
  return {
    role: user.isAdmin ? 'admin' : 'viewer',
    mode: all || pickedIds.length === 0 ? 'all' : 'only',
    pickedIds,
    apps,
    unconfigured: !user.isAdmin && items.length === 0,
  }
}

/** Pick Admin or Viewer. The device draft is kept either way. */
export function withRole(draft: RoleDraft, role: RoleChoice): RoleDraft {
  return { ...draft, role }
}

/** Switch mode. The picked ids stay; only what they MEAN changes. */
export function withMode(draft: RoleDraft, mode: ViewerDeviceMode): RoleDraft {
  return { ...draft, mode }
}

/** Replace the picked ids. */
export function withPickedIds(draft: RoleDraft, ids: readonly number[]): RoleDraft {
  return { ...draft, pickedIds: uniqueIds(ids) }
}

/** Grant or withdraw one app. */
export function withApp(draft: RoleDraft, addonId: string, on: boolean): RoleDraft {
  const rest = draft.apps.filter((app) => app !== addonId)
  return { ...draft, apps: on ? [...rest, addonId] : rest }
}

/** Why Save is refused for this draft, or `null`. */
export function invalidReasonOf(draft: RoleDraft): RoleInvalidReason {
  if (draft.role === 'viewer' && draft.mode === 'only' && draft.pickedIds.length === 0) {
    return 'no-allowed-device'
  }
  return null
}

/** What Save writes, or `null` when the draft is not saveable. */
export function saveRequestOf(draft: RoleDraft): RoleSaveRequest | null {
  if (invalidReasonOf(draft) !== null) return null
  if (draft.role === 'admin') return { isAdmin: true, access: { kind: 'admin' } }
  const devices: GrantItem[] =
    draft.mode === 'all'
      ? [{ kind: 'all-devices' }]
      : draft.pickedIds.map((deviceId) => ({ kind: 'device', deviceId }))
  const apps: GrantItem[] = draft.apps.map((addonId) => ({ kind: 'app', addonId }))
  return { isAdmin: false, access: { kind: 'grants', items: [...devices, ...apps] } }
}

function uniqueIds(ids: readonly number[]): number[] {
  return [...new Set(ids)]
}
