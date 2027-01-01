/** What the offline half of the library needs, and the one judgement of a copy's state. */
import type {
  IScopedLogger,
  MediaOfflineCopy,
  MediaOfflineFailure,
  MediaOfflineJob,
  MediaOfflinePlan,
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
    readonly userId: string
    readonly plan: MediaOfflinePlan
  }) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: 'conversion-off' }>
  readonly jobs: (input: { readonly jobIds: string[] }) => Promise<readonly MediaOfflineJob[]>
  readonly remove: (input: { readonly jobId: string }) => Promise<unknown>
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
  readonly announce: (copyId: string) => void
  /** Where the small files of the packages are kept. */
  readonly dir: string
}

export interface OfflineContext extends OfflineDeps {
  readonly repo: OfflineRepo
}

/** Whether the converter has to make anything for this plan. */
export const needsMaking = (plan: MediaOfflinePlan): boolean =>
  plan.video !== null || plan.subtitles.length > 0

/** What a failure is logged as: never its words, which can carry a path. */
export const codeOf = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown'
  return 'code' in error && typeof error.code === 'string' ? error.code : error.name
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
  ctx.announce(copy.id)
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
 * know any more is asked for again, in the name of `userId`.
 */
export async function standingsOf(
  ctx: OfflineContext,
  userId: string,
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
        await makeAgain(ctx, userId, copy)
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

async function makeAgain(ctx: OfflineContext, userId: string, copy: CopyRow): Promise<void> {
  const tags = { itemId: copy.itemId, copyId: copy.id }
  try {
    await ctx.converter.make({
      jobId: copy.id,
      itemId: copy.itemId,
      userId,
      plan: copy.plan,
    })
    ctx.logger.info('offline copy asked of the converter again', { tags })
  } catch (error) {
    ctx.logger.warn('offline copy could not be asked of the converter', {
      tags,
      meta: { code: codeOf(error) },
    })
  }
}
