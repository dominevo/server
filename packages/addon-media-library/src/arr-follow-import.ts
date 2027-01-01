import type { Followed, IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import {
  fetchAllMovies,
  fetchAllSeries,
  type ArrFetch,
  type ArrMonitoredMovie,
  type ArrMonitoredSeason,
  type ArrMonitoredSeries,
} from './arr-client.js'
import { localPathOf, type FolderPinWrite } from './folder-pins.js'
import type { ArrSourceSettings } from './settings.js'

/** Titles a bucket of the report names; the count is always the whole bucket. */
export const ARR_FOLLOW_LISTED = 50

export const FollowBucketSchema = z.object({
  count: z.number().int(),
  listed: z.array(z.object({ title: z.string(), detail: z.string() })),
})
export type FollowBucket = z.infer<typeof FollowBucketSchema>

const KindReportSchema = z.object({
  /** Monitored titles the app answered. */
  read: z.number().int(),
  /** Followed now (a preview: would be). */
  followed: FollowBucketSchema,
  alreadyFollowed: FollowBucketSchema,
  /** Titles that could not be followed, each with the reason. */
  unresolved: FollowBucketSchema,
})

export const ArrFollowReportSchema = z.object({
  mode: z.enum(['preview', 'run']),
  startedAt: z.number().int(),
  finishedAt: z.number().int(),
  sources: z.object({
    series: z.enum(['read', 'not-configured', 'not-asked']),
    movies: z.enum(['read', 'not-configured', 'not-asked']),
  }),
  series: KindReportSchema,
  movies: KindReportSchema,
  /** Folder pins the import writes (a preview: would write) from the apps' paths. */
  pins: z.object({
    /** Pins not held yet. */
    added: z.number().int(),
    /** Pins already held with the same ids: nothing to write. */
    alreadyPinned: z.number().int(),
    /** Held arr pins the apps no longer give (a series dropped or moved): removed, a preview: would be. */
    removed: z.number().int(),
    /** Paths no path mapping applied to: kept as the app said them, matched by folder name. */
    unmapped: z.number().int(),
  }),
})
export type ArrFollowReport = z.infer<typeof ArrFollowReportSchema>

export type MonitorRule = 'all' | 'from-season' | 'future-only'

export interface MonitorChoice {
  readonly rule: MonitorRule
  readonly fromSeason: number
  /** Said in the report when the season flags are not exactly what a follow can hold. */
  readonly note: string | null
}

/**
 * Sonarr's per-season flags as the follow's one `fromSeason` (specials, season 0, never count):
 * every season monitored, or none to look at: `all` (1); the first monitored season N: `from season N`
 * (a monitored season after a hole is still followed, and the note names the unmonitored ones);
 * no season monitored: `future only`, from the season after the last one, so only a season TMDB
 * has not listed yet is picked up.
 */
export function monitorRuleOf(seasons: readonly ArrMonitoredSeason[]): MonitorChoice {
  const regular = seasons.filter((season) => season.seasonNumber >= 1)
  const monitored = regular
    .filter((season) => season.monitored)
    .map((season) => season.seasonNumber)
    .toSorted((a, b) => a - b)
  if (regular.length === 0 || monitored.length === regular.length)
    return { rule: 'all', fromSeason: 1, note: null }
  const first = monitored[0]
  if (first === undefined) {
    const last = Math.max(...regular.map((season) => season.seasonNumber))
    return { rule: 'future-only', fromSeason: last + 1, note: null }
  }
  const holes = regular
    .filter((season) => season.seasonNumber > first && !season.monitored)
    .map((season) => season.seasonNumber)
    .toSorted((a, b) => a - b)
  return {
    rule: first === 1 ? 'all' : 'from-season',
    fromSeason: first,
    note:
      holes.length === 0
        ? null
        : `season ${holes.join(', ')} unmonitored in Sonarr, followed anyway`,
  }
}

function describeChoice(choice: MonitorChoice): string {
  const base =
    choice.rule === 'all'
      ? 'all seasons'
      : choice.rule === 'future-only'
        ? 'future seasons only'
        : `from season ${choice.fromSeason}`
  return choice.note === null ? base : `${base} (${choice.note})`
}

/** What the import needs of the follow list: `FollowService` satisfies it. */
export interface FollowImportTarget {
  listFollowed(): Promise<readonly Pick<Followed, 'kind' | 'tmdbId'>[]>
  follow(input: { readonly tmdbId: number; readonly fromSeason: number }): Promise<unknown>
  followMovie(input: { readonly tmdbId: number }): Promise<unknown>
  lookupSeries(input: { readonly tvdbId: number }): Promise<{
    readonly tmdbId: number
    readonly title: string
    readonly year: number | null
    readonly followed: boolean
  }>
}

/** Where folder pins live: the import writes the ones the apps' paths give, never reads anything else. */
export interface FolderPinStore {
  /** The `arr` pins held now; an admin's pins are never listed here and never touched. */
  held(): Promise<readonly FolderPinWrite[]>
  write(writes: readonly FolderPinWrite[]): Promise<void>
  /** Remove the `arr` pins at these paths. */
  remove(paths: readonly string[]): Promise<void>
}

export const pinKey = (write: FolderPinWrite): string =>
  `${write.path}|${write.tvdbId ?? ''}|${write.tmdbId ?? ''}`

export interface ArrFollowDeps {
  /** Optional: without it the import follows only. */
  readonly folderPins?: FolderPinStore
  /** The connections, enabled or not: a read-only import needs the URL and key, not the source switch. */
  readonly series: ArrSourceSettings | null
  readonly movies: ArrSourceSettings | null
  /** The one app this import was asked for; absent means both. The other is `null` above. */
  readonly only?: 'series' | 'movie'
  readonly get: ArrFetch
  readonly follows: FollowImportTarget
  readonly logger: IScopedLogger
  readonly now: () => number
}

class Bucket {
  count = 0
  readonly listed: { title: string; detail: string }[] = []
  add(title: string, detail: string): void {
    this.count += 1
    if (this.listed.length < ARR_FOLLOW_LISTED) this.listed.push({ title, detail })
  }
}

interface KindBuckets {
  read: number
  readonly followed: Bucket
  readonly alreadyFollowed: Bucket
  readonly unresolved: Bucket
}

const buckets = (read: number): KindBuckets => ({
  read,
  followed: new Bucket(),
  alreadyFollowed: new Bucket(),
  unresolved: new Bucket(),
})

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Follow what Sonarr and Radarr monitor. Both apps are read BEFORE anything is written (a bad answer
 * follows nothing); a title already followed is counted and never touched; a preview resolves ids
 * read-only and writes nothing.
 */
export async function runArrFollowImport(
  deps: ArrFollowDeps,
  mode: 'preview' | 'run',
): Promise<ArrFollowReport> {
  const startedAt = deps.now()
  // Everything the apps list is read once: pins come from all of it, the follow import from the monitored part.
  const listedSeries = deps.series === null ? [] : await fetchAllSeries(deps.series, deps.get)
  const listedMovies = deps.movies === null ? [] : await fetchAllMovies(deps.movies, deps.get)
  const monitoredSeries = listedSeries.filter((entry) => entry.monitored)
  const monitoredMovies = listedMovies.filter((entry) => entry.monitored)
  const held = await deps.follows.listFollowed()
  const heldSeries = new Set(held.flatMap((f) => (f.kind === 'series' ? [f.tmdbId] : [])))
  const heldMovies = new Set(held.flatMap((f) => (f.kind === 'movie' ? [f.tmdbId] : [])))

  const series = buckets(monitoredSeries.length)
  for (const entry of monitoredSeries) await importSeries(deps, mode, entry, heldSeries, series)
  const movies = buckets(monitoredMovies.length)
  for (const entry of monitoredMovies) {
    if (entry.tmdbId === null) {
      movies.unresolved.add(entry.title, 'Radarr gave no TMDB id')
      continue
    }
    if (heldMovies.has(entry.tmdbId)) {
      movies.alreadyFollowed.add(entry.title, 'already followed')
      continue
    }
    try {
      if (mode === 'run') await deps.follows.followMovie({ tmdbId: entry.tmdbId })
      heldMovies.add(entry.tmdbId)
      movies.followed.add(entry.title, entry.year === null ? 'movie' : `movie (${entry.year})`)
    } catch (error) {
      deps.logger.warn('follow import: a movie could not be followed', {
        meta: { tmdbId: entry.tmdbId, error: reasonOf(error) },
      })
      movies.unresolved.add(entry.title, reasonOf(error))
    }
  }
  const pins = await pinFolders(deps, mode, listedSeries, listedMovies)
  return {
    mode,
    startedAt,
    finishedAt: deps.now(),
    pins,
    sources: {
      series: sourceRead(deps.series, deps.only === 'movie'),
      movies: sourceRead(deps.movies, deps.only === 'series'),
    },
    series,
    movies,
  }
}

function sourceRead(
  source: ArrSourceSettings | null,
  leftOut: boolean,
): ArrFollowReport['sources']['series'] {
  if (leftOut) return 'not-asked'
  return source === null ? 'not-configured' : 'read'
}

async function importSeries(
  deps: ArrFollowDeps,
  mode: 'preview' | 'run',
  entry: ArrMonitoredSeries,
  held: Set<number>,
  out: KindBuckets,
): Promise<void> {
  try {
    let tmdbId = entry.tmdbId
    if (tmdbId === null) {
      if (entry.tvdbId === null) {
        out.unresolved.add(entry.title, 'Sonarr gave no TMDB or TVDB id')
        return
      }
      // The same resolution `follow` does, read-only; it also says whether the series is followed.
      tmdbId = (await deps.follows.lookupSeries({ tvdbId: entry.tvdbId })).tmdbId
    }
    if (held.has(tmdbId)) {
      out.alreadyFollowed.add(entry.title, 'already followed')
      return
    }
    const choice = monitorRuleOf(entry.seasons)
    if (mode === 'run') await deps.follows.follow({ tmdbId, fromSeason: choice.fromSeason })
    held.add(tmdbId)
    out.followed.add(entry.title, describeChoice(choice))
  } catch (error) {
    deps.logger.warn('follow import: a series could not be followed', {
      meta: { title: entry.title, error: reasonOf(error) },
    })
    out.unresolved.add(entry.title, reasonOf(error))
  }
}

/** The pins the apps' own `path` give: a folder the app keeps a series or movie in is that title, whatever it is called. */
async function pinFolders(
  deps: ArrFollowDeps,
  mode: 'preview' | 'run',
  series: readonly ArrMonitoredSeries[],
  movies: readonly ArrMonitoredMovie[],
): Promise<ArrFollowReport['pins']> {
  const store = deps.folderPins
  if (store === undefined) return { added: 0, alreadyPinned: 0, removed: 0, unmapped: 0 }
  const heldPins = await store.held()
  const held = new Set(heldPins.map(pinKey))
  const wanted = new Map<string, FolderPinWrite>()
  let unmapped = 0
  const consider = (
    source: ArrSourceSettings | null,
    kind: FolderPinWrite['kind'],
    path: string | null,
    tvdbId: number | null,
    tmdbId: number | null,
    title: string,
  ): void => {
    if (path === null || path === '' || source === null) return
    if (tvdbId === null && tmdbId === null) return
    const local = localPathOf(path, source.pathFrom, source.pathTo)
    if (local === path.replace(/\/+$/, '')) {
      unmapped += 1
      deps.logger.info('folder pin kept with the path the app gave: no path mapping applies', {
        meta: { title, path },
      })
    }
    const write: FolderPinWrite = { path: local, kind, tvdbId, tmdbId }
    wanted.set(pinKey(write), write)
  }
  for (const entry of series)
    consider(deps.series, 'series', entry.path, entry.tvdbId, entry.tmdbId, entry.title)
  for (const entry of movies)
    consider(deps.movies, 'movie', entry.filePath, null, entry.tmdbId, entry.title)
  const fresh = [...wanted].filter(([key]) => !held.has(key)).map(([, write]) => write)
  // A pin goes only when the app no longer lists its path at all (monitored or not), per kind read.
  const wantedPaths = new Set([...wanted.values()].map((write) => `${write.kind}|${write.path}`))
  const stale = heldPins
    .filter((pin) => (pin.kind === 'series' ? deps.series : deps.movies) !== null)
    .filter((pin) => !wantedPaths.has(`${pin.kind}|${pin.path}`))
    .map((pin) => pin.path)
  if (mode === 'run') {
    if (fresh.length > 0) await store.write(fresh)
    if (stale.length > 0) await store.remove(stale)
  }
  return {
    added: fresh.length,
    alreadyPinned: wanted.size - fresh.length,
    removed: stale.length,
    unmapped,
  }
}
