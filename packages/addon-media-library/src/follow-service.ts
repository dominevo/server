import { realpathSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type {
  FollowCalendarEntry,
  FollowDestination,
  FollowedSeries,
  IScopedLogger,
  RescanPathResult,
  WantedEpisode,
  FollowEpisode,
} from '@dominevo/types'
import { LaneQueue, type BacklogGate } from './analysis-lanes.js'
import { parseRows, queryAll, type LibraryDb } from './db.js'
import type { MetadataProvider, ProviderMatch } from './metadata.js'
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
  /** The folders a NEW series folder may be made in, the first is used. */
  readonly seriesRoots: () => Promise<readonly string[]>
  /** Every folder the library reads. */
  readonly libraryRoots: () => Promise<readonly string[]>
  /** Start the whole-library scan; `false` when one already runs. */
  readonly rescan: () => boolean
  /** The analysis gate: the daily refresh is backlog work and waits for it. */
  readonly gate?: BacklogGate
}

export interface FollowInput {
  readonly seriesId?: string
  readonly tmdbId?: number
  readonly tvdbId?: number
  readonly fromSeason?: number
}

const TMDB_KEY_PREFIX = 'tmdb:'

/** `YYYY-MM-DD` of a moment in the server's own time zone: the day a series "airs" on. */
function dayOf(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const episodeKey = (season: number, episode: number): string => `${season}x${episode}`

/** A title as a folder name: what a file system refuses is dropped, runs of spaces collapse. */
function folderNameOf(title: string, year: number | null, tmdbId: number): string {
  const clean = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\.+$/, '')
    .trim()
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(clean.split('.')[0] ?? '')
  const name = clean === '' ? `Series ${tmdbId}` : reserved ? `${clean}_` : clean
  return year === null ? name : `${name} (${year})`
}

/** `Season 04`, or the number of an existing folder name replaced in its own width (`S01` → `S03`, `Stagione 2` → `Stagione 3`). */
function seasonFolderName(season: number, like: string | null): string {
  if (like === null) return `Season ${String(season).padStart(2, '0')}`
  return like.replace(/\d+/, (digits) => String(season).padStart(digits.length, '0'))
}

interface LibraryEpisode {
  readonly season: number
  readonly episode: number
  readonly filePath: string | null
}

/**
 * The series the household follows and the episodes they still lack. The library is the source of truth
 * for what is on disk; TMDB is the source for what has aired; this holds the follow list and a catalog of
 * aired episodes per followed series, refreshed on follow and once a day through the backlog lane.
 */
export class FollowService {
  private chain: Promise<void> = Promise.resolve()
  private timer: NodeJS.Timeout | null = null
  private readonly lanes: LaneQueue<string>

  constructor(private readonly deps: FollowDeps) {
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
    for (const follow of follows) {
      const last = latest.get(follow.id)
      if (last === undefined || now - last >= FOLLOW_REFRESH_MS)
        this.lanes.add(follow.id, 'backlog')
    }
  }

  private async sweepSafely(): Promise<void> {
    try {
      await this.sweep()
    } catch (error) {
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
    if (tmdb === null) {
      this.deps.logger.warn('catalog refresh skipped: TMDB is not configured', { tags })
      return false
    }
    let listed
    try {
      listed = await tmdb.episodes(matchOf(follow))
    } catch (error) {
      this.deps.logger.warn('catalog refresh failed: the previous catalog is kept', {
        tags,
        meta: { error: error instanceof Error ? error.message : String(error) },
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
    return true
  }

  // ── follow / unfollow ────────────────────────────────────────────────

  /** Follow one series (idempotent: the same TMDB series is followed once), and fetch its catalog now. */
  follow(input: FollowInput): Promise<FollowedSeries> {
    return this.locked(async () => {
      const target = await this.resolveTarget(input)
      const held = (await this.followRows()).find((row) => row.tmdbId === target.tmdbId)
      const row: FollowedRow = {
        id: target.id,
        tmdbId: target.tmdbId,
        title: target.title,
        year: target.year,
        fromSeason: input.fromSeason ?? held?.fromSeason ?? 1,
        createdAt: held?.createdAt ?? this.deps.now(),
      }
      // The library id wins over a TMDB key once the series is on disk: re-key, the catalog is fetched again.
      if (held !== undefined && held.id !== row.id) await this.removeNow(held.id)
      await this.deps.db.upsertMany(FOLLOWED, ['id'], [row])
      await this.refreshNow(row.id)
      const [entry] = await this.entriesOf([row])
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
    const held = (await this.followRows()).find((row) => row.tmdbId === target.tmdbId)
    return {
      tmdbId: target.tmdbId,
      title: target.title,
      year: target.year,
      followed: held !== undefined,
    }
  }

  unfollow(id: string): Promise<{ readonly removed: boolean }> {
    return this.locked(async () => ({ removed: await this.removeNow(id) }))
  }

  private async removeNow(id: string): Promise<boolean> {
    const removed = await this.deps.db.deleteWhere(FOLLOWED, { where: { id } })
    await this.deps.db.deleteWhere(FOLLOWED_EPISODES, { where: { followId: id } })
    return removed > 0
  }

  private async resolveTarget(
    input: FollowInput,
  ): Promise<{ id: string; tmdbId: number; title: string; year: number | null }> {
    if (input.seriesId !== undefined) {
      const series = await this.seriesItem(input.seriesId)
      if (series === undefined)
        throw new FollowError('not-a-series', `${input.seriesId} is not a series in the library`)
      if (series.tmdbId === null)
        throw new FollowError('no-tmdb-id', `${series.title} has no TMDB id: match it first`)
      return { id: series.id, tmdbId: series.tmdbId, title: series.title, year: series.year }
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

  private async targetOfTmdb(
    tmdbId: number,
  ): Promise<{ id: string; tmdbId: number; title: string; year: number | null }> {
    const onDisk = await this.seriesByTmdb(tmdbId)
    if (onDisk !== undefined)
      return { id: onDisk.id, tmdbId, title: onDisk.title, year: onDisk.year }
    const tmdb = await this.deps.tmdb()
    if (tmdb === null) throw new FollowError('tmdb-not-configured', 'set the TMDB token first')
    const match = await tmdb.lookup?.('series', { tmdbId, tvdbId: null, imdbId: null })
    if (match === null || match === undefined)
      throw new FollowError('tmdb-not-found', `TMDB knows no series ${tmdbId}`)
    return { id: `${TMDB_KEY_PREFIX}${tmdbId}`, tmdbId, title: match.title, year: match.year }
  }

  // ── reads ────────────────────────────────────────────────────────────

  async listFollowed(): Promise<FollowedSeries[]> {
    const rows = (await this.followRows()).toSorted((a, b) =>
      foldTitle(a.title).localeCompare(foldTitle(b.title)),
    )
    return this.entriesOf(rows)
  }

  /** Aired, followed, from `fromSeason`, no file for that series, season and episode; the oldest air date first. */
  async wanted(input: { readonly limit?: number }): Promise<WantedEpisode[]> {
    const today = dayOf(this.deps.now())
    const out: WantedEpisode[] = []
    for (const follow of await this.followRows()) {
      const onDisk = await this.filedEpisodes(await this.libraryOf(follow))
      const catalog = await this.catalogRows(follow.id)
      const absolutes = absoluteNumbers(catalog)
      for (const row of catalog) {
        if (!isWantedSeason(row, follow) || row.airDate === null || row.airDate > today) continue
        if (onDisk.has(episodeKey(row.season, row.episode))) continue
        out.push({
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
    const ordered = out.toSorted(byAirDate)
    return input.limit === undefined ? ordered : ordered.slice(0, input.limit)
  }

  /** The whole catalog of one follow (aired or not), with absolute numbers and whether a file is on disk. */
  async followEpisodes(followId: string): Promise<FollowEpisode[]> {
    const follow = (await this.followRows()).find((row) => row.id === followId)
    if (follow === undefined) throw new FollowError('unknown-follow', `${followId} is not followed`)
    const onDisk = await this.filedEpisodes(await this.libraryOf(follow))
    const catalog = await this.catalogRows(follow.id)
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

  /** What airs after today and up to `days` days ahead, soonest first. */
  async calendar(input: { readonly days: number }): Promise<FollowCalendarEntry[]> {
    const now = this.deps.now()
    const today = dayOf(now)
    const last = dayOf(now + input.days * 86_400_000)
    const out: FollowCalendarEntry[] = []
    for (const follow of await this.followRows())
      for (const row of await this.catalogRows(follow.id)) {
        if (!isWantedSeason(row, follow) || row.airDate === null) continue
        if (row.airDate <= today || row.airDate > last) continue
        out.push({
          followId: follow.id,
          seriesTitle: follow.title,
          season: row.season,
          episode: row.episode,
          title: row.title,
          airDate: row.airDate,
        })
      }
    return out.toSorted(byAirDate)
  }

  /**
   * Where a file of `season` belongs, in this order:
   *  1. the season folder the library already holds files of (the most used one), named as on disk;
   *  2. a sibling of another season folder of the series, in the same naming (`S01` → `S03`);
   *  3. `Season NN` inside the series folder the library already sees (its files sit loose);
   *  4. `<first series root>/<Title (Year)>/Season NN` when no file of the series is known.
   */
  async destination(followId: string, season: number): Promise<FollowDestination> {
    const follow = (await this.followRows()).find((row) => row.id === followId)
    if (follow === undefined) throw new FollowError('unknown-follow', `${followId} is not followed`)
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
        return { path: folder, seriesFolder: seriesDirOf(first.path), existing: true }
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

  private async entriesOf(rows: readonly FollowedRow[]): Promise<FollowedSeries[]> {
    const today = dayOf(this.deps.now())
    const out: FollowedSeries[] = []
    for (const follow of rows) {
      const library = await this.libraryOf(follow)
      const onDisk = await this.filedEpisodes(library)
      const catalog = await this.catalogRows(follow.id)
      const wanted = catalog.filter((row) => isWantedSeason(row, follow))
      const next = wanted
        .flatMap((row) => (row.airDate !== null && row.airDate > today ? [row.airDate] : []))
        .toSorted()[0]
      out.push({
        ...follow,
        libraryItemId: library?.id ?? null,
        missingCount: wanted.filter(
          (row) =>
            row.airDate !== null &&
            row.airDate <= today &&
            !onDisk.has(episodeKey(row.season, row.episode)),
        ).length,
        nextAirDate: next ?? null,
        catalogRefreshedAt:
          catalog.length === 0 ? null : Math.max(...catalog.map((row) => row.refreshedAt)),
      })
    }
    return out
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
    return parseRows(
      ItemRowSchema,
      await queryAll(this.deps.db, ITEMS, 'id', { where }),
      (message) => this.deps.logger.warn(`dropped an unreadable ${ITEMS} row: ${message}`),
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
        ? [{ season: row.seasonNumber, episode: row.episodeNumber, filePath: row.filePath }]
        : [],
    )
  }

  /**
   * `season x episode` of the episodes the library holds a file for. Matching is by the numbering the
   * library stores, which is TMDB's for a normal library: one numbered differently (absolute anime
   * numbering, split seasons) shows its episodes as wanted. A multi-episode file (`S01E01E02`,
   * `S01E01-E02`, `S01E01-02`) is stored once, under its first episode, and covers its whole range here.
   */
  private async filedEpisodes(series: ItemRow | undefined): Promise<ReadonlySet<string>> {
    const out = new Set<string>()
    for (const entry of await this.libraryEpisodes(series)) {
      if (entry.filePath === null) continue
      out.add(episodeKey(entry.season, entry.episode))
      const range = episodeRangeOf(basename(entry.filePath))
      if (range[0] === entry.episode)
        for (const episode of range) out.add(episodeKey(entry.season, episode))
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

/** Oldest air date first, then by title and episode so the order is the same every time. */
function byAirDate(
  a: Pick<WantedEpisode, 'airDate' | 'seriesTitle' | 'season' | 'episode'>,
  b: Pick<WantedEpisode, 'airDate' | 'seriesTitle' | 'season' | 'episode'>,
): number {
  return (
    a.airDate.localeCompare(b.airDate) ||
    a.seriesTitle.localeCompare(b.seriesTitle) ||
    a.season - b.season ||
    a.episode - b.episode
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
function matchOf(follow: FollowedRow): ProviderMatch {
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
