/**
 * Media sessions that outlast a change of grants (planning#1644).
 *
 * The hub stamps the cameras a client may play recorded media of when its session opens. This
 * registry asks again at a bounded interval, for the PERSON behind each session: when they may no
 * longer view one of the stamped cameras, the session is closed. The client opens a new one, judged
 * with what they hold now. A read that could not answer closes nothing.
 *
 * A session also ends without anybody closing it (its connection drops): the review asks its node
 * and forgets the ones that ended, so what is remembered is what is open.
 */
import type { CapCaller } from '@dominevo/types'
import { mediaKeyOf } from './session-connections.js'

/** How often open sessions are judged again. */
export const OPEN_MEDIA_REVIEW_MS = 30_000
/** Sessions remembered at once; the oldest is forgotten past it, with a log line. */
export const OPEN_MEDIA_MAX = 4096

export interface OpenMedia {
  readonly deviceId: number
  readonly mediaSessionId: string
  /** The node the session was opened on, when the call named one. */
  readonly nodeId?: string
  /** The caller the hub stamped when the session opened. */
  readonly caller: CapCaller
  readonly close: () => Promise<void>
  /** Whether the session is over on its node; a failed read is no answer. */
  readonly ended: () => Promise<boolean>
}

/** What a person may play now; `null` when it could not be read. */
export interface PersonReach {
  /** Every device the hub knows: one that was removed is no loss of a grant. */
  readonly fleet: ReadonlySet<number>
  readonly viewable: ReadonlySet<number>
  readonly isAdmin: boolean
}
export type PersonReachOf = (userId: string) => Promise<PersonReach | null>

export interface OpenMediaLogger {
  info(message: string, options?: Record<string, unknown>): void
  warn(message: string, options?: Record<string, unknown>): void
}

/** Whether a session opened with `caller` shows no more than the person reaches now. */
function stillWithin(caller: CapCaller, now: PersonReach): boolean {
  if (now.isAdmin) return true
  if (caller.isAdmin) return false
  return (caller.viewableDevices ?? []).every((id) => !now.fleet.has(id) || now.viewable.has(id))
}

const keyOf = (media: OpenMedia): string => mediaKeyOf(media.mediaSessionId, media.nodeId)

export class OpenMediaReview {
  private readonly open = new Map<string, OpenMedia>()
  private logger: OpenMediaLogger | null = null
  /** Sessions being closed: the next review leaves them to the close in flight. */
  private readonly closing = new Set<OpenMedia>()
  /** Sessions whose node was asked and has not answered yet. */
  private readonly asked = new Set<OpenMedia>()

  setLogger(logger: OpenMediaLogger | null): void {
    this.logger = logger
  }

  get size(): number {
    return this.open.size
  }

  track(media: OpenMedia): void {
    const key = keyOf(media)
    this.open.delete(key)
    this.open.set(key, media)
    if (this.open.size <= OPEN_MEDIA_MAX) return
    const oldest = this.open.entries().next()
    if (oldest.done === true) return
    const [oldestKey, dropped] = oldest.value
    this.open.delete(oldestKey)
    this.logger?.warn('Open media session no longer followed: too many are open', {
      tags: { deviceId: dropped.deviceId },
      meta: { mediaSessionId: dropped.mediaSessionId, userId: dropped.caller.userId },
    })
  }

  /** The client closed it: nothing left to judge. */
  forget(mediaSessionId: string, nodeId?: string): void {
    this.open.delete(mediaKeyOf(mediaSessionId, nodeId))
  }

  /** Forget the sessions that ended by themselves; one whose node does not answer stays. */
  async prune(): Promise<void> {
    await Promise.all(
      [...this.open].map(async ([key, media]) => {
        if (this.asked.has(media)) return
        this.asked.add(media)
        const ended = await media.ended().catch(() => false)
        this.asked.delete(media)
        // Offered again meanwhile: the entry is another one now.
        if (ended && this.open.get(key) === media) this.open.delete(key)
      }),
    )
  }

  /**
   * Judge every open session once; answers how many were closed. A session is forgotten once its
   * node closed it: one that could not be closed is judged, and closed, by the next review.
   */
  async review(reachOf: PersonReachOf, logger: OpenMediaLogger): Promise<number> {
    const closes: Promise<boolean>[] = []
    for (const userId of new Set([...this.open.values()].map((m) => m.caller.userId))) {
      const now = await reachOf(userId).catch((error: unknown) => {
        logger.warn('Open media could not be judged again', {
          meta: { userId, error: error instanceof Error ? error.message : String(error) },
        })
        return null
      })
      if (now === null) continue
      for (const media of [...this.open.values()]) {
        if (media.caller.userId !== userId || stillWithin(media.caller, now)) continue
        if (!this.closing.has(media)) closes.push(this.end(media, logger))
      }
    }
    return (await Promise.all(closes)).filter((closed) => closed).length
  }

  private async end(media: OpenMedia, logger: OpenMediaLogger): Promise<boolean> {
    const line = {
      tags: { deviceId: media.deviceId },
      meta: { mediaSessionId: media.mediaSessionId, userId: media.caller.userId },
    }
    this.closing.add(media)
    try {
      await media.close()
      // Offered again meanwhile: the entry is another one now.
      if (this.open.get(keyOf(media)) === media) this.open.delete(keyOf(media))
      logger.info('Media session closed: the person views fewer cameras now', line)
      return true
    } catch (error) {
      logger.warn('Closing a media session after a change of grants failed', {
        ...line,
        meta: { ...line.meta, error: error instanceof Error ? error.message : String(error) },
      })
      return false
    } finally {
      this.closing.delete(media)
    }
  }
}

const shared = new OpenMediaReview()

/** The hub's one registry (the WebRTC wrapper records, the timer of `main.ts` judges). */
export function getOpenMediaReview(): OpenMediaReview {
  return shared
}
