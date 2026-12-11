import type { IScopedLogger, NcRuleTarget } from '@dominevo/types'
import type { NcUserGrant } from './build-entries.js'

/**
 * Who may be told about a device (planning#946). An OWNED device — or an
 * accessory of an owned one — is the owner's, admins' and `sharing` grantees'
 * alone; a rule's `targetUsers` never widens that. The read is fresh per fire
 * (no cache): a revoked grantee must stop receiving at once.
 */

/** The ownership of the device that fired, or `null` when nothing in its chain is owned. */
export interface NcDeviceAccess {
  /** The device in the chain that carries the owner (the fired device or an ancestor). */
  readonly ownedDeviceId: number
  readonly ownerUserId: string
  readonly grantees: readonly string[]
}

/** The two reads the answer needs, so a spec can supply them. */
export interface DeviceAccessReads {
  readonly getDevice: (
    deviceId: number,
  ) => Promise<{ ownerUserId?: string | undefined; parentDeviceId: number | null } | null>
  readonly granteesOf: (deviceId: number) => Promise<readonly string[]>
}

/** Bounded like the hub's ancestor walk — a corrupt parent cycle ends. */
const MAX_HOPS = 8

export async function readDeviceAccess(
  reads: DeviceAccessReads,
  deviceId: number,
): Promise<NcDeviceAccess | null> {
  let current: number | null = deviceId
  for (let hop = 0; hop < MAX_HOPS && current !== null; hop++) {
    const device = await reads.getDevice(current)
    if (device === null) return null
    if (device.ownerUserId !== undefined) {
      return {
        ownedDeviceId: current,
        ownerUserId: device.ownerUserId,
        grantees: await reads.granteesOf(current),
      }
    }
    current = device.parentDeviceId === current ? null : device.parentDeviceId
  }
  return null
}

/** May `userId` be notified about a device with this ownership? Unowned: always. */
export function mayBeNotified(
  access: NcDeviceAccess | null,
  user: { readonly id: string; readonly isAdmin: boolean },
): boolean {
  if (access === null || user.isAdmin) return true
  return user.id === access.ownerUserId || access.grantees.includes(user.id)
}

/** What {@link pickUserTargets} decides over — all of it already read. */
export interface PickUserTargetsInput {
  readonly deviceId: number
  /** The rule's `targetUsers`. */
  readonly users: readonly string[]
  readonly grants: readonly NcUserGrant[]
  /** User id → the ids of the enabled targets that user owns. */
  readonly ownedTargets: ReadonlyMap<string, readonly string[]>
  /** User id -> the ids of the targets shared with that user (any owner, read fresh per fire). */
  readonly sharedTargets?: ReadonlyMap<string, readonly string[]>
  /** The users the hub says may see the device (the API's own matcher); `null` = unreadable. */
  readonly visibleTo: ReadonlySet<string> | null
  /** `null` = nothing in the device's chain is owned. */
  readonly access: NcDeviceAccess | null
  /** The ownership read failed: a non-admin is not told (fail closed). */
  readonly accessUnreadable: boolean
  readonly logger: Pick<IScopedLogger, 'info'>
}

/**
 * The personal targets a rule's `targetUsers` resolve to for ONE device. An
 * OWNED device is decided by ownership alone (owner, admins, grantees); an
 * unowned one is decided by the hub's access model (what the API enforces). Every user dropped for a
 * device says so, tagged with the device.
 */
export function pickUserTargets(input: PickUserTargetsInput): readonly NcRuleTarget[] {
  const out: NcRuleTarget[] = []
  for (const userId of input.users) {
    const user = input.grants.find((u) => u.id === userId)
    if (user === undefined) continue
    if (!userMayBeToldAbout(input, user)) continue
    for (const targetId of targetIdsOf(input, userId)) out.push({ targetId })
  }
  return out
}

/**
 * The enabled targets a user's rule reaches: the ones they own AND the ones shared with them
 * (planning#946). A shared id counts only when it is an enabled owned target of someone (the
 * owned catalogue lists every enabled owned target), so a deleted or disabled one drops out.
 * That catalogue is the host's 60 s cache, so a target disabled or deleted just now is still
 * reached for up to 60 s, like an OWNED one; a revoked SHARE has no such lag (read per fire).
 */
function targetIdsOf(input: PickUserTargetsInput, userId: string): readonly string[] {
  const own = input.ownedTargets.get(userId) ?? []
  const live = new Set<string>()
  for (const ids of input.ownedTargets.values()) for (const id of ids) live.add(id)
  const shared = (input.sharedTargets?.get(userId) ?? []).filter((id) => live.has(id))
  return [...new Set([...own, ...shared])]
}

/**
 * What the per-user answer reads of the device: all of it already read. Without a `logger`
 * a refusal is not said here: the caller says it in its own words (the test media path).
 */
export type NcDeviceAudienceInput = Pick<
  PickUserTargetsInput,
  'deviceId' | 'visibleTo' | 'access' | 'accessUnreadable'
> &
  Partial<Pick<PickUserTargetsInput, 'logger'>>

/** The user the answer is about. */
export type NcAudienceUser = Pick<NcUserGrant, 'id' | 'isAdmin'>

/**
 * May this user be told about the device? The ONE answer, for a rule's fan-out and for the
 * media of a test notification: ownership first, then the hub's access model, fail closed.
 */
export function userMayBeToldAbout(input: NcDeviceAudienceInput, user: NcAudienceUser): boolean {
  if (user.isAdmin) return true
  const { deviceId, access } = input
  if (input.accessUnreadable) {
    input.logger?.info('user not notified: the device ownership could not be read', {
      tags: { deviceId },
      meta: { userId: user.id },
    })
    return false
  }
  if (access !== null) {
    if (mayBeNotified(access, user)) return true
    input.logger?.info('user not notified: the device is owned and not shared with them', {
      tags: { deviceId },
      meta: { userId: user.id },
    })
    return false
  }
  // The access answer could not be read => the grant cannot be verified => do NOT send.
  if (input.visibleTo === null) return false
  if (input.visibleTo.has(user.id)) return true
  input.logger?.info('user not notified: the device is outside their access', {
    tags: { deviceId },
    meta: { userId: user.id },
  })
  return false
}
