/**
 * May this person still answer a review about this camera (planning#1499)? The same answer a rule
 * fan-out gives, read fresh: admin, then ownership and sharing, then the hub's own access model
 * (`auth.usersWhoSeeDevice`). A disabled or unknown user may not. A read that fails THROWS: the
 * plane answers 503, never "no access".
 */
import { readDeviceAccess, userMayBeToldAbout, type DeviceAccessReads } from './device-access.js'
import { userGrantsOf } from './user-grants.js'

export interface NcReviewAccessReads extends DeviceAccessReads {
  readonly listUsers: () => Promise<
    readonly { readonly id: string; readonly isAdmin: boolean; readonly disabled?: boolean }[]
  >
  readonly usersWhoSeeDevice: (
    deviceId: number,
    userIds: readonly string[],
  ) => Promise<readonly string[]>
}

export async function mayAnswerReview(
  reads: NcReviewAccessReads,
  deviceId: number,
  userId: string,
): Promise<boolean> {
  const user = userGrantsOf(await reads.listUsers()).find((u) => u.id === userId)
  if (user === undefined) return false
  const [access, visible] = await Promise.all([
    readDeviceAccess(reads, deviceId),
    reads.usersWhoSeeDevice(deviceId, [userId]),
  ])
  return userMayBeToldAbout(
    { deviceId, access, accessUnreadable: false, visibleTo: new Set(visible) },
    user,
  )
}
