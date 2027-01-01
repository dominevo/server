/** The end of a copy: dropped by everybody who asked for it, or kept long enough. */
import {
  askAgain,
  COPY_KEPT_MS,
  deleteFiles,
  needsMaking,
  type OfflineContext,
  standingsOf,
} from './context.js'
import type { CopyRow, HolderRow } from './repo.js'

/** One device lets a copy go; the copy goes with the last one. */
export async function releaseHolder(ctx: OfflineContext, holder: HolderRow): Promise<void> {
  const { copyId, userId, clientId } = holder
  await ctx.repo.putHolder({ ...holder, droppedAt: ctx.now() })
  await ctx.repo.dropTickets({ copyId, userId, clientId })
  const copy = await ctx.repo.copy(copyId)
  if (copy === null || copy.state === 'expired') return
  const others = (await ctx.repo.holdersOf(copyId)).some((row) => row.droppedAt === null)
  if (!others) await expireCopy(ctx, copy, 'dropped')
  // Still being made: the converter is told who holds it now.
  else if (copy.state === 'open' && copy.readyAt === null && needsMaking(copy.plan))
    await askAgain(ctx, copy)
}

/** Its files and addresses go; who held it is remembered. */
export async function expireCopy(
  ctx: OfflineContext,
  copy: CopyRow,
  why: 'dropped' | 'kept-long-enough',
): Promise<void> {
  const tags = { itemId: copy.itemId, copyId: copy.id }
  await ctx.repo.putCopy({ ...copy, state: 'expired', readyAt: null })
  await ctx.repo.dropTickets({ copyId: copy.id })
  for (const holder of await ctx.repo.holdersOf(copy.id))
    if (holder.droppedAt === null) await ctx.repo.putHolder({ ...holder, droppedAt: ctx.now() })
  await deleteFiles(ctx, copy)
  ctx.logger.info('offline copy gone', { tags, meta: { why } })
  ctx.announce()
}

/** What is over goes. Run at start and every hour. */
export async function sweepCopies(ctx: OfflineContext): Promise<void> {
  const now = ctx.now()
  await ctx.repo.dropExpiredTickets(now)
  for (const copy of await ctx.repo.liveCopies()) {
    const holder = (await ctx.repo.holdersOf(copy.id)).find((row) => row.droppedAt === null)
    if (holder === undefined) {
      await expireCopy(ctx, copy, 'dropped')
      continue
    }
    // Asked here, so a copy nobody looked at is known to be ready.
    const [standing] = await standingsOf(ctx, [copy])
    if (standing === undefined) continue
    const current = standing.copy
    if (standing.state !== 'ready' && standing.state !== 'failed') continue
    const since = Math.max(current.readyAt ?? current.createdAt, current.askedAt)
    if (now - since >= COPY_KEPT_MS) await expireCopy(ctx, current, 'kept-long-enough')
  }
}
