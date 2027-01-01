/** What the offline half of the library needs, and the one judgement of a copy's state. */
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  IScopedLogger,
  MediaOfflineCopy,
  MediaOfflineFailure,
  MediaOfflineJob,
  MediaOfflinePlan,
  MediaTranscodeLimits,
} from '@dominevo/types'
import type { LibraryDb } from '../db.js'
import type { PlayableFile } from '../library-store.js'
import type { ItemRow } from '../rows.js'
import type { FileVersion } from '../stream-session.js'
import type { SubtitleFile } from '../stream-subtitles.js'
import { type CopyRow, type OfflineRepo } from './repo.js'

/** A ready copy goes this long after it was last asked for, if nobody dropped it before. */
export const COPY_KEPT_MS = 3 * 24 * 60 * 60_000

export interface OfflineConverter {
  readonly make: (input: {
    readonly jobId: string
    readonly itemId: string
    /** Everyone who holds the copy: it is made while one of them may have it. */
    readonly userIds: string[]
    readonly plan: MediaOfflinePlan
  }) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: 'conversion-off' }>
  readonly jobs: (input: { readonly jobIds: string[] }) => Promise<readonly MediaOfflineJob[]>
  readonly remove: (input: { readonly jobId: string }) => Promise<unknown>
  /** What the converter makes at once; it throws when the converter does not answer. */
  readonly limits: () => Promise<MediaTranscodeLimits>
}

/**
 * Whether this hub makes smaller pictures at all. A converter that does not say is not one that
 * makes none: the copies stay offered, and asking for one meets the converter's own answer.
 */
export async function makesSmaller(ctx: OfflineDeps, itemId: string): Promise<boolean> {
  try {
    return (await ctx.converter.limits()).maxEncodes > 0
  } catch (error) {
    ctx.logger.warn('offline copies: what the converter makes at once could not be read', {
      tags: { itemId },
      meta: { code: codeOf(error) },
    })
    return true
  }
}

export interface OfflineDeps {
  readonly db: LibraryDb
  readonly logger: IScopedLogger
  readonly now: () => number
  /** The film `userId` may see, or `null`; it throws when that cannot be read. */
  readonly file: (userId: string, itemId: string) => Promise<PlayableFile | null>
  /** The item as `userId` may see it. */
  readonly item: (userId: string, itemId: string) => Promise<ItemRow | undefined>
  /** Why a copy may not stay with `userId`; it throws when that cannot be read. */
  readonly refusal: (
    userId: string,
    itemId: string,
    parentId: string | null,
  ) => Promise<'hidden' | 'age' | null>
  readonly servable: (path: string) => Promise<string | null>
  /** `null`: the file is not there. */
  readonly stat: (path: string) => Promise<FileVersion | null>
  readonly subtitleFiles: (userId: string, itemId: string) => Promise<readonly SubtitleFile[]>
  readonly cover: (
    userId: string,
    itemId: string,
  ) => Promise<{ readonly bytes: Uint8Array; readonly contentType: string } | null>
  readonly resume: (
    userId: string,
    itemId: string,
  ) => Promise<{ readonly positionMs: number; readonly updatedAt: number } | null>
  readonly serverLanguage: () => string
  readonly converter: OfflineConverter
  readonly announce: () => void
  /** An enabled account that holds the Media right; throws when that cannot be read. */
  readonly mayUseMedia: (userId: string) => Promise<boolean>
  /** Where the small files of the packages are kept. */
  readonly dir: string
}

export interface OfflineContext extends OfflineDeps {
  readonly repo: OfflineRepo
  /** The tickets a body is being sent for now, and how many bodies each. */
  readonly sending: Map<string, number>
}

/** Whether the converter has to make anything for this plan. */
export const needsMaking = (plan: MediaOfflinePlan): boolean =>
  plan.video !== null || plan.subtitles.length > 0

/** What a failure is logged as: never its words, which can carry a path. */
export const codeOf = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown'
  return 'code' in error && typeof error.code === 'string' ? error.code : error.name
}

/** The accounts that hold a copy and have not dropped it. */
export async function holderIds(ctx: OfflineContext, copyId: string): Promise<string[]> {
  const holders = await ctx.repo.holdersOf(copyId)
  return [...new Set(holders.filter((row) => row.droppedAt === null).map((row) => row.userId))]
}

/** The files of a copy, here and at the converter. */
export async function deleteFiles(ctx: OfflineContext, copy: CopyRow): Promise<void> {
  const tags = { itemId: copy.itemId, copyId: copy.id }
  try {
    await rm(join(ctx.dir, copy.id), { recursive: true, force: true })
    if (needsMaking(copy.plan)) await ctx.converter.remove({ jobId: copy.id })
  } catch (error) {
    // The converter deletes a job nobody removed by itself, later.
    ctx.logger.warn('offline copy: its files could not all be deleted', {
      tags,
      meta: { code: codeOf(error) },
    })
  }
}

export interface CopyStanding {
  readonly copy: CopyRow
  readonly state: MediaOfflineCopy['state']
  readonly percent: number | null
  readonly job: MediaOfflineJob | null
}

export async function failCopy(
  ctx: OfflineContext,
  copy: CopyRow,
  failure: MediaOfflineFailure,
): Promise<CopyRow> {
  const failed: CopyRow = { ...copy, state: 'failed', failure, readyAt: null }
  await ctx.repo.putCopy(failed)
  await ctx.repo.dropTickets({ copyId: copy.id })
  ctx.logger.info('offline copy failed', {
    tags: { itemId: copy.itemId, copyId: copy.id },
    meta: { reason: failure },
  })
  await deleteFiles(ctx, copy)
  ctx.announce()
  return failed
}

const waiting = (copy: CopyRow): CopyStanding => ({
  copy,
  state: 'waiting',
  percent: null,
  job: null,
})

/**
 * Where each copy stands now. The converter holds the progress of what it makes; a job it does not
 * know any more is asked for again, in the name of everyone who holds it.
 */
export async function standingsOf(
  ctx: OfflineContext,
  copies: readonly CopyRow[],
): Promise<CopyStanding[]> {
  const asked = copies.filter((copy) => copy.state === 'open' && needsMaking(copy.plan))
  let jobs: ReadonlyMap<string, MediaOfflineJob> | null = new Map()
  if (asked.length > 0) {
    try {
      const found = await ctx.converter.jobs({ jobIds: asked.map((copy) => copy.id) })
      jobs = new Map(found.map((job) => [job.jobId, job]))
    } catch (error) {
      jobs = null
      ctx.logger.warn('offline copies: the converter does not answer', {
        meta: { code: codeOf(error) },
      })
    }
  }
  return Promise.all(
    copies.map(async (copy): Promise<CopyStanding> => {
      if (copy.state !== 'open') return { copy, state: 'failed', percent: null, job: null }
      if (!needsMaking(copy.plan)) return { copy, state: 'ready', percent: null, job: null }
      if (jobs === null) return waiting(copy)
      const job = jobs.get(copy.id)
      if (job === undefined) {
        await askAgain(ctx, copy)
        return waiting(copy)
      }
      if (job.state === 'failed') {
        const failed = await failCopy(ctx, copy, job.reason ?? 'converter-failed')
        return { copy: failed, state: 'failed', percent: null, job: null }
      }
      if (job.state !== 'ready') return { copy, state: job.state, percent: job.percent, job }
      if (copy.readyAt !== null) return { copy, state: 'ready', percent: null, job }
      const ready: CopyRow = { ...copy, readyAt: job.readyAt ?? ctx.now() }
      await ctx.repo.putCopy(ready)
      return { copy: ready, state: 'ready', percent: null, job }
    }),
  )
}

/** Ask the converter for a copy, naming everyone who holds it now. */
export async function askAgain(ctx: OfflineContext, copy: CopyRow): Promise<void> {
  const tags = { itemId: copy.itemId, copyId: copy.id }
  try {
    const userIds = await holderIds(ctx, copy.id)
    if (userIds.length === 0) return
    await ctx.converter.make({ jobId: copy.id, itemId: copy.itemId, userIds, plan: copy.plan })
    ctx.logger.info('offline copy asked of the converter again', { tags })
  } catch (error) {
    ctx.logger.warn('offline copy could not be asked of the converter', {
      tags,
      meta: { code: codeOf(error) },
    })
  }
}
