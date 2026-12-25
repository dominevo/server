/** What the owner date of a device is read from; the row device-manager answers has it all. */
export interface OwnedDeviceRow {
  readonly ownerUserId?: string | null | undefined
  readonly ownerSince?: number | null | undefined
  readonly parentDeviceId?: number | null | undefined
}

/**
 * Since when a device belongs to who has it now (D1250); `null` = it never changed hands. The
 * ownership of a device can be that of an ancestor (an accessory follows its parent), so the walk
 * goes up to the first one that carries an owner, and the newest date on the way counts: a device
 * whose own owner was cleared keeps that date under an owned parent. A move under another parent
 * has no date. A read that fails is the caller's to handle: the date is unknown, not absent.
 */
export async function ownerSinceInChain(
  read: (deviceId: number) => Promise<OwnedDeviceRow | null>,
  deviceId: number,
): Promise<number | null> {
  const seen = new Set<number>()
  let since: number | null = null
  let next: number | null = deviceId
  while (next !== null && !seen.has(next)) {
    seen.add(next)
    const row: OwnedDeviceRow | null = await read(next)
    if (row === null) break
    const date = row.ownerSince ?? null
    if (date !== null) since = Math.max(since ?? date, date)
    if ((row.ownerUserId ?? null) !== null) break
    next = row.parentDeviceId ?? null
  }
  return since
}

/**
 * From when this caller may read where the device was (D1250): after a change of owner the past
 * belongs to the former one. `null` = all of it: an administrator, a call with no caller (an
 * addon's own), or a device that never changed owner. A `sharing` grantee is cut like the owner.
 */
export function positionPastCut(
  caller: { readonly isAdmin: boolean } | undefined,
  ownerSince: number | null | undefined,
): number | null {
  return caller === undefined || caller.isAdmin ? null : (ownerSince ?? null)
}
