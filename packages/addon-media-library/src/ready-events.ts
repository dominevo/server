import {
  ADDON_EVENT_MAX_SUBJECT_IDS,
  defineAddonEvents,
  emitAddonEvent,
} from '@dominevo/types/addon'
import type { IEventBus, IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import type { FollowedSubject, NotFollowed } from './follow-service.js'
import type { AppearedFile } from './scanner.js'

const ReadyPayloadSchema = z.object({
  title: z.string(),
  kind: z.enum(['series', 'movie']),
  itemId: z.string(),
  count: z.number().int(),
  range: z.string().optional(),
  episodeTitle: z.string().optional(),
  season: z.number().int().optional(),
  year: z.number().int().optional(),
})

/**
 * The event kinds media-library tells the hub about, so a notification rule can be written on them
 * (`media-library/<kind>`). Payload keys stay plain scalars: nothing that can carry a credential
 * (`check-addon-event-payload-secrets`).
 */
export const MEDIA_LIBRARY_EVENTS = defineAddonEvents({
  ready: {
    label: { key: 'media-library:mediaLibraryAddon.events.ready', en: 'Ready to watch' },
    description: {
      key: 'media-library:mediaLibraryAddon.events.ready.hint',
      en: 'New episodes of a followed series, or a followed movie, are in the library. Episodes that arrive close together are announced once.',
    },
    group: 'addons',
    payload: ReadyPayloadSchema,
    snoozeKey: 'title',
    category: 'media',
  },
})

export type ReadyPayload = z.infer<typeof ReadyPayloadSchema>

/** The default quiet window, in minutes: how long a series must stay without a new episode before it is announced. */
export const READY_GROUP_WINDOW_DEFAULT_MIN = 10

const pad = (n: number): string => String(n).padStart(2, '0')

interface Episode {
  readonly season: number
  readonly episode: number
}

/** `S01E05`, `S01E13–E18` (one season), `S01E09–S02E02` (across seasons). */
export function rangeOf(episodes: readonly Episode[]): string {
  const ordered = episodes.toSorted((a, b) => a.season - b.season || a.episode - b.episode)
  const first = ordered[0]
  const last = ordered[ordered.length - 1]
  if (first === undefined || last === undefined) return ''
  const head = `S${pad(first.season)}E${pad(first.episode)}`
  if (first.season === last.season && first.episode === last.episode) return head
  if (first.season === last.season) return `${head}–E${pad(last.episode)}`
  return `${head}–S${pad(last.season)}E${pad(last.episode)}`
}

interface HeldEpisode extends Episode {
  readonly title: string
}

/** The series itself takes one of the ids an event may name. */
const EPISODES_PER_EVENT = ADDON_EVENT_MAX_SUBJECT_IDS - 1

interface Batch {
  readonly subject: FollowedSubject
  /** By item id. */
  readonly episodes: Map<string, HeldEpisode>
  cancel: () => void
}

export interface ReadyNotifierDeps {
  readonly logger: IScopedLogger
  readonly bus: Pick<IEventBus, 'emit'>
  /** Whether a new file belongs to something followed. */
  readonly subjectOf: (file: AppearedFile) => Promise<FollowedSubject | NotFollowed>
  /** The quiet window in minutes, read each time a batch is armed. */
  readonly windowMin: () => number
  /** Runs `fn` after `ms`; returns the cancel. Injected so a spec owns the clock. */
  readonly after: (fn: () => void, ms: number) => () => void
}

/**
 * Turns "a file of a followed series or movie became present" into one `ready` event: a movie at once,
 * episodes of one series grouped by a quiet window (the first opens it, each further one re-arms it, the
 * close emits). The window is in memory: events are telemetry (D8), so a stop with batches open only logs
 * what it dropped.
 */
export class ReadyNotifier {
  private readonly batches = new Map<string, Batch>()

  constructor(private readonly deps: ReadyNotifierDeps) {}

  /** Never throws into the scan: a failure is logged and the files are simply not announced. */
  async note(files: readonly AppearedFile[]): Promise<void> {
    for (const file of files) {
      try {
        await this.noteOne(file)
      } catch (error) {
        this.deps.logger.warn('ready: a new file could not be judged, it is not announced', {
          tags: { itemId: file.id },
          meta: { error: String(error) },
        })
      }
    }
  }

  private async noteOne(file: AppearedFile): Promise<void> {
    const { logger } = this.deps
    const subject = await this.deps.subjectOf(file)
    if (!subject.followed) {
      const dropped = {
        tags: { itemId: file.id },
        meta: { reason: subject.reason },
      }
      // A series the library cannot resolve is odd (its parent row is missing): visible, not debug.
      if (subject.reason === 'series-unknown')
        logger.info('ready: new file not announced, its series is not in the library', dropped)
      else logger.debug('ready: new file not announced, not followed', dropped)
      return
    }
    if (subject.kind === 'movie') {
      this.emitReady(
        {
          title: subject.title,
          kind: 'movie',
          itemId: subject.itemId,
          count: 1,
          ...(subject.year === null ? {} : { year: subject.year }),
        },
        [subject.itemId, file.id],
      )
      logger.info('ready: followed movie announced', {
        tags: { itemId: subject.itemId },
        meta: { title: subject.title },
      })
      return
    }
    if (file.seasonNumber === null || file.episodeNumber === null) {
      logger.debug('ready: new file not announced, the episode has no number', {
        tags: { itemId: file.id },
        meta: { reason: 'no-episode-number' },
      })
      return
    }
    const batch = this.batches.get(subject.itemId) ?? {
      subject,
      episodes: new Map(),
      cancel: () => {},
    }
    batch.episodes.set(file.id, {
      season: file.seasonNumber,
      episode: file.episodeNumber,
      title: file.title,
    })
    batch.cancel()
    batch.cancel = this.deps.after(() => this.close(subject.itemId), this.deps.windowMin() * 60_000)
    this.batches.set(subject.itemId, batch)
    logger.debug('ready: episode held for the quiet window', {
      tags: { itemId: subject.itemId },
      meta: { held: batch.episodes.size, windowMin: this.deps.windowMin() },
    })
  }

  private close(seriesId: string): void {
    const batch = this.batches.get(seriesId)
    if (batch === undefined) return
    this.batches.delete(seriesId)
    const held = [...batch.episodes]
    // An event names every episode it is about; one series with more of them takes several events.
    for (let at = 0; at < held.length; at += EPISODES_PER_EVENT)
      this.emitSeries(batch.subject, held.slice(at, at + EPISODES_PER_EVENT))
    this.deps.logger.info('ready: series batch announced', {
      tags: { itemId: seriesId },
      meta: { count: held.length },
    })
  }

  private emitSeries(
    subject: FollowedSubject,
    held: readonly (readonly [string, HeldEpisode])[],
  ): void {
    const episodes = held.map(([, episode]) => episode)
    const seasons = new Set(episodes.map((e) => e.season))
    const [only] = episodes
    const season = seasons.size === 1 ? only?.season : undefined
    this.emitReady(
      {
        title: subject.title,
        kind: 'series',
        itemId: subject.itemId,
        count: episodes.length,
        range: rangeOf(episodes),
        ...(episodes.length === 1 && only !== undefined ? { episodeTitle: only.title } : {}),
        ...(season === undefined ? {} : { season }),
        ...(subject.year === null ? {} : { year: subject.year }),
      },
      [subject.itemId, ...held.map(([id]) => id)],
    )
  }

  /** `ids`: every item the words are about, so a rule's notification skips who may not see one. */
  private emitReady(payload: ReadyPayload, ids: readonly string[]): void {
    emitAddonEvent(this.deps.bus, MEDIA_LIBRARY_EVENTS.ready, payload, {
      ids: [...new Set(ids)],
    })
  }

  /** Stop: the open batches are dropped, each named in the log. */
  dispose(): void {
    for (const [seriesId, batch] of this.batches) {
      batch.cancel()
      this.deps.logger.info('ready: stopped with a batch still open, it is not announced', {
        tags: { itemId: seriesId },
        meta: { title: batch.subject.title, count: batch.episodes.size },
      })
    }
    this.batches.clear()
  }
}
