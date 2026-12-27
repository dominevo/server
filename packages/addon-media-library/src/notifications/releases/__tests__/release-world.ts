/**
 * Media's own notifications as the addon wires them, over a real library database: what the calendar
 * holds, who sees what, the send door and the clock are the spec's.
 */
import {
  instanceApiOverTargets,
  makeInMemoryRecords,
  type NotificationRaiseInput,
  type NotificationRaiseResult,
  scheduleForSendTimes,
} from '@dominevo/types'
import { openRealDb, recordingLogger, type RealDb } from '../../../__tests__/helpers.js'
import { FollowService, type SeesTitle } from '../../../follow-service.js'
import { COLLECTIONS, FOLLOWED, FOLLOWED_EPISODES, ITEMS } from '../../../rows.js'
import { createMediaNotifications, type MediaNotifications } from '../../index.js'
import type { MediaAccount } from '../../people.js'
import type { PosterDeps } from '../../posters.js'
import { readyRecordKinds } from '../../record-kinds.js'
import { releaseRecordKinds } from '../record-kinds.js'

export const MIN = 60_000
/** Sunday 7 June 2026, 19:00 in the home's time zone: both kinds are due by their defaults. */
export const SUNDAY_EVENING: number = new Date(2026, 5, 7, 19).getTime()

export const QUEUED: NotificationRaiseResult = { recipient: 0, status: 'queued', deliveryId: 'd' }

export interface PhoneSpec {
  readonly id: string
  readonly owner?: string
}

export interface ReleaseWorld {
  now: number
  accounts: readonly MediaAccount[]
  phones: readonly PhoneSpec[]
  /** The names of the library items and follows a person may not see. */
  hidden: Readonly<Record<string, readonly string[]>>
  /** A throw: what people may see cannot be read. */
  beforeRule: () => void
  /** A throw: the calendar cannot be read. */
  beforeCalendar: () => void
  answer: (input: NotificationRaiseInput) => NotificationRaiseResult
  loadPoster: PosterDeps['load']
  readonly raised: NotificationRaiseInput[]
  /** The posters the hub keeps, by the record that owns them. */
  readonly kept: Map<string, readonly string[]>
  readonly log: ReturnType<typeof recordingLogger>
  readonly said: (what: string) => number
  readonly follows: FollowService
  /** How often each collection of the library was read. */
  readonly reads: Map<string, number>
  readonly made: () => MediaNotifications
  readonly tickAt: (ms: number) => Promise<void>
  readonly movie: (tmdbId: number, title: string, day: string) => Promise<void>
  readonly episodes: (
    tmdbId: number,
    title: string,
    days: Readonly<Record<string, string | null>>,
  ) => Promise<void>
  readonly holds: (id: string, kind: 'movie' | 'series', tmdbId: number) => Promise<void>
  readonly save: (
    kind: 'tomorrow' | 'week',
    userId: string,
    patch?: { readonly targetIds?: readonly string[]; readonly hour?: number },
  ) => Promise<string>
  readonly close: () => void
}

export function account(id: string, patch: Partial<MediaAccount> = {}): MediaAccount {
  return { id, isAdmin: true, disabled: false, scopes: [], ...patch }
}

export async function releaseWorld(): Promise<ReleaseWorld> {
  const real: RealDb = await openRealDb()
  for (const declaration of COLLECTIONS) await real.db.declare(declaration)
  const { records } = makeInMemoryRecords('media-library')
  await records.declare({ ...readyRecordKinds, ...releaseRecordKinds })
  const log = recordingLogger()
  const raised: NotificationRaiseInput[] = []
  const kept = new Map<string, readonly string[]>()
  const unused = (): never => {
    throw new Error('not used here')
  }
  const reads = new Map<string, number>()
  const follows = new FollowService({
    db: {
      ...real.db,
      query: (collection, ...rest) => {
        reads.set(collection, (reads.get(collection) ?? 0) + 1)
        return real.db.query(collection, ...rest)
      },
    },
    logger: log,
    now: () => world.now,
    tmdb: async () => null,
    seriesRoots: async () => [],
    movieRoots: async () => [],
    tmdbClient: async () => null,
    libraryRoots: async () => [],
    rescan: () => true,
  })
  const seesOf = async (userId: string): Promise<SeesTitle> => {
    world.beforeRule()
    const names = world.hidden[userId] ?? []
    return (copies) => copies.every((row) => !names.includes(row.id))
  }
  let artifacts = 0
  const wire = (): MediaNotifications =>
    createMediaNotifications({
      records,
      store: {
        queryItems: async () => [],
        queryFiles: async () => [],
        titleRuleFor: seesOf,
        audienceOf: async (_ids, userIds) => ({ seen: userIds, unread: [], unknownIds: 0 }),
        accessVersion: () => JSON.stringify(world.hidden),
      },
      follows: {
        followedSubject: unused,
        listFollowed: (sees) => follows.listFollowed(sees),
        heldCalendar: async () => {
          world.beforeCalendar()
          return follows.heldCalendar()
        },
        copiesOf: (refs) => follows.copiesOf(refs),
      },
      loadPoster: (id) => world.loadPoster(id),
      peerBytes: {
        offerBuffer: async () => ({
          kind: 'ticket',
          ticket: { url: 'http://127.0.0.1/t', hostNodeId: 'n', expiresAtMs: 1, declaredBytes: 1 },
        }),
      },
      artifacts: {
        importTicket: {
          mutate: async () => ({ ok: true, artifact: { id: `art-${String(++artifacts)}` } }),
        },
        setOwned: {
          mutate: async ({ owner, ids }) => {
            kept.set(owner.recordId, ids)
            return { committed: ids }
          },
        },
      },
      targetsApi: {
        ...instanceApiOverTargets(() =>
          world.phones.map(({ id, owner }) => ({
            id,
            name: id,
            kind: 'app',
            addonId: 'notifier',
            enabled: true,
            config: owner === undefined ? {} : { ownerUserId: owner },
          })),
        ),
        addons: { list: { query: async () => [] } },
      },
      people: {
        accounts: async () => world.accounts,
        features: async () => {
          throw new Error('the catalog is not read here')
        },
      },
      notificationSend: {
        getSupport: { query: async () => ({ subject: true }) },
        raise: {
          mutate: async (input) => {
            raised.push(input)
            return { results: [world.answer(input)] }
          },
        },
      },
      titleSecret: async () => 'k',
      language: () => 'en',
      windowMin: () => 10,
      logger: log,
      now: () => world.now,
    })
  let made = wire()
  const world: ReleaseWorld = {
    now: SUNDAY_EVENING - 60 * MIN,
    accounts: [account('ann'), account('ben')],
    phones: [
      { id: 'ann-phone', owner: 'ann' },
      { id: 'ben-phone', owner: 'ben' },
    ],
    hidden: {},
    beforeRule: () => undefined,
    beforeCalendar: () => undefined,
    answer: () => QUEUED,
    loadPoster: async () => null,
    raised,
    kept,
    log,
    said: (what) =>
      log.lines.filter(({ message, meta }) => `${message} ${JSON.stringify(meta)}`.includes(what))
        .length,
    follows,
    reads,
    /** The hub after a restart: the same rows, a new engine. */
    made: () => {
      made = wire()
      return made
    },
    tickAt: async (ms) => {
      world.now = ms
      await made.releases.tick()
    },
    movie: (tmdbId, title, day) =>
      real.db.upsertMany(
        FOLLOWED,
        ['id'],
        [
          {
            id: `tmdb-movie:${String(tmdbId)}`,
            tmdbId,
            title,
            year: 2026,
            fromSeason: 1,
            createdAt: 1,
            kind: 'movie',
            releaseDate: day,
          },
        ],
      ),
    episodes: async (tmdbId, title, days) => {
      const followId = `tmdb:${String(tmdbId)}`
      await real.db.upsertMany(
        FOLLOWED,
        ['id'],
        [{ id: followId, tmdbId, title, year: 2026, fromSeason: 1, createdAt: 1, kind: 'series' }],
      )
      await real.db.upsertMany(
        FOLLOWED_EPISODES,
        ['followId', 'season', 'episode'],
        Object.entries(days).map(([number, airDate]) => {
          const [season, episode] = number.split('x').map(Number)
          return { followId, season, episode, title: 'a secret', airDate, refreshedAt: 1 }
        }),
      )
    },
    holds: (id, kind, tmdbId) =>
      real.db.upsertMany(
        ITEMS,
        ['id'],
        [
          {
            id,
            kind,
            tmdbId,
            title: id,
            parentId: null,
            sortTitle: id,
            titleFold: id,
            year: null,
            seasonNumber: null,
            episodeNumber: null,
            overview: null,
            tvdbId: null,
            imdbId: null,
            posterSource: null,
            fanartSource: null,
            sourceId: 'folder',
            filePath: null,
            topLevel: true,
            addedAt: 1,
            seenAt: 1,
          },
        ],
      ),
    save: async (kind, userId, patch = {}) => {
      const id = `release-${kind}:${userId}`
      const days = kind === 'week' ? [0] : [0, 1, 2, 3, 4, 5, 6]
      const saved = await made.source.saveRule({
        kindId: `releases-${kind}`,
        id,
        ownerUserId: userId,
        name: '',
        enabled: true,
        config: {
          schedule: scheduleForSendTimes([{ days, minute: (patch.hour ?? 19) * 60 }]),
          targetIds: [...(patch.targetIds ?? [`${userId}-phone`])],
        },
      })
      if (saved.status !== 'saved') throw new Error(JSON.stringify(saved))
      return id
    },
    close: () => {
      follows.dispose()
      real.close()
    },
  }
  return world
}
