/** The end of a copy: dropped by everybody who asked for it, or kept long enough. */
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { codeOf, COPY_KEPT_MS, needsMaking, type OfflineContext, standingsOf } from './context.js'
import type { CopyRow } from './repo.js'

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
  await rm(join(ctx.dir, copy.id), { recursive: true, force: true })
  if (needsMaking(copy.plan)) {
    try {
      await ctx.converter.remove({ jobId: copy.id })
    } catch (error) {
      // The converter deletes a job nobody removed by itself, later.
      ctx.logger.warn('offline copy: the converter could not be told to delete it', {
        tags,
        meta: { code: codeOf(error) },
      })
    }
  }
  ctx.logger.info('offline copy gone', { tags, meta: { why } })
  ctx.announce(copy.id)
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
    const [standing] = await standingsOf(ctx, holder.userId, [copy])
    if (standing === undefined) continue
    const current = standing.copy
    if (standing.state !== 'ready' && standing.state !== 'failed') continue
    const since = Math.max(current.readyAt ?? current.createdAt, current.askedAt)
    if (now - since >= COPY_KEPT_MS) await expireCopy(ctx, current, 'kept-long-enough')
  }
}
