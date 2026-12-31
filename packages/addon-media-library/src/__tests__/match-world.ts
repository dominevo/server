/** A library with a film and a series matched to the wrong titles, and a fake film database. */
import type { CapCaller } from '@dominevo/types'
import type { ArrFetch } from '../arr-client.js'
import { LibraryStore } from '../library-store.js'
import { MatchGate } from '../match-gate.js'
import { MatchService } from '../match-service.js'
import type { LookupIds, MetadataProvider, ProviderMatch } from '../metadata.js'
import { scanLibrary, type ScanDeps } from '../scanner.js'
import type { ResolvedSources } from '../settings.js'
import type { TmdbClient } from '../tmdb.js'
import { ARR_SOURCES, arrAnswers, scanRig } from './fixtures.js'
import {
  openRealDb,
  type RealDb,
  type RecordingAudit,
  type RecordingLogger,
  recordingAudit,
  recordingLogger,
} from './helpers.js'

export const ADMIN: CapCaller = { userId: 'admin', isAdmin: true }
export const FILM = 'arr-movies:m:7'
export const SERIES = 'arr-series:s:1'
export const EPISODE = 'arr-series:e:101'

export const SOURCES: ResolvedSources = {
  ...ARR_SOURCES,
  tmdbToken: 'token',
  metadataSteps: ['local', 'arr', 'tmdb', 'tvmaze'],
}

function title(id: number, name: string, certification: string): ProviderMatch {
  return {
    providerId: 'tmdb',
    remoteId: String(id),
    title: name,
    year: 2001,
    overview: `about ${name}`,
    tvdbId: null,
    tmdbId: id,
    imdbId: `tt${id}`,
    poster: `https://img.example.com/${id}.jpg`,
    fanart: null,
    details: {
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
  }
}

export const WRONG_FILM = 77
export const RIGHT_FILM = 500
export const OTHER_FILM = 501
export const RIGHT_SERIES = 900

const FILMS = new Map(
  [
    title(WRONG_FILM, 'Wrong Harbor', 'G'),
    title(RIGHT_FILM, 'Quiet Orchard', 'R'),
    title(OTHER_FILM, 'Paper Lantern', 'PG'),
  ].map((match) => [match.tmdbId, match]),
)
const SHOWS = new Map(
  [title(66, 'Wrong Show', 'TV-G'), title(RIGHT_SERIES, 'Right Series', 'TV-MA')].map((match) => [
    match.tmdbId,
    match,
  ]),
)

export interface Gatekeeper {
  readonly release: () => void
  /** Resolves once the held lookup is asked. */
  readonly asked: Promise<void>
}

export interface Tmdb {
  readonly provider: MetadataProvider
  down: boolean
  /** A database that lists no episode. */
  noEpisodes: boolean
  /** The next lookup of this id waits until released. */
  hold(tmdbId: number): Gatekeeper
}

function fakeTmdb(): Tmdb {
  const holds = new Map<number, { readonly wait: Promise<void>; readonly reached: () => void }>()
  const state: Tmdb = {
    down: false,
    noEpisodes: false,
    hold(tmdbId) {
      let release: () => void = () => undefined
      let reached: () => void = () => undefined
      const wait = new Promise<void>((resolve) => (release = resolve))
      const asked = new Promise<void>((resolve) => (reached = resolve))
      holds.set(tmdbId, { wait, reached })
      return { release, asked }
    },
    provider: {
      id: 'tmdb',
      kinds: ['movie', 'series'],
      providesDetails: true,
      lookupBy: ['tmdbId', 'imdbId', 'tvdbId'],
      identify: async () => null,
      lookup: async (kind, ids: LookupIds) => {
        const byOther = ids.imdbId === 'tt77' ? WRONG_FILM : ids.tvdbId === 11 ? 66 : null
        const id = ids.tmdbId ?? byOther
        if (id === null) return null
        const held = holds.get(id)
        if (held !== undefined) {
          holds.delete(id)
          held.reached()
          await held.wait
        }
        if (state.down) throw new Error('HTTP 503')
        return (kind === 'movie' ? FILMS : SHOWS).get(id) ?? null
      },
      episodes: async (match) =>
        state.noEpisodes
          ? []
          : [
              {
                season: 1,
                episode: 1,
                title: `${match.title}: opening`,
                overview: `first of ${match.title}`,
                still: `https://img.example.com/${match.remoteId}-e1.jpg`,
              },
            ],
    },
  }
  return state
}

/** The film as the library manager lists it under number 7. */
export interface ManagerFilm {
  readonly id: number
  readonly title: string
  readonly year: number
  readonly tmdbId?: number
}

export const HARBOR: ManagerFilm = { id: 7, title: 'Wrong Harbor', year: 2019, tmdbId: WRONG_FILM }
export const OTHER_ROW: ManagerFilm = { id: 8, title: 'Delta', year: 2018 }

export interface World {
  /** What the manager lists now. */
  films: readonly ManagerFilm[]
  /** Added to the clock of the library, ms. */
  later: number
  /** The hub stops and starts again: a new gate and new scan deps over the same store. */
  restart(): void
  readonly real: RealDb
  readonly store: LibraryStore
  readonly logger: RecordingLogger
  readonly audit: RecordingAudit
  readonly tmdb: Tmdb
  /** Every id a second provider, which knows only the wrong titles, was asked for. */
  readonly secondAsked: LookupIds[]
  readonly followed: Set<number>
  readonly searches: { path: string; query: Readonly<Record<string, string>> }[]
  search: () => Promise<unknown>
  arrDown: boolean
  sources: ResolvedSources
  scan(): Promise<void>
  /** A service as a freshly started addon builds it. */
  service(): MatchService
  readonly scanDeps: ScanDeps
  close(): void
}

export async function openWorld(disk: Partial<ScanDeps> = {}): Promise<World> {
  const real = await openRealDb()
  const logger = recordingLogger()
  const store = new LibraryStore(real.db, logger)
  await store.init()
  const tmdb = fakeTmdb()
  const audit = recordingAudit()
  const secondAsked: LookupIds[] = []
  const second: MetadataProvider = {
    id: 'tvmaze',
    kinds: ['movie', 'series'],
    identify: async (_kind, name) => {
      secondAsked.push({ tvdbId: null, tmdbId: null, imdbId: `title:${name}` })
      return title(66, 'Wrong Show', 'TV-G')
    },
    lookup: async (_kind, ids) => {
      secondAsked.push(ids)
      return ids.tvdbId === 11 || ids.imdbId === 'tt77'
        ? {
            ...title(66, 'Wrong Show', 'TV-G'),
            providerId: 'tvmaze',
            fanart: 'https://x/wrong.jpg',
          }
        : null
    },
    episodes: async () => [],
  }
  const state = { arrDown: false, sources: SOURCES, films: [HARBOR], later: 0 }
  const answers = (films: readonly ManagerFilm[]): ArrFetch =>
    arrAnswers({
      movies: films.map((film) => ({
        ...film,
        ...(film.tmdbId === WRONG_FILM ? { imdbId: 'tt77' } : {}),
        added: '2024-03-01T00:00:00Z',
        images: [{ coverType: 'poster', url: `/MediaCover/${film.id}/poster.jpg` }],
        movieFile: { path: '/movies/Gamma (2019)/gamma.mkv' },
      })),
    })
  const arrFetch: ArrFetch = async (url, key) => {
    if (state.arrDown) throw new Error('arr is down')
    return answers(state.films)(url, key)
  }
  const rig = scanRig(real.db, logger, arrFetch).deps
  const boot = () => {
    const gate = new MatchGate()
    const scanDeps: ScanDeps = {
      ...rig,
      now: () => rig.now() + state.later,
      createTmdb: () => tmdb.provider,
      providers: [second],
      audit,
      matchGate: gate,
      ...disk,
    }
    return { gate, scanDeps }
  }
  let running = boot()
  const followed = new Set<number>()
  const searches: World['searches'] = []
  const client: TmdbClient = {
    language: 'en',
    call: async (path, query = {}) => {
      searches.push({ path, query })
      return world.search()
    },
    withLanguage: () => client,
  }
  const world: World = {
    real,
    store,
    logger,
    audit,
    tmdb,
    secondAsked,
    followed,
    searches,
    get scanDeps() {
      return running.scanDeps
    },
    get films() {
      return state.films
    },
    set films(value) {
      state.films = [...value]
    },
    get later() {
      return state.later
    },
    set later(value) {
      state.later = value
    },
    restart: () => {
      running = boot()
    },
    search: async () => ({ results: [] }),
    get arrDown() {
      return state.arrDown
    },
    set arrDown(value) {
      state.arrDown = value
    },
    get sources() {
      return state.sources
    },
    set sources(value) {
      state.sources = value
    },
    scan: async () => {
      await scanLibrary(running.scanDeps, state.sources)
    },
    service: () =>
      new MatchService({
        scan: running.scanDeps,
        gate: running.gate,
        sources: async () => state.sources,
        store,
        follows: {
          followsTitle: async (_kind, tmdbId) => followed.has(tmdbId),
          seenHits: async (_kind, hits) => [...hits],
        },
        tmdb: async () => (state.sources.tmdbToken ? tmdb.provider : null),
        tmdbClient: async () => (state.sources.tmdbToken ? client : null),
        audit,
      }),
    close: () => real.close(),
  }
  return world
}
