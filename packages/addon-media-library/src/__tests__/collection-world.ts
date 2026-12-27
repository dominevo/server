import { type CollectionDeps, CollectionService } from '../collection-service.js'
import type { BacklogGate } from '../analysis-lanes.js'
import type { LibraryDb } from '../db.js'
import { FollowService } from '../follow-service.js'
import { createHouseholdTmdb } from '../household-tmdb.js'
import { LibraryStore } from '../library-store.js'
import { ITEMS, PROGRESS } from '../rows.js'
import { createTmdbClient } from '../tmdb.js'
import { openRealDb, recordingLogger } from './helpers.js'
import { fakeFetch } from './provider-fake.js'

export const NOW = new Date(2026, 5, 15, 12, 0).getTime()
export const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS
export const ADMIN = { userId: 'root', isAdmin: true }
export const VIEWER = { userId: 'someone', isAdmin: false }

/** The day `offset` days from {@link NOW}. */
export const day = (offset: number): string => {
  const date = new Date(NOW + offset * DAY_MS)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export interface FakePart {
  readonly id: number
  readonly date?: string
  readonly adult?: boolean
  readonly video?: boolean
}

export interface FakeMovie {
  readonly home?: string
  readonly cinema?: string
  readonly rating?: string
  readonly collection?: number
}

/** A collection service over the real store and the real TMDB reader, with a TMDB that answers what is set. */
export async function collectionWorld() {
  const real = await openRealDb()
  const logger = recordingLogger()
  const store = new LibraryStore(real.db, logger)
  await store.init()
  const state = {
    now: NOW,
    isDown: false,
    hasToken: true,
    isBusy: false,
    /** The library collection whose writes the store refuses; what the same transaction wrote before is undone. */
    refuses: null as string | null,
    /** The library collection the store cannot read. */
    unreadable: null as string | null,
    collections: new Map<number, readonly FakePart[]>(),
    movies: new Map<number, FakeMovie>(),
    found: [] as readonly number[],
  }
  const typeOf = { cinema: 3, home: 4 }
  const { fetch, calls } = fakeFetch(({ url }) => {
    const { pathname } = new URL(url)
    if (state.isDown) return 503
    const [, , what, rest] = pathname.split('/')
    const id = Number(rest)
    if (what === 'search') {
      return { results: state.found.map((found) => ({ id: found, name: `Set ${found}` })) }
    }
    if (what === 'collection') {
      const parts = state.collections.get(id)
      if (parts === undefined) return 404
      return {
        id,
        name: `Set ${id}`,
        poster_path: `/set${id}.jpg`,
        parts: parts.map((part) => ({
          id: part.id,
          title: `Sample ${part.id}`,
          release_date: part.date ?? '',
          poster_path: `/p${part.id}.jpg`,
          adult: part.adult ?? false,
          video: part.video ?? false,
        })),
      }
    }
    const movie = state.movies.get(id)
    if (movie === undefined) return 404
    const { home, cinema, rating = '' } = movie
    const releases = Object.entries({ home, cinema }).flatMap(([kind, date]) =>
      date === undefined
        ? []
        : [
            {
              type: kind === 'home' ? typeOf.home : typeOf.cinema,
              release_date: `${date}T00:00:00.000Z`,
              certification: rating,
            },
          ],
    )
    return {
      id,
      title: `Sample ${id}`,
      release_dates: {
        results: [
          {
            iso_3166_1: 'US',
            release_dates:
              releases.length === 0 && rating !== '' ? [{ certification: rating }] : releases,
          },
        ],
      },
      belongs_to_collection:
        movie.collection === undefined
          ? null
          : { id: movie.collection, name: `Set ${movie.collection}` },
    }
  })
  const client = createTmdbClient({ fetch, token: 'tok', sleep: async () => {} })
  const tmdb: CollectionDeps['tmdb'] = async () =>
    state.hasToken
      ? createHouseholdTmdb({ token: 'tok', region: 'US', language: 'en', fetch, client })
      : null
  const gate: BacklogGate = {
    backlogVerdict: () => (state.isBusy ? { open: false, reason: 'playing' } : { open: true }),
  }
  const now = (): number => state.now
  const db: LibraryDb = {
    ...real.db,
    query: async (collection, ...rest) => {
      if (collection === state.unreadable) throw new Error('the store does not answer')
      return real.db.query(collection, ...rest)
    },
    upsertMany: async (collection, ...rest) => {
      if (collection === state.refuses) throw new Error('the store is full')
      await real.db.upsertMany(collection, ...rest)
    },
    deleteWhere: async (collection, filter) => {
      if (collection === state.refuses) throw new Error('the store is full')
      return real.db.deleteWhere(collection, filter)
    },
    transact: (writes) =>
      real.db.transact(
        writes.map((write) =>
          write.collection === state.refuses
            ? { op: 'deleteWhere', collection: write.collection, filter: { where: { no: 1 } } }
            : write,
        ),
      ),
  }
  const follows = new FollowService({
    db,
    logger,
    now,
    tmdb,
    seriesRoots: async () => ['/library/tv'],
    movieRoots: async () => ['/library/movies'],
    tmdbClient: async () => client,
    libraryRoots: async () => ['/library/tv'],
    rescan: () => true,
    gate,
  })
  const makeService = (): CollectionService =>
    new CollectionService({
      follows,
      tmdb,
      seesOf: (userId) => store.titleRuleFor(userId),
      watchedBy: async (userId) =>
        new Set(
          (await store.progressOf(userId)).flatMap((row) => (row.watched ? [row.itemId] : [])),
        ),
      logger,
      now,
      gate,
    })
  const service = makeService()
  return {
    state,
    calls,
    logger,
    db: real.db,
    store,
    follows,
    service,
    /** The service after a restart: nothing it held in memory is there. */
    restarted: makeService,
    /** Puts a movie in the library, with a file. */
    async file(tmdbId: number, certification: string | null = null, filePath?: string | null) {
      const id = `movie-${String(tmdbId)}`
      await real.db.upsertMany(
        ITEMS,
        ['id'],
        [
          {
            id,
            kind: 'movie',
            parentId: null,
            title: `Sample ${String(tmdbId)}`,
            sortTitle: 'x',
            titleFold: 'x',
            year: null,
            seasonNumber: null,
            episodeNumber: null,
            overview: null,
            tvdbId: null,
            tmdbId,
            imdbId: null,
            posterSource: null,
            fanartSource: null,
            details:
              certification === null
                ? null
                : {
                    genres: {},
                    runtimeMinutes: null,
                    certification,
                    certificationCountry: 'US',
                    creators: [],
                    directors: [],
                    writers: [],
                    cast: [],
                    guestStars: [],
                  },
            sourceId: 'folder',
            filePath: filePath === undefined ? `/library/movies/${id}.mkv` : filePath,
            topLevel: true,
            addedAt: 1,
            seenAt: 1,
          },
        ],
      )
      return id
    },
    async watch(userId: string, itemId: string) {
      const row = { userId, itemId, positionMs: 1, durationMs: 1, updatedAt: 1, watched: true }
      await real.db.upsertMany(PROGRESS, ['userId', 'itemId'], [row])
    },
    /** What the household follows, by TMDB id. */
    async followed(): Promise<number[]> {
      return (await follows.listFollowed()).map(({ tmdbId }) => tmdbId).toSorted((a, b) => a - b)
    },
    async sweep(): Promise<void> {
      await service.sweep()
      await service.settled()
      await follows.settled()
    },
    close() {
      service.dispose()
      follows.dispose()
      real.close()
    },
  }
}

export type CollectionWorld = Awaited<ReturnType<typeof collectionWorld>>

/** A collection service for a provider whose spec asks nothing of it. */
export function idleCollections(follows: FollowService): CollectionService {
  const refused = async (): Promise<never> => {
    throw new Error('not used here')
  }
  return new CollectionService({
    follows,
    tmdb: refused,
    seesOf: refused,
    watchedBy: refused,
    logger: recordingLogger(),
    now: () => 1,
  })
}
