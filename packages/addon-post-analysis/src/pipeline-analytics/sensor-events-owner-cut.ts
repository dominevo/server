/**
 * The sensor rows of a camera as a caller may read them (D1250). A phone linked to a camera leaves
 * its presence there, place by place; after a change of owner the rows from before it are the
 * former owner's, and only an administrator (or an addon's own call) still reads them.
 */
import type { CapCaller, OwnedDeviceRow, SensorEvent } from '@dominevo/types'
import {
  EVENT_KIND_BY_CAP,
  isKnownChangeTime,
  ownerSinceInChain,
  positionPastCut,
  presenceCapability,
} from '@dominevo/types'

/** `presence` is the only position cap that makes sensor rows. */
const PRESENCE_KIND: string | undefined = EVENT_KIND_BY_CAP[presenceCapability.name]?.kind

/**
 * The earlier of the two clocks: a change that reached this addon late is as old as it says. One
 * nobody can date may be the former owner's, so it is older than any change of owner.
 */
function writtenAt(row: SensorEvent): number {
  const changedAt = row.value?.['lastChangedAt']
  return isKnownChangeTime(changedAt) ? Math.min(row.timestamp, changedAt) : 0
}

/** An owner read that fails fails the query: the date is unknown, not absent. */
export async function cutFormerOwnerRows(
  rows: readonly SensorEvent[],
  caller: CapCaller | undefined,
  readDevice: (deviceId: number) => Promise<OwnedDeviceRow | null>,
): Promise<readonly SensorEvent[]> {
  if (caller === undefined || caller.isAdmin) return rows
  const sources = new Set(rows.filter((r) => r.kind === PRESENCE_KIND).map((r) => r.sourceDeviceId))
  const cuts = new Map(
    await Promise.all(
      [...sources].map(
        async (id) =>
          [id, positionPastCut(caller, await ownerSinceInChain(readDevice, id))] as const,
      ),
    ),
  )
  return rows.filter((row) => {
    const cut = row.kind === PRESENCE_KIND ? (cuts.get(row.sourceDeviceId) ?? null) : null
    return cut === null || writtenAt(row) >= cut
  })
}
