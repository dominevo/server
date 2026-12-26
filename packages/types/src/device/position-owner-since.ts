/** Whose a device is, and since when: `null` = nobody's, and it never changed hands. */
export interface DeviceOwnership {
  readonly ownerUserId: string | null
  readonly since: number | null
}

/** What the owner date of a device is read from; the row device-manager answers has it all. */
export interface OwnedDeviceRow {
  readonly ownerUserId?: string | null | undefined
  readonly ownerSince?: number | null | undefined
  readonly parentDeviceId?: number | null | undefined
}

/**
 * Whose a device is and since when it is theirs (D1250). The
 * ownership of a device can be that of an ancestor (an accessory follows its parent), so the walk
 * goes up to the first one that carries an owner, and the newest date on the way counts: a device
 * whose own owner was cleared keeps that date under an owned parent. A move under another parent
 * has no date. A read that fails is the caller's to handle: the date is unknown, not absent.
 */
export async function ownerInChain(
  read: (deviceId: number) => Promise<OwnedDeviceRow | null>,
  deviceId: number,
): Promise<DeviceOwnership> {
  const seen = new Set<number>()
  let since: number | null = null
  let ownerUserId: string | null = null
  let next: number | null = deviceId
  while (next !== null && !seen.has(next)) {
    seen.add(next)
    const row: OwnedDeviceRow | null = await read(next)
    if (row === null) break
    const date = row.ownerSince ?? null
    if (date !== null) since = Math.max(since ?? date, date)
    ownerUserId = row.ownerUserId ?? null
    if (ownerUserId !== null) break
    next = row.parentDeviceId ?? null
  }
  return { ownerUserId, since }
}

/** The date alone of {@link ownerInChain}. */
export async function ownerSinceInChain(
  read: (deviceId: number) => Promise<OwnedDeviceRow | null>,
  deviceId: number,
): Promise<number | null> {
  return (await ownerInChain(read, deviceId)).since
}

/**
 * Whether this caller may read where a device was: its history of positions, its stays, where it
 * is going. The owner and administrators; a device nobody owns, administrators. Being given a
 * device (a shared phone, a car) does not give where it has been. No caller = an addon's own call.
 */
export function mayReadPositions(
  caller: { readonly userId: string; readonly isAdmin: boolean } | undefined,
  ownerUserId: string | null,
): boolean {
  if (caller === undefined || caller.isAdmin) return true
  return ownerUserId !== null && ownerUserId === caller.userId
}

/**
 * From when this caller may read where the device was (D1250): after a change of owner the past
 * belongs to the former one. `null` = all of it: an administrator, a call with no caller (an
 * addon's own), or a device that never changed owner. Whether they may read it at all is
 * {@link mayReadPositions}.
 */
export function positionPastCut(
  caller: { readonly isAdmin: boolean } | undefined,
  ownerSince: number | null | undefined,
): number | null {
  return caller === undefined || caller.isAdmin ? null : (ownerSince ?? null)
}
