/**
 * The role modal's model (D1130): a person is an ADMIN or has grant items — every device
 * or a picked list of devices, plus the feature items it already holds.
 *
 *   - "All devices" stores `all-devices`; "Only these devices" stores one `device` item per
 *     picked id (an empty list cannot be saved). A child follows its parent on the server.
 *   - The `feature` items (planning#921) are the person's permission overrides, edited in the
 *     permission tree. Every other item, including a feature the catalog no longer lists, is kept
 *     as it is, so a Save never drops what a person holds.
 *
 *   - A person who holds `only-granted-features` is LIMITED: the item is written back by every
 *     Save as a person, such a person may be saved with no device at all, and picking
 *     Administrator is the one choice that says the limit is removed.
 *
 * Switching mode keeps the picked ids. Pure: no React, no I/O, so every decision the modal makes
 * about what it will SAVE is pinned by a unit spec rather than by clicking.
 */
import {
  accessOfUser,
  grantsOnlyGrantedFeatures,
  type GrantItem,
  type UserAccess,
  type UserScope,
} from '@dominevo/types'

import {
  withFeatureChoice as withItemChoice,
  type PermissionChoice,
} from '../permissions/permission-tree-model'

/** Which devices the grant covers. */
export type ViewerDeviceMode = 'all' | 'only'

/** The two roles a person can hold. */
export type RoleChoice = 'admin' | 'viewer'

/** The modal's whole draft — one object, so a role switch cannot half-apply. */
export interface RoleDraft {
  readonly role: RoleChoice
  readonly mode: ViewerDeviceMode
  /** The ids in the picker. The same list survives a mode switch. */
  readonly pickedIds: readonly number[]
  /**
   * The items that are not about devices: the person's permission overrides and, when set,
   * `only-granted-features`. A Save writes them back as they were read.
   */
  readonly featureItems: readonly GrantItem[]
  /** A non-admin nobody has given any grant yet. */
  readonly unconfigured: boolean
  /** The stored person holds only the apps and functions granted to them by name. */
  readonly limited: boolean
  /** The stored admin flag: what `role` was before the operator touched it. */
  readonly storedAdmin: boolean
}

/** What a Save writes: the admin flag, then the access. */
export interface RoleSaveRequest {
  readonly isAdmin: boolean
  readonly access: UserAccess
  /** Present only when the operator's choice takes the limit away from a limited person. */
  readonly limitRemoved?: true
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
  // The row is read whatever the admin flag says: an administrator ignores it,
  // and it takes effect again the moment the flag is cleared. One that holds
  // the limit is therefore the draft a demotion starts from.
  const access = accessOfUser({ isAdmin: false, scopes: user.scopes ?? [] })
  const stored: readonly GrantItem[] = access.kind === 'grants' ? access.items : []
  const limited = grantsOnlyGrantedFeatures(stored)
  const items = user.isAdmin && !limited ? [] : stored
  const pickedIds = uniqueIds(items.flatMap((i) => (i.kind === 'device' ? [i.deviceId] : [])))
  const featureItems = items.filter((i) => i.kind !== 'device' && i.kind !== 'all-devices')
  const all = items.some((i) => i.kind === 'all-devices')
  return {
    role: user.isAdmin ? 'admin' : 'viewer',
    // A limited person with no device item has no device: it is not read as "all devices".
    mode: all || (pickedIds.length === 0 && !limited) ? 'all' : 'only',
    pickedIds,
    featureItems,
    unconfigured: !user.isAdmin && items.length === 0,
    limited,
    storedAdmin: user.isAdmin,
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

/** Set one permission override; every other item stays as it was. */
export function withFeatureChoice(
  draft: RoleDraft,
  featureId: string,
  choice: PermissionChoice,
): RoleDraft {
  return {
    ...draft,
    featureItems: withItemChoice(draft.featureItems, featureId, choice),
  }
}

/** Replace the picked ids. */
export function withPickedIds(draft: RoleDraft, ids: readonly number[]): RoleDraft {
  return { ...draft, pickedIds: uniqueIds(ids) }
}

/** Why Save is refused for this draft, or `null`. */
export function invalidReasonOf(draft: RoleDraft): RoleInvalidReason {
  // A limited person may hold apps alone, with no device at all.
  if (draft.limited) return null
  if (draft.role === 'viewer' && draft.mode === 'only' && draft.pickedIds.length === 0) {
    return 'no-allowed-device'
  }
  return null
}

/** What Save writes, or `null` when the draft is not saveable. */
export function saveRequestOf(draft: RoleDraft): RoleSaveRequest | null {
  if (invalidReasonOf(draft) !== null) return null
  if (draft.role === 'admin') {
    return {
      isAdmin: true,
      access: { kind: 'admin' },
      // Only the operator's pick says so, never the Save of someone who already is one.
      ...(draft.limited && !draft.storedAdmin ? { limitRemoved: true as const } : {}),
    }
  }
  const devices: GrantItem[] =
    draft.mode === 'all'
      ? [{ kind: 'all-devices' }]
      : draft.pickedIds.map((deviceId) => ({ kind: 'device', deviceId }))
  return { isAdmin: false, access: { kind: 'grants', items: [...devices, ...draft.featureItems] } }
}

function uniqueIds(ids: readonly number[]): number[] {
  return [...new Set(ids)]
}
