/** How much one person may hold offline, across all their devices. */
import type { MediaOfflinePlan } from '@dominevo/types'
import type { OfflineContext } from './context.js'
import { releaseHolder } from './lifecycle.js'
import type { HolderRow } from './repo.js'

/** Copies one person may hold at once. */
export const PERSON_COPIES_MAX = 25
/** Made files one person may hold at once; one copy is always allowed. */
export const PERSON_MADE_BYTES_MAX = 25 * 1024 ** 3
/** Devices one person may hold copies on; the one unused longest gives way. */
export const PERSON_CLIENTS_MAX = 10

const activeHoldings = async (ctx: OfflineContext, userId: string): Promise<HolderRow[]> =>
  (await ctx.repo.heldByPerson(userId)).filter((row) => row.droppedAt === null)

/** Whether one more copy, `copyId`, is too much for this person. */
export async function overPersonLimit(
  ctx: OfflineContext,
  userId: string,
  copyId: string,
  plan: MediaOfflinePlan,
  size: number,
): Promise<boolean> {
  const held = new Set((await activeHoldings(ctx, userId)).map((row) => row.copyId))
  if (held.has(copyId)) return false
  let copies = 0
  let madeBytes = 0
  for (const id of held) {
    const copy = await ctx.repo.copy(id)
    if (copy === null || copy.state !== 'open') continue
    copies += 1
    if (copy.plan.video !== null) madeBytes += copy.size
  }
  if (copies >= PERSON_COPIES_MAX) return true
  return plan.video !== null && madeBytes > 0 && madeBytes + size > PERSON_MADE_BYTES_MAX
}

/** Make room for `clientId` among the devices of this person. */
export async function makeRoomForClient(
  ctx: OfflineContext,
  userId: string,
  clientId: string,
): Promise<void> {
  const held = await activeHoldings(ctx, userId)
  const usedAt = new Map<string, number>()
  for (const row of held)
    usedAt.set(row.clientId, Math.max(row.askedAt, usedAt.get(row.clientId) ?? 0))
  if (usedAt.has(clientId) || usedAt.size < PERSON_CLIENTS_MAX) return
  const oldest = [...usedAt]
    .toSorted(([, a], [, b]) => a - b)
    .slice(0, usedAt.size - PERSON_CLIENTS_MAX + 1)
  const giveWay = new Set(oldest.map(([id]) => id))
  ctx.logger.info('offline copies of the device unused longest are dropped', {
    meta: { devices: giveWay.size },
  })
  for (const row of held) if (giveWay.has(row.clientId)) await releaseHolder(ctx, row)
}
