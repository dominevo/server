import { realpathSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type {
  MediaAnnouncedSeason,
  Followed,
  FollowCalendarItem,
  FollowDestination,
  MovieDestination,
  MovieLookupHit,
  SeriesSearchHit,
  FollowedMovie,
  FollowedSeries,
  IScopedLogger,
  RescanPathResult,
  Wanted,
  FollowEpisode,
  MediaAbsentEpisode,
  MediaAbsentEpisodes,
} from '@dominevo/types'
import { ABSENT_EPISODES_MAX } from '@dominevo/types'
import { CollectionStore, stoppedWrite } from './collection-store.js'
import { posterPathOf } from './library-store.js'
import {
  type AnnouncedSeason,
  keptAnnounced,
  type SeasonsRead,
  standing,
  stillHeld,
} from './announced-seasons.js'
import { LaneQueue, type BacklogGate } from './analysis-lanes.js'
import type { AuditWriter } from './audit-ledger.js'
import { addDays, dayOf } from './calendar-day.js'
import { parseRows, queryAll, queryAllIn, type DbData, type DbWrite, type LibraryDb } from './db.js'
import { countsFrom, homeLearned } from './home-learned.js'
import type {
  MetadataProvider,
  MovieDates,
  ProviderEpisode,
  ProviderMatch,
  ProviderSeason,
} from './metadata.js'
import { MovieFactsStore, type MovieFactsById } from './movie-facts.js'
import type { AppearedFile } from './scanner.js'
import { tmdbImage, tmdbYearOf, type TmdbClient } from './tmdb.js'
import { z } from 'zod'
import { episodeRangeOf, foldTitle } from './naming.js'
import {
  FOLLOWED,
  FOLLOWED_EPISODES,
  FollowedEpisodeRowSchema,
  FollowedRowSchema,
  ITEMS,
  ItemRowSchema,
  type FollowedEpisodeRow,
  type FollowedRow,
  type ItemRow,
  type MovieFactsRow,
} from './rows.js'
import { seasonOfFolder, seriesDirOf } from './sidecars.js'

/** A followed series' catalog is fetched again once it is this old. */
export const FOLLOW_REFRESH_MS = 24 * 60 * 60 * 1000
/** How often the sweep looks for a stale catalog; the fetch itself waits for the backlog gate. */
export const FOLLOW_SWEEP_MS = 60 * 60 * 1000

export type FollowErrorCode =
  | 'not-a-series'
  | 'no-tmdb-id'
  | 'tmdb-not-configured'
  | 'tmdb-not-found'
  | 'tvdb-not-found'
  | 'unknown-follow'
  | 'no-series-root'
  | 'no-movie-root'
  | 'not-followed'
  | 'tmdb-unavailable'
  | 'collection-not-found'
  | 'path-outside-library'

/** A refusal with a code-prefixed message, like the other cap errors of this addon. */
export class FollowError extends Error {
  constructor(
    readonly code: FollowErrorCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`)
    this.name = 'FollowError'
  }
}

export interface FollowDeps {
  readonly db: LibraryDb
  readonly logger: IScopedLogger
  readonly now: () => number
  /** The TMDB provider, `null` while no token is configured. */
  readonly tmdb: () => Promise<MetadataProvider | null>
  /** The sources that can number a series another way than TMDB; asked only when the library does. */
  readonly otherNumberings?: () => Promise<readonly MetadataProvider[]>
  /** The folders a NEW series folder may be made in, the first is used. */
  readonly seriesRoots: () => Promise<readonly string[]>
  /** The folders a NEW movie folder may be made in, the first is used. */
  readonly movieRoots: () => Promise<readonly string[]>
  /** The paced TMDB caller for title searches, `null` while no token is configured. */
  readonly tmdbClient: () => Promise<TmdbClient | null>
  /** Every folder the library reads. */
  readonly libraryRoots: () => Promise<readonly string[]>
  /** Start the whole-library scan; `false` when one already runs. */
  readonly rescan: () => boolean
  /** The analysis gate: the daily refresh is backlog work and waits for it. */
  readonly gate?: BacklogGate
  /** The audit record: every sweep writes one row, even when nothing was due. */
  readonly audit?: AuditWriter
}

export interface FollowInput {
  readonly seriesId?: string
  readonly tmdbId?: number
  readonly tvdbId?: number
  readonly fromSeason?: number
}

/** The rating of a movie by the metadata source. */
export type TitleRating = Pick<MovieFactsRow, 'certification' | 'certificationCountry'>

/**
 * Every copy of a title the library holds, and what it is rated: `undefined` while that was not read,
 * `null` for a series, whose rating is not asked for.
 */
export type HeldTitle = readonly [
  copies: readonly ItemRow[],
  rating: TitleRating | null | undefined,
]

/**
 * Whether the person who asks may see a title, from every copy of it the library holds; from its rating
 * when it holds none. Absent for a call that is nobody's.
 */
export type SeesTitle = (...held: HeldTitle) => boolean

/** The most movies a title search answers. */
export const MOVIE_LOOKUP_LIMIT = 20

export const MovieSearchAnswerSchema = z.object({
  results: z.array(
    z.object({
      id: z.number().int().positive(),
      title: z.string().nullish(),
      release_date: z.string().nullish(),
      overview: z.string().nullish(),
      poster_path: z.string().nullish(),
    }),
  ),
})

export const SeriesSearchAnswerSchema = z.object({
  results: z.array(
    z.object({
      id: z.number().int().positive(),
      name: z.string().nullish(),
      first_air_date: z.string().nullish(),
      overview: z.string().nullish(),
      poster_path: z.string().nullish(),
    }),
  ),
})

const TMDB_KEY_PREFIX = 'tmdb:'
const TMDB_MOVIE_KEY_PREFIX = 'tmdb-movie:'

const episodeKey = (season: number, episode: number): string => `${season}x${episode}`

/** A title as a folder name: what a file system refuses is dropped, runs of spaces collapse. */
function folderNameOf(
  title: string,
  year: number | null,
  tmdbId: number,
  fallback = 'Series',
): string {
  const clean = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\.+$/, '')
    .trim()
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(clean.split('.')[0] ?? '')
  const name = clean === '' ? `${fallback} ${tmdbId}` : reserved ? `${clean}_` : clean
  return year === null ? name : `${name} (${year})`
}

/** `Season 04`, or the number of an existing folder name replaced in its own width (`S01` → `S03`, `Stagione 2` → `Stagione 3`). */
function seasonFolderName(season: number, like: string | null): string {
  if (like === null) return `Season ${String(season).padStart(2, '0')}`
  return like.replace(/\d+/, (digits) => String(season).padStart(digits.length, '0'))
}

/** The library items a set of titles may be, read once for a whole list. */
interface LibraryTitles {
  /** The series items some follows are kept under. */
  readonly seriesById: ReadonlyMap<string, ItemRow>
  /** The top-level items of each TMDB id, of any kind, by item id. */
  readonly byTmdb: ReadonlyMap<number, readonly ItemRow[]>
  /** What the metadata source says of each movie. */
  readonly facts: MovieFactsById
}

/** A movie to follow without asking for its name. */
export interface NewMovieFollow {
  readonly tmdbId: number
  readonly title: string
  readonly year: number | null
  readonly posterUrl: string | null
}

/** The followed movies, for writes that have to go together. */
export interface MovieFollows {
  /** The TMDB ids that are followed. */
  readonly followed: () => Promise<ReadonlySet<number>>
  /**
   * Follows movies that are not, with `beside` in the same transaction. The dates of one that was read are
   * taken from there; the others are asked for.
   */
  readonly add: (movies: readonly NewMovieFollow[], beside: readonly DbWrite[]) => Promise<void>
  /** Unfollows movies, with `beside` in the same transaction. The household did not stop them. */
  readonly remove: (tmdbIds: readonly number[], beside: readonly DbWrite[]) => Promise<void>
}

interface LibraryEpisode {
  readonly season: number
  readonly episode: number
  readonly filePath: string | null
}

/** What names a followed title, whether it is still followed or not. */
export interface TitleRef {
  readonly kind: 'series' | 'movie'
  readonly tmdbId: number
  readonly followId: string
}

/** The first and the last day asked for, both included. */
export interface DayRange {
  readonly from: string
  readonly to: string
}

/** One entry of the calendar, with the title it is about. */
export interface FollowRelease {
  readonly entry: FollowCalendarItem
  readonly title: TitleRef
  /** The library's own item of the title; `null` when the library does not hold it. */
  readonly libraryItemId: string | null
  /** From which day it is waited for: that of the release, or later when its date was learned late. */
  readonly waitedFrom: string
}

/** What is missing is asked by the day from which `afterDays` are counted. */
export interface MissingRange extends DayRange {
  readonly afterDays: number
}

/** One dated thing of a title: an episode, or a date of a movie (`season` and `episode` are `null`). */
export interface DatedPart {
  readonly season: number | null
  readonly episode: number | null
  readonly date: string | null
  /** A movie: the day it is in cinemas, not the day it is out. */
  readonly isCinema?: boolean
}

/** A followed title and when its dates were last answered. */
export interface DatedFollow {
  readonly title: TitleRef
  readonly followedAt: number
  /** `null`: they were never read. */
  readonly checkedAt: number | null
  /** The announced seasons of a series; `null`: never read, or a movie. */
  readonly announced: ReadonlyArray<Pick<AnnouncedSeason, 'season' | 'date'>> | null
  /** The announced seasons are numbered another way than {@link parts}: the two never mix. */
  readonly numberedElsewhere?: boolean
  /** Its dates, the specials left out. */
  readonly parts: () => Promise<readonly DatedPart[]>
}

/** A followed title as a person may see it. */
export interface FollowedTitle {
  readonly title: TitleRef
  readonly name: string
  /** The first season wanted; 1 for a movie. */
  readonly fromSeason: number
  readonly libraryItemId: string | null
}

/** The follow list and its dates as they were at one moment. */
export interface HeldCalendar {
  /** The followed titles among what `sees` lets through. */
  readonly titles: (sees?: SeesTitle) => readonly FollowedTitle[]
  /** What airs or comes out on the days of `range` among what `sees` lets through, soonest first. */
  readonly releases: (range: DayRange, sees?: SeesTitle) => Promise<readonly FollowRelease[]>
  /**
   * Those of {@link releases} that no copy in the library has a file for, without the movies that are in
   * cinemas: they are not out. A series the library numbers another way is left out: what it lacks is not
   * known. The days are those of `waitedFrom`.
   */
  readonly missing: (range: MissingRange, sees?: SeesTitle) => Promise<readonly FollowRelease[]>
}

/** A file whose number the catalog does not have: the library numbers this series another way. */
/** The last season the library holds a file of; 0: none. */
function lastHeldSeason(held: readonly LibraryEpisode[]): number {
  return Math.max(0, ...held.flatMap(({ filePath, season }) => (filePath === null ? [] : [season])))
}

function strayIn(
  held: readonly LibraryEpisode[],
  known: ReadonlySet<string>,
): LibraryEpisode | undefined {
  return held.find(
    ({ filePath, season, episode }) =>
      filePath !== null && season >= 1 && !known.has(episodeKey(season, episode)),
  )
}

/** What finds the library items of a title. */
type TitleRow = Pick<FollowedRow, 'id' | 'tmdbId' | 'kind'>

/** The series a follow is about to be made for. */
interface FollowTarget {
  readonly id: string
  readonly tmdbId: number
  readonly title: string
  readonly year: number | null
  /** The TMDB poster, when resolving asked TMDB. */
  readonly poster: string | null
}

/** The series or movie a new file belongs to, when it is followed. */
export interface FollowedSubject {
  readonly followed: true
  readonly kind: 'series' | 'movie'
  /** The library series id, or the movie item id. */
  readonly itemId: string
  /** The TMDB id of the follow itself: the same after an unfollow and a new follow. */
  readonly tmdbId: number
  readonly title: string
  readonly year: number | null
}

export interface NotFollowed {
  readonly followed: false
  readonly reason: 'movie-not-followed' | 'series-not-followed' | 'series-unknown'
}

/**
 * The series the household follows and the episodes they still lack. The library is the source of truth
 * for what is on disk; TMDB is the source for what has aired; this holds the follow list and a catalog of
 * aired episodes per followed series, refreshed on follow and once a day through the backlog lane.
 */
export class FollowService {
  private chain: Promise<void> = Promise.resolve()
  private timer: NodeJS.Timeout | null = null
  /** The movies whose dates could not be read, and when that was tried last. */
  private readonly moviesNotRead = new Map<string, number>()
  private readonly lanes: LaneQueue<string>
  readonly facts: MovieFactsStore
  readonly collections: CollectionStore

  constructor(private readonly deps: FollowDeps) {
    this.facts = new MovieFactsStore(deps.db, deps.logger)
    this.collections = new CollectionStore(deps.db, deps.logger)
    this.lanes = new LaneQueue<string>({
      keyOf: (followId) => followId,
      run: async (followId) => {
        await this.refresh(followId)
      },
      onError: (followId, error) =>
        deps.logger.warn('catalog refresh crashed: the previous catalog is kept', {
          tags: { seriesId: followId },
          meta: { error: String(error) },
        }),
      gate: deps.gate,
      logger: deps.logger,
    })
  }

  // ── the daily refresh ────────────────────────────────────────────────

  /** Arm the hourly look for stale catalogs, and take one now. */
  start(): void {
    this.stop()
    this.timer = setInterval(() => void this.sweepSafely(), FOLLOW_SWEEP_MS)
    this.timer.unref()
    void this.sweepSafely()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  dispose(): void {
    this.stop()
    this.lanes.dispose()
  }

  /** Resolves when no refresh runs and none can start now (a parked backlog counts as settled). */
  settled(): Promise<void> {
    return this.lanes.settled()
  }

  /** Queue every followed series whose catalog is a day old (or was never fetched) on the BACKLOG lane. */
  async sweep(): Promise<void> {
    const now = this.deps.now()
    const follows = await this.followRows()
    const latest = new Map<string, number>()
    for (const row of await this.catalogRows())
      latest.set(row.followId, Math.max(latest.get(row.followId) ?? 0, row.refreshedAt))
    let queued = 0
    for (const follow of follows) {
      // A series with no episode yet has no row to read a date from: the follow keeps when it was checked.
      const last = isMovie(follow)
        ? (follow.datesCheckedAt ?? null)
        : Math.max(follow.catalogCheckedAt ?? 0, latest.get(follow.id) ?? 0)
      if (last === null || now - last >= FOLLOW_REFRESH_MS) {
        if (last === null && isMovie(follow) && !this.isAskedAgain(follow, now)) continue
        // One small call, and until it answers the movie is in no list: it does not wait for the night.
        this.lanes.add(follow.id, last === null && isMovie(follow) ? 'urgent' : 'backlog')
        queued += 1
      }
    }
    void this.deps.audit?.record({
      action: 'follow-sweep',
      outcome: 'ok',
      detail: { followed: follows.length, queued },
    })
  }

  private async sweepSafely(): Promise<void> {
    try {
      await this.sweep()
    } catch (error) {
      void this.deps.audit?.record({
        action: 'follow-sweep',
        outcome: 'failed',
        reason: error instanceof Error ? error.message : String(error),
      })
      this.deps.logger.warn('followed-series sweep failed: tried again next hour', {
        meta: { error: String(error) },
      })
    }
  }

  /**
   * Fetch the aired-episode catalog of one followed series and replace the stored one. A fetch that fails,
   * or answers an empty list where a catalog is held, changes nothing and is logged. `true` when replaced.
   */
  refresh(followId: string): Promise<boolean> {
    return this.locked(() => this.refreshNow(followId))
  }

  private async refreshNow(followId: string): Promise<boolean> {
    const tags = { seriesId: followId }
    const [follow] = (await this.followRows()).filter((row) => row.id === followId)
    if (follow === undefined) return false
    const tmdb = await this.deps.tmdb()
    if (isMovie(follow)) return this.refreshMovieNow(await this.askedFirst(follow), tmdb)
    if (tmdb === null) {
      this.deps.logger.warn('catalog refresh skipped: TMDB is not configured', {
        tags,
      })
      return false
    }
    let listed
    try {
      listed = await tmdb.episodes(matchOf(follow))
    } catch (error) {
      this.deps.logger.warn('catalog refresh failed: the previous catalog is kept', {
        tags,
        meta: {
          error: error instanceof Error ? error.message : String(error),
        },
      })
      return false
    }
    const previous = await this.catalogRows(followId)
    if (listed.length === 0 && previous.length > 0) {
      this.deps.logger.warn(
        'catalog refresh answered an empty catalog where one is held: the previous catalog is kept',
        { tags, meta: { held: previous.length } },
      )
      return false
    }
    const refreshedAt = this.deps.now()
    const fresh = new Map<string, FollowedEpisodeRow>()
    for (const entry of listed)
      fresh.set(episodeKey(entry.season, entry.episode), {
        followId,
        season: entry.season,
        episode: entry.episode,
        title: entry.title,
        airDate: entry.airDate ?? null,
        refreshedAt,
      })
    await this.deps.db.upsertMany(
      FOLLOWED_EPISODES,
      ['followId', 'season', 'episode'],
      [...fresh.values()],
    )
    for (const row of previous)
      if (!fresh.has(episodeKey(row.season, row.episode)))
        await this.deps.db.deleteWhere(FOLLOWED_EPISODES, {
          where: { followId, season: row.season, episode: row.episode },
        })
    // Kept on the follow, not only on its episodes: a series with none yet was checked all the same.
    const { seasons, ...outlook } = await this.outlookOf(follow, tmdb)
    const kept = await this.announcedNow(follow, tmdb.id, listed, seasons, refreshedAt)
    await this.deps.db.upsertMany(
      FOLLOWED,
      ['id'],
      [{ ...follow, ...outlook, ...kept, catalogCheckedAt: refreshedAt }],
    )
    return true
  }

  /** Whether more may come of a series, and its poster. What is not answered keeps what is held. */
  private async outlookOf(
    follow: FollowedRow,
    tmdb: MetadataProvider,
  ): Promise<
    Pick<FollowedRow, 'ended' | 'posterUrl'> & {
      readonly seasons?: readonly ProviderSeason[]
    }
  > {
    const held = { ended: follow.ended ?? null, posterUrl: follow.posterUrl ?? null }
    if (tmdb.seriesOutlook === undefined) return held
    try {
      const { ended, poster, seasons } = await tmdb.seriesOutlook(matchOf(follow))
      return {
        ended: ended ?? held.ended,
        posterUrl: poster ?? held.posterUrl,
        ...(seasons === undefined ? {} : { seasons }),
      }
    } catch (error) {
      this.deps.logger.warn('series status not read: the held one is kept', {
        tags: { seriesId: follow.id },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return held
    }
  }

  /**
   * The announced seasons to keep: from TMDB while the library numbers the series as it does, else
   * from another source that does. What could not be read keeps what is held.
   */
  private async announcedNow(
    follow: FollowedRow,
    catalogueId: string,
    listed: readonly ProviderEpisode[],
    seasons: readonly ProviderSeason[] | undefined,
    at: number,
  ): Promise<Pick<FollowedRow, 'announced' | 'numberedElsewhere'>> {
    const held = follow.announced ?? null
    const { copies, episodes } = await this.libraryCopies(follow)
    const known = new Set(listed.map((entry) => episodeKey(entry.season, entry.episode)))
    const numberedElsewhere = strayIn(episodes, known) !== undefined
    let read: SeasonsRead | null = null
    if (numberedElsewhere) {
      const other = await this.otherListing(follow, copies, episodes)
      read = other === null ? null : { ...other, numberedElsewhere }
    } else if (seasons !== undefined) {
      const dated = listed.map(({ season, episode, airDate }) => ({
        season,
        episode,
        airDate: airDate ?? null,
      }))
      read = { listing: { seasons, episodes: dated }, source: catalogueId, numberedElsewhere }
    }
    const today = dayOf(this.deps.now())
    if (read === null)
      return { announced: stillHeld(held, numberedElsewhere, today), numberedElsewhere }
    const lastHeld = lastHeldSeason(episodes)
    const announced = keptAnnounced(read, held, { today, at, lastHeld })
    return { announced, numberedElsewhere }
  }

  /**
   * The first other source that lists every file of the library; `null`: none does, or one could not
   * be asked. Neither is an answer about a season.
   */
  private async otherListing(
    follow: FollowedRow,
    copies: readonly ItemRow[],
    episodes: readonly LibraryEpisode[],
  ): Promise<Pick<SeasonsRead, 'listing' | 'source'> | null> {
    const ids = {
      tmdbId: follow.tmdbId,
      tvdbId: copies.find((row) => row.tvdbId !== null)?.tvdbId ?? null,
      imdbId: copies.find((row) => row.imdbId !== null)?.imdbId ?? null,
    }
    for (const source of (await this.deps.otherNumberings?.()) ?? []) {
      if (source.lookup === undefined || source.numbering === undefined) continue
      try {
        const match = await source.lookup('series', ids)
        if (match === null) continue
        const listing = await source.numbering(match)
        const known = listing.episodes.map((entry) => episodeKey(entry.season, entry.episode))
        if (strayIn(episodes, new Set(known)) === undefined) return { listing, source: source.id }
      } catch (error) {
        this.deps.logger.warn('seasons not read from a second source: the held ones are kept', {
          tags: { seriesId: follow.id },
          meta: {
            source: source.id,
            error: error instanceof Error ? error.message : String(error),
          },
        })
      }
    }
    return null
  }

  /** Every library series a followed one is, and the episodes they hold. */
  private async libraryCopies(
    follow: FollowedRow,
  ): Promise<{ readonly copies: readonly ItemRow[]; readonly episodes: LibraryEpisode[] }> {
    const own = await this.seriesItem(follow.id)
    const twins = (await this.itemRows({ tmdbId: follow.tmdbId })).filter(
      (row) => row.kind === 'series' && row.id !== own?.id,
    )
    const copies = own === undefined ? twins : [own, ...twins]
    const episodes: LibraryEpisode[] = []
    for (const copy of copies) episodes.push(...(await this.libraryEpisodes(copy)))
    return { copies, episodes }
  }

  /**
   * Fetch the dates of one followed movie. A fetch that fails, or a provider that cannot answer,
   * changes nothing and is logged once until it works again; a `null` answer is kept as "no date yet" and asked again tomorrow.
   */
  private async refreshMovieNow(
    follow: FollowedRow,
    tmdb: MetadataProvider | null,
  ): Promise<boolean> {
    if (tmdb === null) return this.movieNotRead(follow, 'TMDB is not configured')
    if (tmdb.movieDates === undefined) {
      return this.movieNotRead(follow, 'the provider knows no release dates')
    }
    let dates: MovieDates
    try {
      dates = await tmdb.movieDates(matchOf(follow))
    } catch (error) {
      return this.movieNotRead(follow, error instanceof Error ? error.message : String(error))
    }
    this.moviesNotRead.delete(follow.id)
    const at = this.deps.now()
    await this.facts.keep(follow.tmdbId, dates, at)
    const { homeDate, cinemaDate } = dates
    const learned = homeLearned(follow, homeDate, at)
    await this.deps.db.upsertMany(
      FOLLOWED,
      ['id'],
      [{ ...follow, homeDate, cinemaDate, ...learned, datesCheckedAt: at }],
    )
    return true
  }

  /** Said once per movie until it is read again: a movie the provider lost would say it every time. */
  private movieNotRead(follow: FollowedRow, error: string): false {
    if (!this.moviesNotRead.has(follow.id)) {
      this.deps.logger.warn('movie refresh failed: the held dates are kept', {
        tags: { seriesId: follow.id },
        meta: { error },
      })
    }
    this.moviesNotRead.set(follow.id, this.deps.now())
    return false
  }

  /** A movie that was never read is asked for every hour on the first day, and then once a day. */
  private isAskedAgain({ id, homeAskedAt }: FollowedRow, now: number): boolean {
    const failed = this.moviesNotRead.get(id)
    if (failed === undefined || now - failed >= FOLLOW_REFRESH_MS) return true
    return now - (homeAskedAt ?? now) < FOLLOW_REFRESH_MS
  }

  /** The row with when it was first asked for; it is kept also when no answer comes. */
  private async askedFirst(follow: FollowedRow): Promise<FollowedRow> {
    const isKnown =
      (follow.datesCheckedAt ?? null) !== null || (follow.homeAskedAt ?? null) !== null
    if (isKnown) return follow
    const row = { ...follow, homeAskedAt: this.deps.now() }
    await this.deps.db.upsertMany(FOLLOWED, ['id'], [row])
    return row
  }

  // ── follow / unfollow ────────────────────────────────────────────────

  /**
   * Follow one movie by TMDB id (idempotent: the same movie is followed once and keeps its first follow),
   * and fetch its dates now. One that a collection had followed is somebody's own from here on.
   */
  followMovie(input: { readonly tmdbId: number }): Promise<FollowedMovie> {
    return this.locked(async () => {
      const id = movieFollowId(input.tmdbId)
      const held = (await this.movieRows()).find((row) => row.id === id)
      const marks = await this.collections.followedWrites(input.tmdbId)
      if (held !== undefined) await this.deps.db.transact(marks)
      else {
        const tmdb = await this.deps.tmdb()
        if (tmdb === null) throw new FollowError('tmdb-not-configured', 'set the TMDB token first')
        const match = await tmdb.lookup?.('movie', {
          tmdbId: input.tmdbId,
          tvdbId: null,
          imdbId: null,
        })
        if (match === null || match === undefined)
          throw new FollowError('tmdb-not-found', `TMDB knows no movie ${input.tmdbId}`)
        const { title, year, poster: posterUrl } = match
        const row = movieRowOf({ tmdbId: input.tmdbId, title, year, posterUrl }, this.deps.now())
        await this.deps.db.transact([followsWrite([row]), ...marks])
        await this.refreshNow(id)
      }
      const kept = (await this.movieRows()).filter((row) => row.id === id)
      const [entry] = movieEntries(kept, await this.titlesOf(kept))
      if (entry === undefined)
        throw new Error('a followed movie vanished while it was being followed')
      return entry
    })
  }

  /** Follow one series (idempotent: the same TMDB series is followed once), and fetch its catalog now. */
  follow(input: FollowInput): Promise<FollowedSeries> {
    return this.locked(async () => {
      const target = await this.resolveTarget(input)
      const held = (await this.seriesRows()).find((row) => row.tmdbId === target.tmdbId)
      const row: FollowedRow = {
        id: target.id,
        tmdbId: target.tmdbId,
        title: target.title,
        year: target.year,
        fromSeason: input.fromSeason ?? held?.fromSeason ?? 1,
        createdAt: held?.createdAt ?? this.deps.now(),
        kind: 'series',
        // A follow that is re-keyed loses its catalog: it was not checked under the new id yet.
        catalogCheckedAt: held?.id === target.id ? held.catalogCheckedAt : null,
        ended: held?.ended ?? null,
        posterUrl: target.poster ?? held?.posterUrl ?? null,
      }
      // The library id wins over a TMDB key once the series is on disk: re-key, the catalog is fetched again.
      if (held !== undefined && held.id !== row.id) await this.removeNow(held.id)
      await this.deps.db.upsertMany(FOLLOWED, ['id'], [row])
      await this.refreshNow(row.id)
      const kept = (await this.seriesRows()).filter((stored) => stored.id === row.id)
      const [entry] = await this.entriesOf(kept, await this.titlesOf(kept))
      if (entry === undefined)
        throw new Error('a followed series vanished while it was being followed')
      return entry
    })
  }

  /**
   * What a TVDB id resolves to, and whether it is followed already. Read-only: the same resolution as
   * `follow` (so the same refusals), and nothing is written.
   */
  async lookupSeries(input: { readonly tvdbId: number }): Promise<{
    readonly tmdbId: number
    readonly title: string
    readonly year: number | null
    readonly followed: boolean
  }> {
    const target = await this.resolveTarget({ tvdbId: input.tvdbId })
    const held = (await this.seriesRows()).find((row) => row.tmdbId === target.tmdbId)
    return {
      tmdbId: target.tmdbId,
      title: target.title,
      year: target.year,
      followed: held !== undefined,
    }
  }

  unfollow(id: string): Promise<{ readonly removed: boolean }> {
    return this.locked(async () => {
      const movie = (await this.movieRows()).find((row) => row.id === id)
      if (movie === undefined) return { removed: await this.removeNow(id) }
      const isInCollection = await this.isInFollowedCollection(movie)
      await this.deps.db.transact([
        ...unfollowWrites([id]),
        ...(isInCollection ? [stoppedWrite(movie.tmdbId, this.deps.now())] : []),
      ])
      return { removed: true }
    })
  }

  /**
   * Whether a followed collection has this movie now: only then its stop is remembered. A throw when that
   * cannot be read: the movie stays followed, because either answer would decide what is followed later.
   */
  private async isInFollowedCollection({ id, tmdbId }: FollowedRow): Promise<boolean> {
    try {
      return (await this.collections.parts({ tmdbId })).some(({ leftAt }) => leftAt === null)
    } catch (error) {
      this.deps.logger.warn('movie not stopped: the followed collections could not be read', {
        meta: { followId: id, error: String(error) },
      })
      throw error
    }
  }

  /** Several writes of followed movies with no follow, unfollow or refresh between them. */
  exclusive<T>(work: (movies: MovieFollows) => Promise<T>): Promise<T> {
    return this.locked(() =>
      work({
        followed: async () => new Set((await this.movieRows()).map((row) => row.tmdbId)),
        add: (movies, beside) => this.addMovies(movies, beside),
        remove: (tmdbIds, beside) =>
          this.deps.db.transact([...unfollowWrites(tmdbIds.map(movieFollowId)), ...beside]),
      }),
    )
  }

  private async addMovies(
    movies: readonly NewMovieFollow[],
    beside: readonly DbWrite[],
  ): Promise<void> {
    const at = this.deps.now()
    const facts = await this.facts.of(movies.map(({ tmdbId }) => tmdbId))
    const rows = movies.map((movie): FollowedRow => {
      const row = movieRowOf(movie, at)
      const known = facts.get(movie.tmdbId)
      if (known === undefined) return row
      const { homeDate, cinemaDate, checkedAt } = known
      const learned = homeLearned(row, homeDate, at)
      return { ...row, homeDate, cinemaDate, ...learned, datesCheckedAt: checkedAt }
    })
    await this.deps.db.transact([followsWrite(rows), ...beside])
    for (const row of rows) if (row.datesCheckedAt === null) this.lanes.add(row.id, 'urgent')
  }

  /** The follows of these movies, by TMDB id. */
  async moviesOf(tmdbIds: readonly number[]): Promise<ReadonlyMap<number, FollowedRow>> {
    const wanted = new Set(tmdbIds)
    const rows = (await this.movieRows()).filter((row) => wanted.has(row.tmdbId))
    return new Map(rows.map((row) => [row.tmdbId, row]))
  }

  private async removeNow(id: string): Promise<boolean> {
    const removed = await this.deps.db.deleteWhere(FOLLOWED, { where: { id } })
    await this.deps.db.deleteWhere(FOLLOWED_EPISODES, {
      where: { followId: id },
    })
    return removed > 0
  }

  private async resolveTarget(input: FollowInput): Promise<FollowTarget> {
    if (input.seriesId !== undefined) {
      const series = await this.seriesItem(input.seriesId)
      if (series === undefined)
        throw new FollowError('not-a-series', `${input.seriesId} is not a series in the library`)
      if (series.tmdbId === null)
        throw new FollowError('no-tmdb-id', `${series.title} has no TMDB id: match it first`)
      return {
        id: series.id,
        tmdbId: series.tmdbId,
        title: series.title,
        year: series.year,
        poster: null,
      }
    }
    if (input.tvdbId !== undefined) {
      const tmdb = await this.deps.tmdb()
      if (tmdb === null) throw new FollowError('tmdb-not-configured', 'set the TMDB token first')
      const found = await tmdb.lookup?.('series', {
        tmdbId: null,
        tvdbId: input.tvdbId,
        imdbId: null,
      })
      const foundId = found?.tmdbId ?? null
      if (foundId === null)
        throw new FollowError('tvdb-not-found', `TMDB knows no series for TVDB ${input.tvdbId}`)
      return this.targetOfTmdb(foundId)
    }
    if (input.tmdbId === undefined)
      throw new FollowError('not-a-series', 'give a seriesId, a tmdbId or a tvdbId')
    return this.targetOfTmdb(input.tmdbId)
  }

  private async targetOfTmdb(tmdbId: number): Promise<FollowTarget> {
    const onDisk = await this.seriesByTmdb(tmdbId)
    if (onDisk !== undefined)
      return { id: onDisk.id, tmdbId, title: onDisk.title, year: onDisk.year, poster: null }
    const tmdb = await this.deps.tmdb()
    if (tmdb === null) throw new FollowError('tmdb-not-configured', 'set the TMDB token first')
    const match = await tmdb.lookup?.('series', {
      tmdbId,
      tvdbId: null,
      imdbId: null,
    })
    if (match === null || match === undefined)
      throw new FollowError('tmdb-not-found', `TMDB knows no series ${tmdbId}`)
    return {
      id: `${TMDB_KEY_PREFIX}${tmdbId}`,
      tmdbId,
      title: match.title,
      year: match.year,
      poster: match.poster,
    }
  }

  // ── "ready to watch" ─────────────────────────────────────────────────

  /**
   * Whether a file that just appeared belongs to something the household follows: an episode, through its
   * series (by library id, else by TMDB id, as `libraryOf` does), or a movie by its TMDB id. The answer
   * names the subject, or the reason it is not one.
   */
  async followedSubject(file: AppearedFile): Promise<FollowedSubject | NotFollowed> {
    const follows = await this.followRows()
    if (file.kind === 'movie') {
      const follow = follows.find(
        (row) => isMovie(row) && file.tmdbId !== null && row.tmdbId === file.tmdbId,
      )
      return follow === undefined
        ? { followed: false, reason: 'movie-not-followed' }
        : {
            followed: true,
            kind: 'movie',
            itemId: file.id,
            tmdbId: follow.tmdbId,
            title: file.title,
            year: file.year,
          }
    }
    const series = file.parentId === null ? undefined : await this.seriesItem(file.parentId)
    if (series === undefined) return { followed: false, reason: 'series-unknown' }
    const follow = follows.find(
      (row) =>
        !isMovie(row) &&
        (row.id === series.id || (series.tmdbId !== null && row.tmdbId === series.tmdbId)),
    )
    return follow === undefined
      ? { followed: false, reason: 'series-not-followed' }
      : {
          followed: true,
          kind: 'series',
          itemId: series.id,
          tmdbId: follow.tmdbId,
          title: series.title,
          year: series.year,
        }
  }

  // ── reads ────────────────────────────────────────────────────────────

  async listFollowed(sees?: SeesTitle): Promise<Followed[]> {
    const follows = await this.followRows()
    const titles = await this.titlesOf(follows)
    const rows = shownRows(follows, titles, sees).toSorted((a, b) =>
      foldTitle(a.title).localeCompare(foldTitle(b.title)),
    )
    const seriesRows = rows.filter((row) => !isMovie(row))
    const series = new Map((await this.entriesOf(seriesRows, titles)).map((e) => [e.id, e]))
    const movies = new Map(movieEntries(rows.filter(isMovie), titles).map((e) => [e.id, e]))
    return rows.flatMap((row) => {
      const entry = series.get(row.id) ?? movies.get(row.id)
      return entry === undefined ? [] : [entry]
    })
  }

  /**
   * Aired, followed, from `fromSeason`, no file for that series, season and episode; and every followed
   * movie whose home release is today or earlier (its cinema date does not count) and whose TMDB id has no
   * file in the library. The oldest date first.
   */
  async wanted(input: { readonly limit?: number }, sees?: SeesTitle): Promise<Wanted[]> {
    const today = dayOf(this.deps.now())
    const out: Wanted[] = []
    const follows = await this.followRows()
    const titles = await this.titlesOf(follows)
    const shown = shownRows(follows, titles, sees)
    for (const movie of movieEntries(shown.filter(isMovie), titles)) {
      if (movie.releaseDate === null || movie.releaseDate > today || movie.hasFile) continue
      out.push({
        kind: 'movie',
        followId: movie.id,
        tmdbId: movie.tmdbId,
        title: movie.title,
        year: movie.year,
        releaseDate: movie.releaseDate,
      })
    }
    for (const follow of shown.filter((row) => !isMovie(row))) {
      const library = libraryIn(titles, follow)
      const catalog = await this.catalogRows(follow.id)
      const onDisk = this.filedEpisodes(await this.libraryEpisodes(library), catalog)
      const absolutes = absoluteNumbers(catalog)
      for (const row of catalog) {
        if (!isWantedSeason(row, follow) || row.airDate === null || row.airDate > today) continue
        if (onDisk.has(episodeKey(row.season, row.episode))) continue
        out.push({
          kind: 'series',
          followId: follow.id,
          tmdbId: follow.tmdbId,
          seriesTitle: follow.title,
          season: row.season,
          episode: row.episode,
          title: row.title,
          airDate: row.airDate,
          absolute: absolutes.get(episodeKey(row.season, row.episode)) ?? null,
        })
      }
    }
    const ordered = out.toSorted(byDate)
    return input.limit === undefined ? ordered : ordered.slice(0, input.limit)
  }

  /**
   * The whole catalog of one follow (aired or not), with absolute numbers and whether a file is on disk.
   * One hidden from the person who asks is refused like an id nobody follows.
   */
  async followEpisodes(followId: string, sees?: SeesTitle): Promise<FollowEpisode[]> {
    const follow = await this.seriesFollow(followId, sees)
    const catalog = await this.catalogRows(follow.id)
    const onDisk = this.filedEpisodes(
      await this.libraryEpisodes(await this.libraryOf(follow)),
      catalog,
    )
    const absolutes = absoluteNumbers(catalog)
    return catalog
      .filter((row) => row.season >= 1)
      .toSorted((a, b) => a.season - b.season || a.episode - b.episode)
      .map((row) => ({
        season: row.season,
        episode: row.episode,
        absolute: absolutes.get(episodeKey(row.season, row.episode)) ?? null,
        title: row.title,
        airDate: row.airDate,
        hasFile: onDisk.has(episodeKey(row.season, row.episode)),
      }))
  }

  /**
   * What the catalog of a followed series lists and the library holds no file for: aired before today
   * is `missing`, today or later is `upcoming` (it may air tonight), without a date is left out. One
   * season's episodes, and how many each season lacks. `null` means "not known": nobody follows the
   * series, its catalog is not read yet, or the library numbers it another way, where "missing" would
   * name episodes that are on disk under other numbers.
   */
  async absentEpisodes(seriesId: string, season: number): Promise<MediaAbsentEpisodes | null> {
    const series = await this.seriesItem(seriesId)
    if (series === undefined) return null
    const follow = (await this.seriesRows()).find(
      (row) => row.id === series.id || (series.tmdbId !== null && row.tmdbId === series.tmdbId),
    )
    if (follow === undefined) return null
    const catalog = await this.catalogRows(follow.id)
    const announced = await this.announcedAfter(follow)
    // Numbered another way, or nothing listed yet: what is announced is still known.
    const onlyAnnounced = announced.length === 0 ? null : { episodes: [], seasons: [], announced }
    if (catalog.length === 0) return onlyAnnounced
    const known = new Set(catalog.map((row) => episodeKey(row.season, row.episode)))
    const twins = (await this.itemRows({ tmdbId: follow.tmdbId })).filter(
      (row) => row.kind === 'series' && row.id !== series.id,
    )
    const onDisk = new Set<string>()
    for (const copy of [series, ...twins]) {
      const held = await this.libraryEpisodes(copy)
      const stray = strayIn(held, known)
      if (stray !== undefined) {
        this.deps.logger.debug(
          'missing episodes not listed: the library numbers this series another way',
          { tags: { itemId: copy.id, season: stray.season, episode: stray.episode } },
        )
        return onlyAnnounced
      }
      for (const key of this.filedEpisodes(held, catalog)) onDisk.add(key)
    }
    const today = dayOf(this.deps.now())
    const absent = catalog
      .flatMap((row): MediaAbsentEpisode[] =>
        !isWantedSeason(row, follow) ||
        row.airDate === null ||
        onDisk.has(episodeKey(row.season, row.episode))
          ? []
          : [
              {
                seasonNumber: row.season,
                episodeNumber: row.episode,
                title: row.title,
                airDate: row.airDate,
                state: row.airDate < today ? 'missing' : 'upcoming',
              },
            ],
      )
      .toSorted((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber)
    const count = (number: number, state: MediaAbsentEpisode['state']): number =>
      absent.filter((entry) => entry.seasonNumber === number && entry.state === state).length
    const episodes = absent.filter((entry) => entry.seasonNumber === season)
    if (episodes.length > ABSENT_EPISODES_MAX)
      this.deps.logger.warn('the list of missing episodes of a season was cut', {
        tags: { itemId: series.id, season, listed: ABSENT_EPISODES_MAX, held: episodes.length },
      })
    return {
      announced,
      episodes: episodes.slice(0, ABSENT_EPISODES_MAX),
      seasons: [...new Set(absent.map((entry) => entry.seasonNumber))].map((seasonNumber) => ({
        seasonNumber,
        missing: count(seasonNumber, 'missing'),
        upcoming: count(seasonNumber, 'upcoming'),
      })),
    }
  }

  /** The announced seasons that come after every one the library holds a file of. */
  private async announcedAfter(follow: FollowedRow): Promise<MediaAnnouncedSeason[]> {
    const kept = standing(follow.announced ?? [])
    if (kept.length === 0) return []
    const lastHeld = lastHeldSeason((await this.libraryCopies(follow)).episodes)
    return kept
      .filter(({ season }) => season > lastHeld && season >= follow.fromSeason)
      .map(({ season, date, overview, seenAt }) => ({
        seasonNumber: season,
        date,
        overview,
        announcedAt: seenAt,
      }))
  }

  /** What airs after today (or today, when asked) and up to `days` days ahead, soonest first. */
  async calendar(
    input: { readonly days: number; readonly includeToday?: boolean },
    sees?: SeesTitle,
  ): Promise<FollowCalendarItem[]> {
    const today = dayOf(this.deps.now())
    const range = {
      from: input.includeToday === true ? today : addDays(today, 1),
      to: addDays(today, input.days),
    }
    return (await this.releases(range, sees)).map(({ entry }) => entry)
  }

  /** What airs or comes out on the days of `range`, soonest first: the one read of the calendar. */
  async releases(range: DayRange, sees?: SeesTitle): Promise<readonly FollowRelease[]> {
    return (await this.heldCalendar()).releases(range, sees)
  }

  /**
   * The follow list and every date of it, read once and cut for as many people and days as are asked.
   * It is what was held at this moment: ask again for newer dates.
   */
  async heldCalendar(): Promise<HeldCalendar> {
    const follows = await this.followRows()
    const titles = await this.titlesOf(follows)
    const catalogs = new Map<string, FollowedEpisodeRow[]>()
    for (const row of await this.catalogRows()) {
      const held = catalogs.get(row.followId)
      if (held === undefined) catalogs.set(row.followId, [row])
      else held.push(row)
    }
    const onDisk = new Map<string, Promise<ReadonlySet<string>>>()
    const onDiskOf = (follow: FollowedRow): Promise<ReadonlySet<string>> => {
      const read =
        onDisk.get(follow.id) ??
        this.libraryEpisodes(libraryIn(titles, follow)).then((held) =>
          this.filedEpisodes(held, catalogs.get(follow.id) ?? []),
        )
      onDisk.set(follow.id, read)
      return read
    }
    const rowsById = new Map(follows.map((row) => [row.id, row]))
    /** `afterDays`: by the day from which that many are counted; `null`: by the day of the release. */
    const listed = async (
      range: DayRange,
      sees: SeesTitle | undefined,
      afterDays: number | null,
    ): Promise<readonly FollowRelease[]> => {
      const within = (date: string | null): date is string =>
        date !== null && date >= range.from && date <= range.to
      const out: FollowRelease[] = []
      const shown = shownRows(follows, titles, sees)
      for (const movie of movieEntries(shown.filter(isMovie), titles))
        for (const { release, date } of releasesOf(movie)) {
          if (date === null) continue
          const row = rowsById.get(movie.id)
          const waitedFrom =
            afterDays === null || row === undefined ? date : countsFrom(row, date, afterDays)
          if (!within(waitedFrom)) continue
          out.push({
            entry: {
              kind: 'movie',
              followId: movie.id,
              title: movie.title,
              year: movie.year,
              releaseDate: date,
              release,
              hasFile: movie.hasFile,
            },
            title: { kind: 'movie', tmdbId: movie.tmdbId, followId: movie.id },
            libraryItemId: movie.libraryItemId,
            waitedFrom,
          })
        }
      for (const follow of shown.filter((row) => !isMovie(row))) {
        const due = (catalogs.get(follow.id) ?? []).filter(
          (row) => isWantedSeason(row, follow) && within(row.airDate),
        )
        if (due.length === 0) continue
        const filed = await onDiskOf(follow)
        for (const row of due) {
          if (row.airDate === null) continue
          out.push({
            entry: {
              kind: 'series',
              followId: follow.id,
              seriesTitle: follow.title,
              season: row.season,
              episode: row.episode,
              title: row.title,
              airDate: row.airDate,
              hasFile: filed.has(episodeKey(row.season, row.episode)),
            },
            title: { kind: 'series', tmdbId: follow.tmdbId, followId: follow.id },
            libraryItemId: libraryIn(titles, follow)?.id ?? null,
            waitedFrom: row.airDate,
          })
        }
      }
      return out.toSorted((a, b) => byDate(a.entry, b.entry))
    }
    /** The episodes any copy has a file for; `null`: not known. */
    const filedAnywhere = async (follow: FollowedRow): Promise<ReadonlySet<string> | null> => {
      const catalog = catalogs.get(follow.id) ?? []
      const known = new Set(catalog.map((row) => episodeKey(row.season, row.episode)))
      const filed = new Set<string>()
      for (const copy of new Map(copiesOfTitle(titles, follow).map((c) => [c.id, c])).values()) {
        const held = await this.libraryEpisodes(copy)
        if (strayIn(held, known) !== undefined) return null
        for (const key of this.filedEpisodes(held, catalog)) filed.add(key)
      }
      return filed
    }
    return {
      titles: (sees) => {
        const shown = shownRows(follows, titles, sees)
        const movies = new Map(movieEntries(shown.filter(isMovie), titles).map((m) => [m.id, m]))
        return shown.map((row) => ({
          title: titleRefOf(row),
          name: row.title,
          fromSeason: row.fromSeason,
          libraryItemId: isMovie(row)
            ? (movies.get(row.id)?.libraryItemId ?? null)
            : (libraryIn(titles, row)?.id ?? null),
        }))
      },
      releases: (range, sees) => listed(range, sees, null),
      missing: async ({ afterDays, ...range }, sees) => {
        const filed = new Map<string, Promise<ReadonlySet<string> | null>>()
        const out: FollowRelease[] = []
        for (const release of await listed(range, sees, afterDays)) {
          const { entry } = release
          if (entry.hasFile || (entry.kind === 'movie' && entry.release === 'cinema')) continue
          if (entry.kind === 'series') {
            const follow = rowsById.get(entry.followId)
            if (follow === undefined) continue
            const read = filed.get(follow.id) ?? filedAnywhere(follow)
            filed.set(follow.id, read)
            const held = await read
            if (held === null || held.has(episodeKey(entry.season, entry.episode))) continue
          }
          out.push(release)
        }
        return out
      },
    }
  }

  /** The followed titles with the dates TMDB last gave, one more read for the dates of a series. */
  async datedFollows(): Promise<readonly DatedFollow[]> {
    return (await this.followRows()).map((row) => ({
      title: titleRefOf(row),
      followedAt: row.createdAt,
      checkedAt: (isMovie(row) ? row.datesCheckedAt : row.catalogCheckedAt) ?? null,
      announced: isMovie(row)
        ? null
        : row.announced
          ? standing(row.announced).map(({ season, date }) => ({ season, date }))
          : null,
      numberedElsewhere: row.numberedElsewhere === true,
      parts: async () =>
        isMovie(row)
          ? [
              { season: null, episode: null, date: row.homeDate ?? null },
              { season: null, episode: null, date: row.cinemaDate ?? null, isCinema: true },
            ]
          : (await this.catalogRows(row.id)).flatMap(({ season, episode, airDate }) =>
              season < 1 ? [] : [{ season, episode, date: airDate }],
            ),
    }))
  }

  /**
   * What the library holds of each of these titles: what a {@link SeesTitle} judges. Asked of
   * the titles and not of the follows, so one that was unfollowed meanwhile is judged like before.
   */
  async copiesOf(refs: readonly TitleRef[]): Promise<readonly HeldTitle[]> {
    const rows = refs.map(
      ({ kind, tmdbId, followId }): TitleRow => ({ id: followId, tmdbId, kind }),
    )
    const titles = await this.titlesOf(rows)
    return rows.map((row) => heldOf(titles, row))
  }

  /**
   * Where a file of `season` belongs, in this order:
   *  1. the season folder the library already holds files of (the most used one), named as on disk;
   *  2. a sibling of another season folder of the series, in the same naming (`S01` → `S03`);
   *  3. `Season NN` inside the series folder the library already sees (its files sit loose);
   *  4. `<first series root>/<Title (Year)>/Season NN` when no file of the series is known.
   */
  async destination(followId: string, season: number): Promise<FollowDestination> {
    const follow = await this.seriesFollow(followId)
    const files = (await this.libraryEpisodes(await this.libraryOf(follow))).flatMap((entry) =>
      entry.filePath === null ? [] : [{ season: entry.season, path: entry.filePath }],
    )
    const here = files.filter((file) => file.season === season)
    if (here.length > 0) {
      const counts = new Map<string, number>()
      for (const file of here)
        counts.set(dirname(file.path), (counts.get(dirname(file.path)) ?? 0) + 1)
      const [folder] =
        [...counts].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? []
      const first = here[0]
      if (folder !== undefined && first !== undefined)
        return {
          path: folder,
          seriesFolder: seriesDirOf(first.path),
          existing: true,
        }
    }
    const others = files.toSorted((a, b) => a.season - b.season || a.path.localeCompare(b.path))
    const sibling = others.find((file) => seasonOfFolder(basename(dirname(file.path))) !== null)
    const reference = sibling ?? others[0]
    if (reference !== undefined) {
      const seriesFolder = seriesDirOf(reference.path)
      const like = sibling === undefined ? null : basename(dirname(sibling.path))
      return {
        path: join(seriesFolder, seasonFolderName(season, like)),
        seriesFolder,
        existing: false,
      }
    }
    const [root] = await this.deps.seriesRoots()
    if (root === undefined)
      throw new FollowError('no-series-root', 'no series folder is configured to make a new one in')
    const seriesFolder = join(root, folderNameOf(follow.title, follow.year, follow.tmdbId))
    return {
      path: join(seriesFolder, seasonFolderName(season, null)),
      seriesFolder,
      existing: false,
    }
  }

  /**
   * Where a new file of a followed movie belongs: the folder of the library item that already holds its
   * file, else `<first movie root>/<Title (Year)>`.
   */
  async movieDestination(tmdbId: number): Promise<MovieDestination> {
    const follow = (await this.movieRows()).find((row) => row.tmdbId === tmdbId)
    if (follow === undefined)
      throw new FollowError('not-followed', `TMDB movie ${tmdbId} is not followed`)
    const filed = (await this.itemRows({ tmdbId })).find(
      (row) => row.kind === 'movie' && row.topLevel && row.filePath !== null,
    )
    const roots = await this.deps.movieRoots()
    // A file loose in a root has no folder of its own: the new file gets one, like a movie not on disk.
    if (filed?.filePath != null && !roots.includes(dirname(filed.filePath)))
      return { path: dirname(filed.filePath) }
    const [root] = roots
    if (root === undefined)
      throw new FollowError('no-movie-root', 'no movie folder is configured to make a new one in')
    return {
      path: join(root, folderNameOf(follow.title, follow.year, follow.tmdbId, 'Movie')),
    }
  }

  /** TMDB movies matching a title (at most `MOVIE_LOOKUP_LIMIT`), each marked when it is followed. Read-only. */
  async lookupMovies(
    input: { readonly term: string },
    sees?: SeesTitle,
  ): Promise<MovieLookupHit[]> {
    const client = await this.deps.tmdbClient()
    if (client === null) throw new FollowError('tmdb-not-configured', 'set the TMDB token first')
    const parsed = MovieSearchAnswerSchema.safeParse(
      await client.call('/search/movie', { query: input.term, include_adult: 'false' }),
    )
    if (!parsed.success) {
      const reason = parsed.error.issues[0]?.message ?? 'unreadable answer'
      this.deps.logger.warn(`movie search answer unreadable: ${reason}`)
      throw new FollowError(
        'tmdb-unavailable',
        `TMDB answered a movie search unreadably: ${reason}`,
      )
    }
    const answer = parsed.data
    const followed = new Set((await this.movieRows()).map((row) => row.tmdbId))
    const hits = await this.seenHits('movie', answer.results, sees)
    return hits.slice(0, MOVIE_LOOKUP_LIMIT).map((hit) => ({
      tmdbId: hit.id,
      title: hit.title ?? '',
      year: tmdbYearOf(hit.release_date),
      overview: hit.overview?.trim() ? hit.overview.trim() : null,
      posterPath: tmdbImage('w185', hit.poster_path),
      followed: followed.has(hit.id),
    }))
  }

  /** TMDB series matching a title (at most `MOVIE_LOOKUP_LIMIT`), each marked when it is followed. Read-only. */
  async searchSeries(
    input: { readonly term: string },
    sees?: SeesTitle,
  ): Promise<SeriesSearchHit[]> {
    const client = await this.deps.tmdbClient()
    if (client === null) throw new FollowError('tmdb-not-configured', 'set the TMDB token first')
    const parsed = SeriesSearchAnswerSchema.safeParse(
      await client.call('/search/tv', { query: input.term, include_adult: 'false' }),
    )
    if (!parsed.success) {
      const reason = parsed.error.issues[0]?.message ?? 'unreadable answer'
      this.deps.logger.warn(`series search answer unreadable: ${reason}`)
      throw new FollowError(
        'tmdb-unavailable',
        `TMDB answered a series search unreadably: ${reason}`,
      )
    }
    const followed = new Set((await this.seriesRows()).map((row) => row.tmdbId))
    const hits = await this.seenHits('series', parsed.data.results, sees)
    return hits.slice(0, MOVIE_LOOKUP_LIMIT).map((hit) => ({
      tmdbId: hit.id,
      title: hit.name ?? '',
      year: tmdbYearOf(hit.first_air_date),
      overview: hit.overview?.trim() ? hit.overview.trim() : null,
      posterPath: tmdbImage('w185', hit.poster_path),
      followed: followed.has(hit.id),
    }))
  }

  /** Whether the household follows the movie, or the series, TMDB knows by `tmdbId`. */
  async followsTitle(kind: 'movie' | 'series', tmdbId: number): Promise<boolean> {
    const rows = kind === 'movie' ? await this.movieRows() : await this.seriesRows()
    return rows.some((row) => row.tmdbId === tmdbId)
  }

  /** The search hits the person who asks may see. */
  async seenHits<T extends { readonly id: number }>(
    kind: 'movie' | 'series',
    hits: readonly T[],
    sees: SeesTitle | undefined,
  ): Promise<T[]> {
    if (sees === undefined) return [...hits]
    const ids = hits.map((hit) => hit.id)
    const byTmdb = await this.itemsByTmdb(ids)
    const facts = kind === 'movie' ? await this.facts.of(ids) : new Map<number, MovieFactsRow>()
    return hits.filter((hit) => sees(copiesIn(byTmdb, kind, hit.id), facts.get(hit.id)))
  }

  /** The library items of `follows`, in bulk: by TMDB id and by item id. */
  private async titlesOf(follows: readonly TitleRow[]): Promise<LibraryTitles> {
    const byTmdb = await this.itemsByTmdb(follows.map((row) => row.tmdbId))
    const own = this.parseItems(
      await queryAllIn(
        this.deps.db,
        ITEMS,
        'id',
        'id',
        follows.filter((row) => !isMovie(row)).map((row) => row.id),
      ),
    )
    return {
      byTmdb,
      facts: await this.facts.of(follows.filter(isMovie).map((row) => row.tmdbId)),
      seriesById: new Map(own.filter((row) => row.kind === 'series').map((row) => [row.id, row])),
    }
  }

  /** The top-level items of each of `tmdbIds`. */
  private async itemsByTmdb(
    tmdbIds: readonly number[],
  ): Promise<ReadonlyMap<number, readonly ItemRow[]>> {
    // Asked of the store, not filtered here: every episode may carry the TMDB id of its show.
    const rows = this.parseItems(
      await queryAllIn(this.deps.db, ITEMS, 'id', 'tmdbId', tmdbIds, { topLevel: true }),
    )
    const out = new Map<number, ItemRow[]>()
    for (const row of rows) {
      if (row.tmdbId === null) continue
      const held = out.get(row.tmdbId)
      if (held === undefined) out.set(row.tmdbId, [row])
      else held.push(row)
    }
    return out
  }

  /**
   * The scanner reads whole sources and has no per-folder pass (a partial walk would prune the rest), so
   * this checks the path lies in a library folder and starts the whole-library scan.
   */
  async rescanPath(path: string): Promise<RescanPathResult> {
    // Real paths on both sides: a symlink inside a root that points outside is outside.
    const target = realOrResolved(path)
    const inside = (await this.deps.libraryRoots()).some((root) => {
      const base = realOrResolved(root)
      return target === base || target.startsWith(base.endsWith(sep) ? base : `${base}${sep}`)
    })
    if (!inside)
      throw new FollowError('path-outside-library', `${path} is not inside a library folder`)
    return { started: this.deps.rescan(), scope: 'library' }
  }

  // ── plumbing ─────────────────────────────────────────────────────────

  private async entriesOf(
    rows: readonly FollowedRow[],
    titles: LibraryTitles,
  ): Promise<FollowedSeries[]> {
    const today = dayOf(this.deps.now())
    const out: FollowedSeries[] = []
    for (const follow of rows) {
      const library = libraryIn(titles, follow)
      const catalog = await this.catalogRows(follow.id)
      const onDisk = this.filedEpisodes(await this.libraryEpisodes(library), catalog)
      const wanted = catalog.filter((row) => isWantedSeason(row, follow))
      const aired = wanted.filter((row) => row.airDate !== null && row.airDate <= today)
      const next = wanted
        .flatMap((row) => (row.airDate !== null && row.airDate > today ? [row.airDate] : []))
        .toSorted()[0]
      out.push({
        kind: 'series',
        id: follow.id,
        tmdbId: follow.tmdbId,
        title: follow.title,
        year: follow.year,
        fromSeason: follow.fromSeason,
        createdAt: follow.createdAt,
        libraryItemId: library?.id ?? null,
        posterPath: library === undefined ? null : posterPathOf(library, library.filePath !== null),
        onlinePosterUrl: follow.posterUrl ?? null,
        seasonCount: new Set(catalog.flatMap((row) => (row.season >= 1 ? [row.season] : []))).size,
        airedCount: aired.length,
        ended: follow.ended ?? null,
        missingCount: aired.filter((row) => !onDisk.has(episodeKey(row.season, row.episode)))
          .length,
        nextAirDate: next ?? null,
        catalogRefreshedAt:
          catalog.length === 0
            ? (follow.catalogCheckedAt ?? null)
            : Math.max(...catalog.map((row) => row.refreshedAt)),
      })
    }
    return out
  }

  private async seriesFollow(followId: string, sees?: SeesTitle): Promise<FollowedRow> {
    const held = (await this.followRows()).filter((row) => row.id === followId)
    const [follow] = sees === undefined ? held : shownRows(held, await this.titlesOf(held), sees)
    if (follow === undefined) throw new FollowError('unknown-follow', `${followId} is not followed`)
    if (isMovie(follow)) throw new FollowError('not-a-series', `${followId} is a followed movie`)
    return follow
  }

  private async seriesRows(): Promise<FollowedRow[]> {
    return (await this.followRows()).filter((row) => !isMovie(row))
  }

  private async movieRows(): Promise<FollowedRow[]> {
    return (await this.followRows()).filter(isMovie)
  }

  private async followRows(): Promise<FollowedRow[]> {
    return parseRows(FollowedRowSchema, await queryAll(this.deps.db, FOLLOWED, 'id'), (message) =>
      this.deps.logger.warn(`dropped an unreadable ${FOLLOWED} row: ${message}`),
    )
  }

  private async catalogRows(followId?: string): Promise<FollowedEpisodeRow[]> {
    return parseRows(
      FollowedEpisodeRowSchema,
      await queryAll(
        this.deps.db,
        FOLLOWED_EPISODES,
        'followId',
        followId === undefined ? {} : { where: { followId } },
      ),
      (message) =>
        this.deps.logger.warn(`dropped an unreadable ${FOLLOWED_EPISODES} row: ${message}`),
    )
  }

  private async itemRows(where: Record<string, string | number | boolean>): Promise<ItemRow[]> {
    return this.parseItems(await queryAll(this.deps.db, ITEMS, 'id', { where }))
  }

  private parseItems(rows: readonly DbData[]): ItemRow[] {
    return parseRows(ItemRowSchema, rows, (message) =>
      this.deps.logger.warn(`dropped an unreadable ${ITEMS} row: ${message}`),
    )
  }

  private async seriesItem(id: string): Promise<ItemRow | undefined> {
    return (await this.itemRows({ id })).find((row) => row.kind === 'series')
  }

  private async seriesByTmdb(tmdbId: number): Promise<ItemRow | undefined> {
    return (await this.itemRows({ tmdbId })).find((row) => row.kind === 'series' && row.topLevel)
  }

  /** The library series a follow is NOW: by its own id, else by TMDB id (it may have landed after the follow). */
  private async libraryOf(follow: FollowedRow): Promise<ItemRow | undefined> {
    return (await this.seriesItem(follow.id)) ?? (await this.seriesByTmdb(follow.tmdbId))
  }

  private async libraryEpisodes(series: ItemRow | undefined): Promise<LibraryEpisode[]> {
    if (series === undefined) return []
    return (await this.itemRows({ parentId: series.id })).flatMap((row) =>
      row.kind === 'episode' && row.seasonNumber !== null && row.episodeNumber !== null
        ? [
            {
              season: row.seasonNumber,
              episode: row.episodeNumber,
              filePath: row.filePath,
            },
          ]
        : [],
    )
  }

  /**
   * `season x episode` of the catalog rows the library holds a file for. A file is matched by the numbering
   * the library stores, which is TMDB's for a normal library. A file whose own number is NOT in the catalog
   * (a season numbered from 1 under a long-running show, one season split in two) is matched by position
   * instead: its place in its season, or, for a season beyond the catalog's last that
   * completes a catalog season the library holds short, its absolute number (the longest earlier season of
   * the library, summed, plus its number). Season 0 is never translated. A catalog row with no such file is never filed. A
   * multi-episode file (`S01E01E02`, `S01E01-E02`, `S01E01-02`) is stored once, under its first episode,
   * and covers its whole range here.
   */
  private filedEpisodes(
    held: readonly LibraryEpisode[],
    catalog: readonly FollowedEpisodeRow[],
  ): ReadonlySet<string> {
    const out = new Set<string>()
    const filed = held.filter((entry) => entry.filePath !== null)
    const known = new Set(catalog.map((row) => episodeKey(row.season, row.episode)))
    const longest = new Map<number, number>()
    for (const entry of filed) {
      longest.set(entry.season, Math.max(longest.get(entry.season) ?? 0, entry.episode))
      out.add(episodeKey(entry.season, entry.episode))
      const range = episodeRangeOf(basename(entry.filePath ?? ''))
      if (range[0] === entry.episode)
        for (const episode of range) out.add(episodeKey(entry.season, episode))
    }
    const absolutes = absoluteNumbers(catalog)
    const byAbsolute = new Map<number, string>()
    for (const row of catalog) {
      const absolute = absolutes.get(episodeKey(row.season, row.episode))
      if (absolute !== undefined) byAbsolute.set(absolute, episodeKey(row.season, row.episode))
    }
    const inSeason = (season: number): readonly FollowedEpisodeRow[] =>
      catalog.filter((row) => row.season === season).toSorted((a, b) => a.episode - b.episode)
    const lastSeason = Math.max(0, ...catalog.map((row) => row.season))
    // One catalog season is split across library seasons: a season both hold, longer in the catalog.
    const splits = [...longest].some(
      ([season, last]) => season >= 1 && last < inSeason(season).length,
    )
    for (const entry of filed) {
      if (entry.season < 1 || known.has(episodeKey(entry.season, entry.episode))) continue
      const season = inSeason(entry.season)
      if (season.length > 0) {
        // A season numbered on from where the show left off (its first episode lies beyond its length)
        // is read by position; a season that starts low is numbered normally, so a stray file marks nothing.
        const first = season[0]
        const relative = season[entry.episode - 1]
        if (first !== undefined && relative !== undefined && first.episode > season.length)
          out.add(episodeKey(relative.season, relative.episode))
        continue
      }
      if (entry.season <= lastSeason || !splits) continue
      let before = 0
      for (const [other, last] of longest) if (other >= 1 && other < entry.season) before += last
      const target = byAbsolute.get(before + entry.episode)
      if (target === undefined) continue
      // Only a row of the catalog season the library holds short, past the episodes it holds of it.
      const [targetSeason, targetEpisode] = target.split('x').map(Number)
      const held = targetSeason === undefined ? undefined : longest.get(targetSeason)
      if (
        targetSeason !== undefined &&
        targetEpisode !== undefined &&
        held !== undefined &&
        held < inSeason(targetSeason).length &&
        targetEpisode > held
      )
        out.add(target)
    }
    return out
  }

  /** Writes and refreshes run one at a time: a follow, an unfollow and a refresh never interleave. */
  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work)
    this.chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
}

/**
 * The real path (symlinks followed). A folder not made yet is judged by its nearest existing ancestor's real
 * path plus the rest, so `..` and a link above it still count.
 */
function realOrResolved(path: string): string {
  const full = resolve(path)
  try {
    return realpathSync(full)
  } catch {
    const parent = dirname(full)
    return parent === full ? full : join(realOrResolved(parent), basename(full))
  }
}

/** The follow id of a movie. */
export function movieFollowId(tmdbId: number): string {
  return `${TMDB_MOVIE_KEY_PREFIX}${String(tmdbId)}`
}

function followsWrite(rows: readonly FollowedRow[]): DbWrite {
  return { op: 'upsertMany', collection: FOLLOWED, conflict: ['id'], rows }
}

/** None for no movie: the store refuses a delete that names nothing. */
function unfollowWrites(ids: readonly string[]): readonly DbWrite[] {
  if (ids.length === 0) return []
  return [{ op: 'deleteWhere', collection: FOLLOWED, filter: { whereIn: { id: [...ids] } } }]
}

/** A movie as it is first followed: nothing is known of its dates. */
function movieRowOf(
  { tmdbId, title, year, posterUrl }: NewMovieFollow,
  createdAt: number,
): FollowedRow {
  return {
    id: movieFollowId(tmdbId),
    tmdbId,
    title,
    year,
    fromSeason: 1,
    createdAt,
    kind: 'movie',
    homeDate: null,
    cinemaDate: null,
    datesCheckedAt: null,
    homeLearnedAt: null,
    homeAskedAt: null,
    homeGoneDate: null,
    posterUrl,
  }
}

function titleRefOf(row: TitleRow): TitleRef {
  return { kind: isMovie(row) ? 'movie' : 'series', tmdbId: row.tmdbId, followId: row.id }
}

function isMovie(row: TitleRow): boolean {
  return row.kind === 'movie'
}

/** Every item that is this title: a movie and a series may carry the same TMDB id. */
function copiesIn(
  byTmdb: LibraryTitles['byTmdb'],
  kind: 'movie' | 'series',
  tmdbId: number,
): readonly ItemRow[] {
  return (byTmdb.get(tmdbId) ?? []).filter((row) => row.kind === kind)
}

/** The library series a follow is NOW: by its own id, else by TMDB id (it may have landed after the follow). */
function libraryIn(titles: LibraryTitles, follow: FollowedRow): ItemRow | undefined {
  return titles.seriesById.get(follow.id) ?? copiesIn(titles.byTmdb, 'series', follow.tmdbId)[0]
}

/** Every copy of a title, the item a series is followed by included: it may carry another TMDB id by now. */
function copiesOfTitle(titles: LibraryTitles, row: TitleRow): readonly ItemRow[] {
  if (isMovie(row)) return copiesIn(titles.byTmdb, 'movie', row.tmdbId)
  const own = titles.seriesById.get(row.id)
  const copies = copiesIn(titles.byTmdb, 'series', row.tmdbId)
  return own === undefined ? copies : [own, ...copies]
}

function heldOf(titles: LibraryTitles, row: TitleRow): HeldTitle {
  return [copiesOfTitle(titles, row), isMovie(row) ? titles.facts.get(row.tmdbId) : null]
}

/** The follows the person who asks may see. */
function shownRows(
  rows: readonly FollowedRow[],
  titles: LibraryTitles,
  sees: SeesTitle | undefined,
): readonly FollowedRow[] {
  return sees === undefined ? rows : rows.filter((row) => sees(...heldOf(titles, row)))
}

/** The days a movie is in the calendar: when it is out, and when it is in cinemas, once if they are one day. */
function releasesOf({ releaseDate, cinemaDate = null }: FollowedMovie): readonly {
  readonly release: 'home' | 'cinema'
  readonly date: string | null
}[] {
  const home = { release: 'home', date: releaseDate } as const
  return cinemaDate === releaseDate ? [home] : [{ release: 'cinema', date: cinemaDate }, home]
}

/** What a followed movie reads of the library: its file, by TMDB id (an arr row without one is no file). */
function movieEntries(rows: readonly FollowedRow[], titles: LibraryTitles): FollowedMovie[] {
  const out: FollowedMovie[] = []
  for (const follow of rows) {
    const inLibrary = copiesIn(titles.byTmdb, 'movie', follow.tmdbId)
    const filed = inLibrary.find((row) => row.filePath !== null)
    const linked = filed ?? inLibrary[0]
    out.push({
      kind: 'movie',
      id: follow.id,
      tmdbId: follow.tmdbId,
      title: follow.title,
      year: follow.year,
      createdAt: follow.createdAt,
      libraryItemId: (filed ?? inLibrary[0])?.id ?? null,
      posterPath: linked === undefined ? null : posterPathOf(linked, linked.filePath !== null),
      onlinePosterUrl: follow.posterUrl ?? null,
      releaseDate: follow.homeDate ?? null,
      cinemaDate: follow.cinemaDate ?? null,
      hasFile: filed !== undefined,
      catalogRefreshedAt: follow.datesCheckedAt ?? null,
    })
  }
  return out
}

/** The day and the title an entry sorts by: a movie's release date, an episode's air date. */
function sortKeyOf(entry: Wanted | FollowCalendarItem): {
  date: string
  title: string
} {
  return entry.kind === 'movie'
    ? { date: entry.releaseDate, title: entry.title }
    : { date: entry.airDate, title: entry.seriesTitle }
}

/** Oldest date first, then by title and episode so the order is the same every time. */
function byDate(a: Wanted | FollowCalendarItem, b: Wanted | FollowCalendarItem): number {
  const left = sortKeyOf(a)
  const right = sortKeyOf(b)
  return (
    left.date.localeCompare(right.date) ||
    left.title.localeCompare(right.title) ||
    (a.kind === 'series' && b.kind === 'series'
      ? a.season - b.season || a.episode - b.episode
      : a.kind.localeCompare(b.kind))
  )
}

/**
 * The 1-based position of each episode across seasons >= 1 of the catalog in (season, episode) order:
 * TMDB's numbering, specials excluded, every catalog row counted (an undated one too).
 */
function absoluteNumbers(rows: readonly FollowedEpisodeRow[]): ReadonlyMap<string, number> {
  const out = new Map<string, number>()
  const ordered = rows
    .filter((row) => row.season >= 1)
    .toSorted((a, b) => a.season - b.season || a.episode - b.episode)
  ordered.forEach((row, index) => out.set(episodeKey(row.season, row.episode), index + 1))
  return out
}

/** Season 0 (specials) is never wanted, and a season before `fromSeason` is not followed. */
function isWantedSeason(row: FollowedEpisodeRow, follow: FollowedRow): boolean {
  return row.season >= 1 && row.season >= follow.fromSeason
}

/** The one thing `episodes()` reads of a match is its provider id; the rest is what the follow already knows. */
export function matchOf(follow: Pick<FollowedRow, 'tmdbId' | 'title' | 'year'>): ProviderMatch {
  return {
    providerId: 'tmdb',
    remoteId: String(follow.tmdbId),
    title: follow.title,
    year: follow.year,
    overview: null,
    tvdbId: null,
    tmdbId: follow.tmdbId,
    imdbId: null,
    poster: null,
    fanart: null,
  }
}
