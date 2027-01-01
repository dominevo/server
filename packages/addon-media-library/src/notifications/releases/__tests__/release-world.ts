/**
 * Media's own notifications as the addon wires them, over a real library database: what the calendar
 * holds, who sees what, the send door and the clock are the spec's.
 */
import {
  appRootId,
  DOMINEVO_APP_TARGET_KIND,
  type FeatureCatalog,
  type InstanceApi,
  instanceApiOverTargets,
  makeInMemoryRecords,
  notificationTargetKindOf,
  type NotificationRaiseInput,
  type NotificationRaiseResult,
  type RuleDelivery,
  scheduleForSendTimes,
} from '@dominevo/types'
import { openRealDb, recordingLogger, type RealDb } from '../../../__tests__/helpers.js'
import type { LibraryHealth } from '../../../library-health.js'
import { LibraryStore } from '../../../library-store.js'
import type { JoinedMovies } from '../../../collection-service.js'
import { FollowService, type SeesTitle } from '../../../follow-service.js'
import { homeLearned } from '../../../home-learned.js'
import {
  COLLECTIONS,
  FILES,
  FOLLOWED,
  FOLLOWED_EPISODES,
  FollowedRowSchema,
  ITEMS,
  PROGRESS,
} from '../../../rows.js'
import { createMediaNotifications, type MediaNotifications } from '../../index.js'
import { MEDIA_FEATURE, type MediaAccount } from '../../people.js'
import type { PosterDeps } from '../../posters.js'
import { readyRecordKinds } from '../../record-kinds.js'
import { type ReleaseKind, releaseRecordKinds } from '../record-kinds.js'
import { kindIdOf } from '../release-kinds.js'

export const MIN = 60_000
/** Sunday 7 June 2026, 19:00 in the home's time zone; the `tomorrow`, `week` and `news` kinds are due by default. */
export const SUNDAY_EVENING: number = new Date(2026, 5, 7, 19).getTime()

export const QUEUED: NotificationRaiseResult = { recipient: 0, status: 'queued', deliveryId: 'd' }

const NO_DETAILS = {
  parentId: null,
  year: null,
  seasonNumber: null,
  episodeNumber: null,
  overview: null,
  tvdbId: null,
  tmdbId: null,
  imdbId: null,
  posterSource: null,
  fanartSource: null,
  sourceId: 'folder',
  topLevel: true,
  seenAt: 1,
} as const

const NEVER_READ = { homeDate: null, datesCheckedAt: null }

const ENTRY = {
  app: 'media',
  addonId: 'media-library',
  label: { key: 'media', fallback: 'Media' },
  defaultRoles: ['viewer' as const],
}
const CATALOG: FeatureCatalog = [
  { ...ENTRY, kind: 'app-root', id: appRootId('media') },
  { ...ENTRY, kind: 'feature', id: MEDIA_FEATURE },
]

export interface PhoneSpec {
  readonly id: string
  readonly owner?: string
  /** Absent: the app. */
  readonly kind?: string
  readonly enabled?: boolean
}

export interface ReleaseWorld {
  now: number
  accounts: readonly MediaAccount[]
  phones: readonly PhoneSpec[]
  /** The names of the library items and follows a person may not see. */
  hidden: Readonly<Record<string, readonly string[]>>
  /** The people an age limit applies to: a title without a file is theirs to see only by its rating. */
  limited: readonly string[]
  /** The movies that joined the followed collections; a throw: they cannot be read. */
  joined: () => readonly JoinedMovies[]
  /** A throw: what people may see cannot be read. */
  beforeRule: () => void
  /** A throw: the calendar cannot be read. */
  beforeCalendar: () => void
  /** A throw: the dates of the followed titles cannot be read. */
  beforeDates: () => void
  /** A throw: what a person watched cannot be read. */
  beforeProgress: () => void
  /** Called at every read of the phones, before they are read. */
  beforePhones: () => void
  /** The addons whose phones cannot be read; the others answer. */
  downHolders: readonly string[]
  /** The addons without phones whose targets cannot be read. */
  downOthers: readonly string[]
  /** A throw: who may use Media cannot be read. */
  beforeFeatures: () => void
  /** A throw: the accounts cannot be read. */
  beforeAccounts: () => void
  /** The library as it answers now. */
  health: () => Partial<LibraryHealth>
  answer: (input: NotificationRaiseInput) => NotificationRaiseResult
  loadPoster: PosterDeps['load']
  readonly raised: NotificationRaiseInput[]
  /** The posters the hub keeps, by the record that owns them. */
  readonly kept: Map<string, readonly string[]>
  readonly log: ReturnType<typeof recordingLogger>
  readonly said: (what: string) => number
  readonly follows: FollowService
  readonly records: ReturnType<typeof makeInMemoryRecords>['records']
  /** How often each collection of the library was read. */
  readonly reads: Map<string, number>
  readonly made: () => MediaNotifications
  readonly tickAt: (ms: number) => Promise<void>
  /** One look at what the administrators were given. */
  readonly look: () => Promise<void>
  /** `cinema`: also in cinemas, on that day; `day` is of its home release. */
  readonly movie: (
    tmdbId: number,
    title: string,
    day: string | null,
    cinema?: string,
  ) => Promise<void>
  readonly episodes: (
    tmdbId: number,
    title: string,
    days: Readonly<Record<string, string | null>>,
  ) => Promise<void>
  /** The catalogue answers for a title: a series by `SxE`, a movie by its home release. */
  readonly answers: (
    tmdbId: number,
    title: string,
    dates: Readonly<Record<string, string | null>> | string | null,
    follow?: {
      readonly createdAt?: number
      readonly fromSeason?: number
      /** A movie: the day in cinemas. */
      readonly cinema?: string | null
      /** A series: the announced seasons of the last read; `null`: they were never read. */
      readonly announced?: readonly { season: number; date: string | null }[] | null
      /** A series the catalogue numbers another way than the library does. */
      readonly numberedElsewhere?: boolean
    },
  ) => Promise<void>
  /** The library has these files since `at`, and lists them since `listedAt`: a movie, or the episodes of a series. */
  readonly files: (
    id: string,
    tmdbId: number,
    episodes: readonly string[] | null,
    at: number,
    listedAt?: number,
  ) => Promise<void>
  /** `deviceAt`: when the device says it was; the hub heard of it at `at`. */
  readonly watch: (
    userId: string,
    itemId: string,
    at: number,
    watched?: boolean,
    deviceAt?: number,
  ) => Promise<void>
  readonly store: LibraryStore
  readonly holds: (id: string, kind: 'movie' | 'series', tmdbId: number) => Promise<void>
  readonly save: (
    kind: ReleaseKind,
    userId: string,
    patch?: {
      readonly targetIds?: readonly string[]
      readonly hour?: number
      readonly days?: readonly number[]
      readonly idleDays?: string
      readonly delivery?: RuleDelivery
      readonly missingDays?: string
      readonly freePercent?: string
    },
  ) => Promise<string>
  readonly close: () => void
}

/** A real holder describes its kinds by their own id; the fake names them as records. */
function asProvidersDescribe(api: InstanceApi): InstanceApi {
  const { describe, listInstances } = api.integrationInstances
  return {
    ...api,
    integrationInstances: {
      describe: {
        query: async (input) => {
          const described = await describe.query(input)
          const kinds = described.kinds.map((k) => ({ ...k, id: notificationTargetKindOf(k.id) }))
          return { ...described, kinds }
        },
      },
      listInstances: {
        query: async (input) =>
          (await listInstances.query(input)).map((i) => ({
            ...i,
            ...(i.kind === undefined ? {} : { kind: notificationTargetKindOf(i.kind) }),
          })),
      },
    },
  }
}

export function account(id: string, patch: Partial<MediaAccount> = {}): MediaAccount {
  return { id, isAdmin: true, disabled: false, scopes: [], ...patch }
}

/** Who may use Media and is not an administrator. */
export function member(id: string): MediaAccount {
  return account(id, { isAdmin: false, scopes: [{ type: 'grants', items: [] }] })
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
    const isLimited = world.limited.includes(userId)
    return (copies, rating) =>
      copies.every((row) => !names.includes(row.id)) &&
      !(isLimited && copies.length === 0 && rating?.certification === '18')
  }
  const store = new LibraryStore(
    real.db,
    log,
    () => 'en',
    () => world.now,
  )
  await store.init()
  let artifacts = 0
  const wire = (): MediaNotifications =>
    createMediaNotifications({
      records,
      store: {
        queryItems: (filter) => store.queryItems(filter),
        queryAllItems: (filter) => store.queryAllItems(filter),
        queryFiles: (filter) => store.queryFiles(filter),
        progressOf: (userId) => {
          world.beforeProgress()
          return store.progressOf(userId)
        },
        continueRemovals: (userId) => store.continueRemovals(userId),
        visible: async (userId, rows) => {
          const names = world.hidden[userId] ?? []
          return rows.filter((r) => !names.includes(r.id) && !names.includes(r.parentId ?? ''))
        },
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
        datedFollows: async () => {
          world.beforeDates()
          return follows.datedFollows()
        },
        copiesOf: (refs) => follows.copiesOf(refs),
      },
      collections: { joined: async () => world.joined() },
      health: {
        read: async () => ({
          problems: [],
          disks: [],
          unknown: [],
          titlesBlock: null,
          isScanHiccup: false,
          ...world.health(),
        }),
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
        ...asProvidersDescribe(
          instanceApiOverTargets(() => {
            world.beforePhones()
            return world.phones.map(({ id, owner, kind, enabled }) => ({
              id,
              name: id,
              kind: kind ?? DOMINEVO_APP_TARGET_KIND,
              addonId: 'notifier',
              enabled: enabled ?? true,
              config: owner === undefined ? {} : { ownerUserId: owner },
            }))
          }),
        ),
        addons: {
          list: {
            query: async () => [
              ...world.downHolders.map((id) => ({
                manifest: { id, capabilities: ['notification-output', 'personal-device-app'] },
              })),
              ...world.downOthers.map((id) => ({
                manifest: { id, capabilities: ['notification-output'] },
              })),
            ],
          },
        },
      },
      people: {
        accounts: async () => {
          world.beforeAccounts()
          return world.accounts
        },
        features: async () => {
          world.beforeFeatures()
          return { catalog: CATALOG, roleOverrides: {} }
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
    limited: [],
    joined: () => [],
    beforeRule: () => undefined,
    beforeCalendar: () => undefined,
    beforeDates: () => undefined,
    beforeProgress: () => undefined,
    beforePhones: () => undefined,
    downHolders: [],
    downOthers: [],
    beforeFeatures: () => undefined,
    beforeAccounts: () => undefined,
    health: () => ({}),
    answer: () => QUEUED,
    loadPoster: async () => null,
    raised,
    kept,
    log,
    said: (what) =>
      log.lines.filter(({ message, meta }) => `${message} ${JSON.stringify(meta)}`.includes(what))
        .length,
    follows,
    records,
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
    look: () => made.seeder.look(),
    movie: (tmdbId, title, day, cinema) =>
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
            homeDate: day,
            cinemaDate: cinema ?? null,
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
    answers: async (
      tmdbId,
      title,
      dates,
      {
        createdAt = 1,
        fromSeason = 1,
        cinema = null,
        announced = null,
        numberedElsewhere = false,
      } = {},
    ) => {
      const isMovie = dates === null || typeof dates === 'string'
      const id = `${isMovie ? 'tmdb-movie' : 'tmdb'}:${String(tmdbId)}`
      if (!isMovie) {
        await real.db.deleteWhere(FOLLOWED_EPISODES, { where: { followId: id } })
        await world.episodes(tmdbId, title, dates)
      }
      const [held] = (await real.db.query(FOLLOWED)).filter((row) => row['id'] === id)
      const before = held === undefined ? NEVER_READ : FollowedRowSchema.parse(held)
      const checked = isMovie
        ? {
            kind: 'movie',
            homeDate: dates,
            cinemaDate: cinema,
            datesCheckedAt: world.now,
            ...homeLearned(before, dates, world.now),
          }
        : {
            kind: 'series',
            catalogCheckedAt: world.now,
            numberedElsewhere,
            announced:
              announced === null
                ? null
                : announced.map((entry) => ({ ...entry, overview: null, seenAt: null })),
          }
      const row = { id, tmdbId, title, year: 2026, fromSeason, createdAt, ...checked }
      await real.db.upsertMany(FOLLOWED, ['id'], [row])
    },
    files: async (id, tmdbId, episodes, at, listedAt = at) => {
      const itemOf = (patch: Readonly<Record<string, unknown>>) => ({
        ...NO_DETAILS,
        title: id,
        sortTitle: id,
        titleFold: id,
        addedAt: listedAt,
        ...patch,
      })
      const kind = episodes === null ? 'movie' : 'series'
      const path = (name: string) => `/media/${id}/${name}`
      const own = { id, kind, tmdbId, filePath: episodes === null ? path('film') : null }
      const parts = (episodes ?? []).map((number) => {
        const [seasonNumber, episodeNumber] = number.split('x').map(Number)
        const place = { parentId: id, topLevel: false, seasonNumber, episodeNumber }
        return itemOf({ id: `${id}:${number}`, kind: 'episode', filePath: path(number), ...place })
      })
      const items = [itemOf(own), ...parts]
      await real.db.upsertMany(ITEMS, ['id'], items)
      const files = (episodes ?? ['film']).map((name) => ({
        path: path(name),
        sizeBytes: 1,
        mtimeMs: at,
        probedAt: at,
        probeOk: false,
        streams: [],
      }))
      await real.db.upsertMany(FILES, ['path'], files)
    },
    watch: (userId, itemId, at, watched = true, deviceAt = at) =>
      real.db.upsertMany(
        PROGRESS,
        ['userId', 'itemId'],
        [
          {
            userId,
            itemId,
            positionMs: 5,
            durationMs: 9,
            updatedAt: deviceAt,
            receivedAt: at,
            watched,
          },
        ],
      ),
    store,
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
      const [day] = kind === 'week' ? [0] : kind === 'unwatched' ? [5] : []
      const days = patch.days ?? (day === undefined ? [0, 1, 2, 3, 4, 5, 6] : [day])
      const saved = await made.source.saveRule({
        kindId: kindIdOf(kind),
        id,
        ownerUserId: userId,
        name: '',
        enabled: true,
        ...(patch.delivery === undefined ? {} : { delivery: patch.delivery }),
        config: {
          schedule: scheduleForSendTimes([{ days: [...days], minute: (patch.hour ?? 19) * 60 }]),
          targetIds: [...(patch.targetIds ?? [`${userId}-phone`])],
          ...(patch.idleDays === undefined ? {} : { idleDays: patch.idleDays }),
          ...(patch.missingDays === undefined ? {} : { missingDays: patch.missingDays }),
          ...(patch.freePercent === undefined ? {} : { freePercent: patch.freePercent }),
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
