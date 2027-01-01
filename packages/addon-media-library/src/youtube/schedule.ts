/**
 * The scheduled read: once an hour, the newest uploads of every channel somebody follows, with the
 * cheap calls (`playlistItems.list` 1 unit per channel, `videos.list` 1 unit per 50 new or live
 * videos, `channels.list` 1 unit per 50 channels once a day). 30 channels cost about 770 units a
 * day of 10,000; each linked Google account adds its subscriptions once an hour, 1 unit per 50 (at
 * most 6), so 24 to 144 a day. Bounded: at most {@link CHANNELS_PER_RUN} channels a run, the
 * longest unread first, and no call of the run is made into the reads kept for people.
 *
 * One channel that cannot be read does not end the run: the others are read. A channel Google does
 * not know or will not show is read less and less often, up to once a day, until it answers again.
 * The account of a person held to an age limit is not read.
 *
 * The channel's public Atom feed would be free, but the Developer Policies allow no other way to
 * API data than the API services (III.I.14, III.E.6), and Google documents that feed only as a push
 * to a public callback, which a home hub has not: it is not used.
 */
import type { IScopedLogger, YoutubeRefusal } from '@dominevo/types'
import { z } from 'zod'
import type { AgeLimit } from '../visibility.js'
import type { YoutubeAccounts } from './accounts.js'
import type { YoutubeCache } from './cache.js'
import type { FollowStore } from './follows.js'
import type { PersonShares, QuotaLedger } from './quota.js'
import { type Asker, READS_KEPT_FOR_PEOPLE, type YoutubeReads } from './reads.js'
import { FEED_PER_CHANNEL } from './service.js'

export { READS_KEPT_FOR_PEOPLE } from './reads.js'

export const SCHEDULE_EVERY_MS = 60 * 60 * 1000
/** Channels read in one run: 200 an hour is 4,800 units a day, under half the allowance. */
export const CHANNELS_PER_RUN = 200
const HOUR = 60 * 60 * 1000
/** The longest a refused channel waits between two reads. */
export const REFUSED_CHANNEL_MAX_WAIT_MS = 24 * HOUR
/** Channels in a row Google did not answer for, after which the run ends: Google is not there. */
const UNREACHABLE_IN_A_ROW = 3

/** Refusals that are about the home's key or day, not about one channel: the run ends on them. */
const ENDS_THE_RUN: ReadonlySet<YoutubeRefusal> = new Set([
  'no-key',
  'key-refused',
  'api-not-enabled',
  'reads-finished',
  'searches-finished',
  'share-finished',
])

const RefusedChannelSchema = z.object({ times: z.number().int().positive(), nextAt: z.number() })
const BY: Asker = { kind: 'schedule' }

/** How long a channel refused `times` in a row waits: 1 h, 2 h, 4 h… up to a day. */
export function refusedChannelWaitMs(times: number): number {
  return Math.min(REFUSED_CHANNEL_MAX_WAIT_MS, HOUR * 2 ** Math.max(0, times - 1))
}

export interface ScheduleReport {
  readonly ran: boolean
  readonly reason?: 'no-key' | 'reads-kept-for-people' | 'nobody-follows' | 'refused'
  readonly channels: number
  readonly followed: number
  /** Channels of this run that could not be read, and those left out because they were refused before. */
  readonly refused: number
  readonly waiting: number
  /** Linked accounts whose subscriptions were not read: the person is held to an age limit. */
  readonly accountsSkipped: number
  readonly removedPeople: readonly string[]
}

export interface YoutubeScheduleDeps {
  readonly reads: YoutubeReads
  readonly follows: FollowStore
  readonly accounts: YoutubeAccounts
  readonly cache: YoutubeCache
  readonly quota: QuotaLedger
  readonly shares: PersonShares
  readonly ageLimitOf: (userId: string) => Promise<AgeLimit>
  /** The ids of everybody who has an account on the hub. Throws when that cannot be read. */
  readonly people: () => Promise<readonly string[]>
  readonly now: () => number
  readonly logger: IScopedLogger
}

export class YoutubeSchedule {
  private timer: NodeJS.Timeout | null = null
  private running: Promise<ScheduleReport> | null = null
  private lastRead: number | null = null
  /** People not in the last answered list: removed only when the next answered list agrees. */
  private missingOnce = new Set<string>()

  constructor(private readonly deps: YoutubeScheduleDeps) {}

  lastReadAt(): number | null {
    return this.lastRead
  }

  start(): void {
    if (this.timer !== null) return
    const tick = (): void => {
      void this.run().catch((error: unknown) => {
        this.deps.logger.warn('youtube scheduled read failed', {
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
      })
    }
    this.timer = setInterval(tick, SCHEDULE_EVERY_MS)
    this.timer.unref()
    const first = setTimeout(tick, 60_000)
    first.unref()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** One run at a time: a second call joins the one under way. */
  run(): Promise<ScheduleReport> {
    this.running ??= this.once().finally(() => {
      this.running = null
    })
    return this.running
  }

  /**
   * What a person who is gone left behind goes with them: follows, tokens (revoked at Google) and
   * their subscriptions. Gone means absent from TWO lists that were answered; a list that could not
   * be read removes nobody.
   */
  private async removeGonePeople(): Promise<readonly string[]> {
    let present: ReadonlySet<string>
    try {
      present = new Set(await this.deps.people())
    } catch (error) {
      this.deps.logger.warn('youtube: the people could not be read, nobody is removed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return []
    }
    const holders = new Set([
      ...(await this.deps.follows.all()).map((row) => row.userId),
      ...(await this.deps.accounts.people()),
    ])
    const missing = new Set([...holders].filter((userId) => !present.has(userId)))
    const confirmed = [...missing].filter((userId) => this.missingOnce.has(userId))
    this.missingOnce = new Set([...missing].filter((userId) => !confirmed.includes(userId)))
    for (const userId of confirmed) {
      await this.deps.follows.removePerson(userId)
      await this.deps.accounts.removePerson(userId)
      await this.deps.shares.removePerson(userId)
      this.deps.logger.info('youtube: a removed person’s follows and Google sign-in were deleted', {
        meta: { userId },
      })
    }
    return confirmed
  }

  private async refusedBefore(
    channelId: string,
  ): Promise<{ readonly times: number; readonly nextAt: number } | null> {
    return (
      (
        await this.deps.cache.get(
          `refused:${channelId}`,
          RefusedChannelSchema,
          Number.MAX_SAFE_INTEGER,
        )
      )?.value ?? null
    )
  }

  private async noteRefused(channelId: string, reason: string): Promise<void> {
    const times = ((await this.refusedBefore(channelId))?.times ?? 0) + 1
    const nextAt = this.deps.now() + refusedChannelWaitMs(times)
    await this.deps.cache.put(`refused:${channelId}`, { times, nextAt })
    this.deps.logger.warn('youtube scheduled read: a channel was refused, it is read less often', {
      meta: { channelId, reason, times, nextAt },
    })
  }

  /** Whether the person may still use YouTube. A limit that cannot be read is "no". */
  private async mayUse(userId: string): Promise<boolean> {
    try {
      return (await this.deps.ageLimitOf(userId)).maxAge === null
    } catch (error) {
      this.deps.logger.warn('youtube scheduled read: a person’s limit could not be read', {
        meta: { userId, error: error instanceof Error ? error.message : String(error) },
      })
      return false
    }
  }

  private async readAccounts(): Promise<number> {
    let skipped = 0
    for (const userId of await this.deps.accounts.people()) {
      if (!(await this.mayUse(userId))) {
        skipped += 1
        this.deps.logger.info(
          'youtube scheduled read: an account is not read, its person may not use YouTube',
          {
            meta: { userId },
          },
        )
        continue
      }
      await this.deps.accounts.subscriptions(userId, BY)
    }
    return skipped
  }

  private async once(): Promise<ScheduleReport> {
    const { reads, follows, cache, quota, shares, logger, now } = this.deps
    await this.deps.accounts.expireReturns()
    const removedPeople = await this.removeGonePeople()
    const swept = await cache.sweep()
    await quota.sweep()
    await shares.sweep()
    const followed = [...new Set((await follows.all()).map((row) => row.channelId))]
    const none = { channels: 0, refused: 0, waiting: 0, accountsSkipped: 0 }
    const skip = (reason: NonNullable<ScheduleReport['reason']>): ScheduleReport => {
      logger.info('youtube scheduled read skipped', {
        meta: { reason, followed: followed.length, swept },
      })
      return { ran: false, reason, ...none, followed: followed.length, removedPeople }
    }
    if (followed.length === 0) return skip('nobody-follows')
    if ((await reads.keyState()) === 'missing') return skip('no-key')
    if ((await reads.remaining('reads')) <= READS_KEPT_FOR_PEOPLE)
      return skip('reads-kept-for-people')
    // The longest unread first, so a home with more channels than one run holds still reads them
    // all; a channel refused before waits its turn.
    const aged: { readonly channelId: string; readonly readAt: number }[] = []
    let waiting = 0
    for (const channelId of followed) {
      const before = await this.refusedBefore(channelId)
      if (before !== null && before.nextAt > now()) {
        waiting += 1
        continue
      }
      aged.push({ channelId, readAt: (await reads.keptUploads(channelId))?.readAt ?? 0 })
    }
    const due = aged
      .sort((a, b) => a.readAt - b.readAt)
      .slice(0, CHANNELS_PER_RUN)
      .map((entry) => entry.channelId)
    const channels = await reads.channels(due, BY)
    if (!channels.ok) return skip('refused')
    const videoIds: string[] = []
    let read = 0
    let refusedNow = 0
    let unreachable = 0
    for (const channelId of due) {
      const channel = channels.value.get(channelId)
      if (channel === undefined) {
        refusedNow += 1
        await this.noteRefused(channelId, 'not-found')
        continue
      }
      const uploads = await reads.uploads(channel, BY, { fresh: true })
      if (uploads.ok) {
        read += 1
        unreachable = 0
        await cache.remove([`refused:${channelId}`])
        videoIds.push(...uploads.value.videoIds.slice(0, FEED_PER_CHANNEL))
        continue
      }
      if (ENDS_THE_RUN.has(uploads.reason)) {
        logger.warn('youtube scheduled read stopped', { meta: { reason: uploads.reason, read } })
        break
      }
      refusedNow += 1
      if (uploads.reason === 'unreachable') {
        unreachable += 1
        logger.warn('youtube scheduled read: a channel was not answered for', {
          meta: { channelId, inARow: unreachable },
        })
        if (unreachable >= UNREACHABLE_IN_A_ROW) break
        continue
      }
      unreachable = 0
      await this.noteRefused(channelId, uploads.reason)
    }
    // Only videos not known yet, and those live or announced, are read: the rest is held.
    if (videoIds.length > 0) await reads.videos(videoIds, BY)
    const accountsSkipped = await this.readAccounts()
    this.lastRead = now()
    logger.info('youtube scheduled read done', {
      meta: {
        channels: read,
        refused: refusedNow,
        waiting,
        followed: followed.length,
        videos: videoIds.length,
        accountsSkipped,
        swept,
      },
    })
    return {
      ran: true,
      channels: read,
      refused: refusedNow,
      waiting,
      accountsSkipped,
      followed: followed.length,
      removedPeople,
    }
  }
}
