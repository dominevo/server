import type {
  IScopedLogger,
  LibraryFileInfo,
  MediaContinueEntry,
  MediaAgeStep,
  MediaItemDetail,
  MediaCastMember,
  MediaItemDetails,
  MediaItemKind,
  MediaPerson,
  MediaItemPage,
  MediaEpisodeSummary,
  MediaItemSummary,
  MediaPlaybackPrefs,
  MediaPlaybackPrefsPatch,
  MediaProgress,
  MediaProgressDevice,
  MediaSeriesLanguage,
  MediaRecentEntry,
  MediaSeason,
} from '@dominevo/types'
import { AgeLimits } from './age-limits.js'
import { BlockSet } from './block-set.js'
import { albumKey } from './video-items.js'
import {
  type DbData,
  type DbFilter,
  type DbScalar,
  type LibraryDb,
  parseRows,
  queryAll,
} from './db.js'
import {
  AGE_LIMITS,
  BLOCKS,
  storedBlockOf,
  type BlockRow,
  type StoredBlock,
  COLLECTIONS,
  FILES,
  streamsOf,
  FileRowSchema,
  ITEMS,
  SEASON_COVERS,
  type SeasonCoverRow,
  SeasonCoverRowSchema,
  type FileRow,
  ItemRowSchema,
  type ItemRow,
  CONTINUE_HIDDEN,
  ContinueHiddenRowSchema,
  PROGRESS,
  ProgressRowSchema,
  type ProgressRow,
  WATCHLIST,
  WatchlistRowSchema,
  type WatchlistRow,
} from './rows.js'
import {
  EMPTY_DETAILS,
  isPersonPhotoUrl,
  type ImageKind,
  personIdOf,
  seasonImageKey,
  coverOfImageKey,
  seasonOfImageKey,
  personImageKey,
  personPhotoOf,
  trailerUrlOf,
  type StoredCast,
  type StoredPerson,
} from './item-details.js'
import { type ImageSource, isRemoteUrl } from './image-source.js'
import { type DirListing, localCoverPath } from './sidecars.js'
import { discoverSubtitles, type SubtitleSidecar } from './subtitle-sidecars.js'
import { readdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { SeesTitle } from './follow-service.js'
import { placeInTitle, searchNeedle } from './library-search.js'
import { foldTitle } from './naming.js'
import { NO_SERIES_LANGUAGE, PlaybackPrefs, type SeriesLanguagePatch } from './playback-prefs.js'
import { PROGRESS_PLAYING_WINDOW_MS } from './progress-cadence.js'
import { fileFingerprintOf, type MarkerStore } from './marker-store.js'
import { NO_MARKERS } from './markers.js'
import type { MarkerSeasonSource, MarkerSourceEpisode } from './markers-service.js'
import type { TrickplayService, TrickplaySource } from './trickplay.js'
import { genresIn, resolveItemText, sortByShownTitle } from './item-text.js'
import { type AgeOf, createAgeOf } from './title-age.js'
import { maySee, NOT_HELD, type PersonRule, whyNotSeen } from './visibility.js'

/** A person who watched 90 % of an item has watched it. */
export const WATCHED_FRACTION = 0.9

export const FILE_PLANE_PREFIX = 'file'
export const IMG_PLANE_PREFIX = 'img'
export const SUBTITLE_PLANE_PREFIX = 'subtitle'
export const TRICKPLAY_PLANE_PREFIX = 'trickplay'
export const HUB_PLANE_BASE = '/addon/media-library'

export const DEFAULT_PAGE_SIZE = 100
const SEARCH_DEFAULT_LIMIT = 50
const RECENT_DEFAULT_LIMIT = 20
/** Rows read or written per statement while `recentAt` is backfilled. */
const RECENT_BACKFILL_BATCH = 500
/** Rows read at a time for a person with an age limit: how many of them are not theirs is not known before. */
const RECENT_LIMITED_PAGE = 200
/** Episodes added within this long of a series' newest episode are one batch: "the new episodes". */
export const RECENT_EPISODE_BATCH_MS = 24 * 60 * 60 * 1000
/** Series read per statement for the rating their episodes follow. */
const PARENT_BATCH = 500
const CONTINUE_DEFAULT_LIMIT = 20
/** A rewound row is not "continue", so the read asks for a few more than it will show. */
const CONTINUE_OVERFETCH = 3
/** How many positions are read at a time for the whole list. */
const CONTINUE_ALL_WINDOW = 200
/** The finished-episode stream of Continue reads at most this many rows: a long history is not scanned whole. */
export const CONTINUE_FINISHED_MAX_ROWS = 200

export function playPathOf(itemId: string): string {
  return `${HUB_PLANE_BASE}/${FILE_PLANE_PREFIX}/${itemId}`
}

export function subtitlePathOf(itemId: string, sidecarId: string): string {
  return `${HUB_PLANE_BASE}/${SUBTITLE_PLANE_PREFIX}/${itemId}/${sidecarId}`
}

/** The base of one item's trickplay files: `<base>/index.vtt`, `<base>/sprite-<n>.jpg`. */
export function trickplayBaseOf(itemId: string): string {
  return `${HUB_PLANE_BASE}/${TRICKPLAY_PLANE_PREFIX}/${itemId}`
}

/** `rev` marks an item whose match was changed: a new address, so no cached picture is served for it. */
export function imagePathOf(itemId: string, which: ImageKind, rev?: number | null): string {
  const path = `${HUB_PLANE_BASE}/${IMG_PLANE_PREFIX}/${itemId}/${which}`
  return rev === null || rev === undefined ? path : `${path}?v=${rev}`
}

/**
 * The poster path an item carries: `null` when the row has no poster source and is not a playable kind
 * with a file (a poster is then taken from the file); else the image-plane path.
 */
export function posterPathOf(
  row: Pick<ItemRow, 'id' | 'kind' | 'posterSource' | 'matchRev'>,
  hasFile: boolean,
): string | null {
  return row.posterSource === null && !(isPlayableKind(row) && hasFile)
    ? null
    : imagePathOf(row.id, 'poster', row.matchRev)
}

export function isWatched(positionMs: number, durationMs: number): boolean {
  return durationMs > 0 && positionMs / durationMs >= WATCHED_FRACTION
}

/** An episode cannot be watchlisted (the series is what a person follows), nor an album or a video. */
export class WatchlistKindError extends Error {
  readonly code = 'watchlist-kind'
  constructor(itemId: string, kind: MediaItemKind = 'episode') {
    const what = kind === 'video' ? 'a video' : `an ${kind}`
    super(`watchlist-kind: ${itemId} is ${what}; only a series or a movie can be watchlisted`)
    this.name = 'WatchlistKindError'
  }
}

/** The key of the picture a season shows with no choice. */
export const AUTOMATIC_COVER = 'auto'

/** The pictures offered for a season, as the hub listed them. */
export interface CoverPreviews {
  sourceOf(itemId: string, season: number, coverId: string): string | undefined
}

/** Subtitles kept outside the media folder, listed as the same sidecars the folder's own files are. */
export interface OnlineSubtitleSource {
  list(itemId: string): Promise<readonly SubtitleSidecar[]>
}

/** The facts of an item an online subtitle search is built from. */
export interface SubtitleLookup {
  readonly kind: 'movie' | 'episode'
  readonly tmdbId: number | null
  readonly imdbId: string | null
  readonly seasonNumber: number | null
  readonly episodeNumber: number | null
  readonly filePath: string | null
}

/** The catalogued file of an item. */
export interface PlayableFile {
  readonly path: string
  readonly row: FileRow
}

const idList = (rows: readonly { readonly id: string }[]): DbScalar[] => rows.map((row) => row.id)

/** One entry of continue watching: the item to play, and the position that put it there. */
interface ContinueRow {
  readonly item: ItemRow
  /** The caller's own position in `item`; for an up-next, in the episode finished before it. */
  readonly row: ProgressRow
  readonly upNext: boolean
}

/** Who may see all of some items. */
export interface TitleAudience {
  readonly seen: readonly string[]
  /** Their own rule could not be read: neither a yes nor a no. */
  readonly unread: readonly string[]
  /** How many of the items the library does not hold: with one, nobody is in `seen`. */
  readonly unknownIds: number
  /** Why the first of `unread` could not be read. */
  readonly error?: unknown
}

export class LibraryStore {
  private readonly locks = new Map<string, Promise<unknown>>()
  /** What each person chose about playback; a row per user id. */
  private readonly prefs: PlaybackPrefs

  /** What is hidden from whom, in memory; with `ageLimits` it is what {@link ruleFor} answers. */
  private readonly blocks: BlockSet

  /** The highest age each person may see, in memory. */
  readonly ageLimits: AgeLimits

  /** The age an item's own rating says; the index reads ratings through it too. */
  readonly ageOf: AgeOf

  private online: OnlineSubtitleSource | null = null

  constructor(
    readonly db: LibraryDb,
    readonly logger: IScopedLogger,
    /** The server's default language, held in memory (never a read of the system on the hot path). */
    readonly serverLanguage: () => string = () => 'en',
    private readonly now: () => number = Date.now,
    /** One folder's listing, read fresh: a subtitle dropped next to a video shows without a rescan. */
    private readonly listDir: (dir: string) => Promise<DirListing> = defaultListDir,
    /** The scrub-thumbnail cache; `null` where there is none (the answer is then `disabled`). */
    private readonly trickplay: Pick<TrickplayService, 'request'> | null = null,
    /** Intro and ending markers of episodes; `null` where the job is not wired (an item then has none). */
    private readonly markers: MarkerStore | null = null,
  ) {
    this.prefs = new PlaybackPrefs(db, logger, now)
    this.blocks = new BlockSet(db, logger, now)
    this.ageLimits = new AgeLimits(db, this.invalid(AGE_LIMITS), now)
    this.ageOf = createAgeOf(logger)
  }

  /** Where subtitles fetched online are kept; the one lister reads them beside the ones next to the video. */
  private coverPreviews: CoverPreviews | undefined

  attachOnlineSubtitles(source: OnlineSubtitleSource): void {
    this.online = source
  }

  async init(): Promise<void> {
    for (const declaration of COLLECTIONS) await this.db.declare(declaration)
    await this.backfillRecentAt()
  }

  /**
   * A top-level row written before `recentAt` existed has none: it gets the later of its stored
   * `addedAt` and its episodes' stored `addedAt`, so nothing looks newer than it was and the old
   * order is kept. Rows that already have one are never touched.
   */
  private async backfillRecentAt(): Promise<void> {
    // Only the rows without one: an already-backfilled database reads nothing more than this.
    const missing = await this.queryAllItems({
      where: { topLevel: true, recentAt: null },
    })
    if (missing.length === 0) return
    const newest = new Map<string, number>()
    for (const ids of chunksOf(
      missing.map((row) => row.id),
      RECENT_BACKFILL_BATCH,
    )) {
      for (const episode of await this.queryAllItems({
        where: { topLevel: false },
        whereIn: { parentId: ids },
      })) {
        if (episode.parentId === null) continue
        newest.set(episode.parentId, Math.max(newest.get(episode.parentId) ?? 0, episode.addedAt))
      }
    }
    for (const batch of chunksOf(missing, RECENT_BACKFILL_BATCH)) {
      await this.db.upsertMany(
        ITEMS,
        ['id'],
        batch.map((row) => ({
          ...row,
          recentAt: Math.max(row.addedAt, newest.get(row.id) ?? 0),
        })),
      )
    }
    this.logger.info('backfilled recentAt on top-level items', {
      meta: { items: missing.length },
    })
  }

  private invalid =
    (collection: string) =>
    (message: string): void => {
      this.logger.warn(`dropped an unreadable ${collection} row: ${message}`)
    }

  private async items(collection: string, rows: readonly DbData[]): Promise<ItemRow[]> {
    return parseRows(ItemRowSchema, rows, this.invalid(collection))
  }

  async queryItems(filter: Parameters<LibraryDb['query']>[1]): Promise<ItemRow[]> {
    return this.items(ITEMS, await this.db.query(ITEMS, filter))
  }

  /** Every item row matching `filter`, past the store's default row cap. */
  async queryAllItems(
    filter: Pick<DbFilter, 'where' | 'whereIn' | 'whereNot'> = {},
  ): Promise<ItemRow[]> {
    return this.items(ITEMS, await queryAll(this.db, ITEMS, 'id', filter))
  }

  async queryFiles(filter: Parameters<LibraryDb['query']>[1]): Promise<FileRow[]> {
    return parseRows(FileRowSchema, await this.db.query(FILES, filter), this.invalid(FILES))
  }

  async queryWatchlist(filter: Parameters<LibraryDb['query']>[1]): Promise<WatchlistRow[]> {
    return parseRows(
      WatchlistRowSchema,
      await this.db.query(WATCHLIST, filter),
      this.invalid(WATCHLIST),
    )
  }

  async queryProgress(filter: Parameters<LibraryDb['query']>[1]): Promise<ProgressRow[]> {
    return parseRows(
      ProgressRowSchema,
      await this.db.query(PROGRESS, filter),
      this.invalid(PROGRESS),
    )
  }

  /** Every position and watched mark of one person. */
  async progressOf(userId: string): Promise<ProgressRow[]> {
    return parseRows(
      ProgressRowSchema,
      await queryAll(this.db, PROGRESS, 'itemId', { where: { userId } }),
      this.invalid(PROGRESS),
    )
  }

  // ── who sees what ─────────────────────────────────────────────────────

  /** What an administrator decided about `userId`. Throws when any of it cannot be read. */
  async ruleFor(userId: string): Promise<PersonRule> {
    const [hidden, limit] = await Promise.all([this.blocks.of(userId), this.ageLimits.of(userId)])
    return { hidden, ...limit }
  }

  /**
   * Whether `userId` may see a title, given every copy of it the library holds: with one copy out of
   * their reach the title is. A title with none (a follow, a search hit) is judged by the rating the
   * metadata source gives it, and counts as not rated while that is not known.
   */
  async titleRuleFor(userId: string): Promise<SeesTitle> {
    const rule = await this.ruleFor(userId)
    return (copies, rating) =>
      copies.length === 0
        ? maySee(rule, { ...NOT_HELD, age: this.ageOf(rating) })
        : copies.every((row) =>
            maySee(rule, { id: row.id, parentId: row.parentId, age: this.ageOf(row.details) }),
          )
  }

  /**
   * Those of `userIds` who may see EVERY item of `ids`, by the rule everything else is cut by. An id
   * the library does not hold bars everybody: nobody can tell whom it is hidden from. A person whose
   * own rule cannot be read is left out and the others are answered; when nobody's can be read this
   * throws, so a store that is down is never told as "may not".
   */
  async whoMaySeeAll(
    ids: readonly string[],
    userIds: readonly string[],
  ): Promise<readonly string[]> {
    const { seen, unread, unknownIds, error } = await this.audienceOf(ids, userIds)
    if (unknownIds > 0) {
      this.logger.info('nobody may be told about a subject the library does not hold', {
        meta: { ids: ids.length, unknown: unknownIds },
      })
      return []
    }
    if (unread.length === 0) return seen
    if (unread.length === userIds.length) throw error
    this.logger.warn('some people are told about nothing: what they may see could not be read', {
      meta: { count: unread.length, error: String(error) },
    })
    return seen
  }

  /**
   * The same question, with who could not be judged named apart from who may not see: what is taken
   * back from a person needs a "may not", never a read that failed.
   */
  async audienceOf(ids: readonly string[], userIds: readonly string[]): Promise<TitleAudience> {
    const wanted = [...new Set(ids)]
    const rows: ItemRow[] = []
    for (const part of chunksOf(wanted, PARENT_BATCH))
      rows.push(...(await this.queryItems({ whereIn: { id: part }, limit: part.length })))
    const unknownIds = wanted.length - new Set(rows.map((row) => row.id)).size
    if (unknownIds > 0) return { seen: [], unread: [], unknownIds }
    const seen: string[] = []
    const unread: string[] = []
    let failure: unknown
    for (const userId of userIds) {
      try {
        if ((await this.visible(userId, rows)).length === rows.length) seen.push(userId)
      } catch (error) {
        unread.push(userId)
        failure ??= error
      }
    }
    return { seen, unread, unknownIds, ...(unread.length > 0 ? { error: failure } : {}) }
  }

  /** Changes when a title was hidden or shown, or an age limit set, in this process. */
  accessVersion(): string {
    return `${String(this.db.versions.of(BLOCKS))}:${String(this.db.versions.of(AGE_LIMITS))}`
  }

  /** `rows` without what the caller may not see. */
  async visible(userId: string, rows: readonly ItemRow[]): Promise<ItemRow[]> {
    const rule = await this.ruleFor(userId)
    // Ages are read only for a person who has a limit: nobody else pays for them.
    const ages = rule.maxAge === null ? null : await this.agesOf(rows)
    return rows.filter((row) =>
      maySee(rule, { id: row.id, parentId: row.parentId, age: ages?.get(row.id) ?? null }),
    )
  }

  /** The age of each of `rows`: of its own rating, else of its series'. */
  private async agesOf(
    rows: readonly ItemRow[],
  ): Promise<ReadonlyMap<string, MediaAgeStep | null>> {
    const own = new Map(rows.map((row) => [row.id, this.ageOf(row.details)]))
    const parentIds = new Set(
      rows.flatMap((row) =>
        row.parentId === null || own.get(row.id) !== null || own.has(row.parentId)
          ? []
          : [row.parentId],
      ),
    )
    const parents = new Map(own)
    for (const ids of chunksOf([...parentIds], PARENT_BATCH)) {
      for (const parent of await this.queryItems({ whereIn: { id: ids }, limit: ids.length }))
        parents.set(parent.id, this.ageOf(parent.details))
    }
    return new Map(
      rows.map((row) => [
        row.id,
        own.get(row.id) ?? (row.parentId === null ? null : (parents.get(row.parentId) ?? null)),
      ]),
    )
  }

  /** The item of `itemId` as the caller may see it: `undefined` when unknown or blocked for them. */
  private async visibleItem(userId: string, itemId: string): Promise<ItemRow | undefined> {
    const [row] = await this.queryItems({ where: { id: itemId }, limit: 1 })
    if (row === undefined) return undefined
    const [seen] = await this.visible(userId, [row])
    if (seen === undefined) {
      this.logger.info('item refused: hidden from this person', {
        tags: { itemId },
        meta: { reason: 'hidden', userId },
      })
    }
    return seen
  }

  /**
   * Why a copy somebody took may not stay with them. One the library no longer holds has no age to
   * judge: only what was hidden from them by hand still counts.
   */
  async whyHeldRefused(
    userId: string,
    itemId: string,
    parentId: string | null,
  ): Promise<'hidden' | 'age' | null> {
    const rule = await this.ruleFor(userId)
    const [row] = await this.queryItems({ where: { id: itemId }, limit: 1 })
    if (row === undefined)
      return whyNotSeen({ ...rule, maxAge: null }, { ...NOT_HELD, id: itemId, parentId })
    const ages = rule.maxAge === null ? null : await this.agesOf([row])
    return whyNotSeen(rule, { id: row.id, parentId: row.parentId, age: ages?.get(row.id) ?? null })
  }

  /**
   * Whether a title that is being served was hidden from `userId` meanwhile. False for one the library
   * no longer holds: that is not a choice about this person, and its file may still be read to the end.
   */
  async becameHidden(userId: string, itemId: string): Promise<boolean> {
    const [row] = await this.queryItems({ where: { id: itemId }, limit: 1 })
    return row !== undefined && (await this.visible(userId, [row])).length === 0
  }

  /**
   * Whether an album of this name is hidden from `userId`, names compared as the scan merges folders.
   * Throws when what is hidden cannot be read.
   */
  async hasHiddenAlbum(userId: string, name: string): Promise<boolean> {
    const hidden = await this.blocks.of(userId)
    if (hidden.size === 0) return false
    const albums = await this.queryAllItems({
      where: { kind: 'album' },
      whereIn: { id: [...hidden] },
    })
    const key = albumKey(name)
    return albums.some((album) => albumKey(album.title) === key)
  }

  /** Every block row, those that cannot be read whole included, grouped by the admin views. */
  async listBlocks(): Promise<StoredBlock[]> {
    return (await queryAll(this.db, BLOCKS, 'itemId')).map(storedBlockOf)
  }

  /** The top-level item of `itemId`, or a refusal: only a series or a movie can be blocked. */
  async requireBlockable(itemId: string): Promise<ItemRow> {
    const [item] = await this.queryItems({ where: { id: itemId }, limit: 1 })
    if (item === undefined) throw new Error(`unknown item ${itemId}`)
    if (!item.topLevel) throw new Error(`${itemId} is not a series or a movie: block its series`)
    return item
  }

  /**
   * Replace who may NOT see `itemId`: exactly `userIds` are blocked afterwards; empty unblocks it for
   * everyone, whatever its rows said. One write of the blocks at a time: two that overlap would leave
   * both choices standing.
   */
  setItemBlocks(itemId: string, userIds: readonly string[]): Promise<readonly string[]> {
    return this.locked(BLOCKS, () => this.replaceItemBlocks(itemId, userIds))
  }

  private async replaceItemBlocks(
    itemId: string,
    userIds: readonly string[],
  ): Promise<readonly string[]> {
    await this.requireBlockable(itemId)
    const wanted = [...new Set(userIds)]
    // Written before anything is removed: whoever stays blocked is blocked at every moment, so a
    // request that arrives in between is never served.
    if (wanted.length > 0) {
      const blockedAt = this.now()
      await this.db.upsertMany(
        BLOCKS,
        ['userId', 'itemId'],
        wanted.map((userId) => ({ userId, itemId, blockedAt })),
      )
    }
    await this.db.deleteWhere(BLOCKS, { where: { itemId }, whereNotIn: { userId: wanted } })
    this.logger.info('item blocks replaced', {
      tags: { itemId },
      meta: { userIds: wanted },
    })
    return wanted
  }

  /** Block rows carried over from another item id. */
  addBlocks(rows: readonly BlockRow[]): Promise<void> {
    return this.locked(BLOCKS, () => this.db.upsertMany(BLOCKS, ['userId', 'itemId'], rows))
  }

  /**
   * Remove the rows of `userId` that do not say which title they hide: until then everything is
   * refused to them. Which title it was cannot be known, so an administrator has to ask for it.
   */
  clearUnreadableBlocks(userId: string): Promise<void> {
    return this.locked(BLOCKS, async () => {
      const rows = (await queryAll(this.db, BLOCKS, 'itemId', { where: { userId } })).map(
        storedBlockOf,
      )
      const readable = rows.flatMap((row) => (row.itemId === null ? [] : [row.itemId]))
      if (readable.length === rows.length) return
      const removed = await this.db.deleteWhere(BLOCKS, {
        where: { userId },
        whereNotIn: { itemId: readable },
      })
      this.logger.warn('hidden-title rows that named no title were removed', {
        meta: { userId, removed },
      })
    })
  }

  // ── summaries ─────────────────────────────────────────────────────────

  /** Build the wire summaries of `rows` for one caller: file facts and the caller's progress, two reads. */
  private async summaries(
    rows: readonly ItemRow[],
    userId: string,
    language?: string,
  ): Promise<MediaItemSummary[]> {
    const paths = rows.flatMap((row) => (row.filePath === null ? [] : [row.filePath]))
    const files = new Map<string, FileRow>()
    if (paths.length > 0) {
      for (const file of await this.queryFiles({ whereIn: { path: paths } }))
        files.set(file.path, file)
    }
    const playableIds = rows.filter(isPlayableKind).map((row) => row.id)
    const progress = new Map<string, ProgressRow>()
    if (playableIds.length > 0) {
      for (const entry of await this.queryProgress({
        where: { userId },
        whereIn: { itemId: playableIds },
      })) {
        progress.set(entry.itemId, entry)
      }
    }
    const followable = rows.filter((row) => row.kind !== 'episode').map((row) => row.id)
    const watchlisted = new Set<string>()
    if (followable.length > 0) {
      for (const entry of await this.queryWatchlist({
        where: { userId },
        whereIn: { itemId: followable },
      })) {
        watchlisted.add(entry.itemId)
      }
    }
    const fallback = this.serverLanguage()
    const now = this.now()
    return rows.map((row) => {
      const file = row.filePath === null ? undefined : files.get(row.filePath)
      const mine = progress.get(row.id)
      return toSummary(
        row,
        file,
        mine === undefined ? null : toProgress(mine, now),
        resolveItemText(row, language, fallback).title,
        row.kind === 'episode' ? undefined : watchlisted.has(row.id),
      )
    })
  }

  /**
   * The wire summaries of the items of `ids`, in that order, for one caller. The ids come from
   * what the caller may see (`LibraryBrowser.viewFor`); an id whose row has gone meanwhile is left out.
   */
  async summariesOf(
    ids: readonly string[],
    userId: string,
    language?: string,
  ): Promise<MediaItemSummary[]> {
    if (ids.length === 0) return []
    const rows = new Map(
      (await this.queryItems({ whereIn: { id: [...ids] }, limit: ids.length })).map((row) => [
        row.id,
        row,
      ]),
    )
    return this.summaries(
      ids.flatMap((id) => rows.get(id) ?? []),
      userId,
      language,
    )
  }

  /**
   * Those of `ids` that are a title of the library (a series, movie, album or loose video) and that
   * `userId` may see.
   */
  async titlesSeenAmong(userId: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set()
    const rows = await this.queryAllItems({ where: { topLevel: true }, whereIn: { id: [...ids] } })
    return new Set((await this.visible(userId, rows)).map((row) => row.id))
  }

  private pageOf = async (
    kind: MediaItemKind | readonly MediaItemKind[],
    userId: string,
    limit?: number,
    offset?: number,
    language?: string,
  ): Promise<MediaItemPage> => {
    // The order is the SHOWN title's, which SQL cannot see (translations are a JSON column): the
    // whole kind is read (past the default row cap), sorted after text resolution, and only then
    // cut to the page. One read of the kind, sorted in memory, per page request.
    const all = await this.visible(
      userId,
      await this.queryAllItems(
        typeof kind === 'string'
          ? { where: { kind, topLevel: true } }
          : { where: { topLevel: true }, whereIn: { kind: [...kind] } },
      ),
    )
    const start = offset ?? 0
    const page = sortByShownTitle(all, language, this.serverLanguage()).slice(
      start,
      start + (limit ?? DEFAULT_PAGE_SIZE),
    )
    return {
      items: await this.summaries(page, userId, language),
      total: all.length,
    }
  }

  listSeries(
    userId: string,
    limit?: number,
    offset?: number,
    language?: string,
  ): Promise<MediaItemPage> {
    return this.pageOf('series', userId, limit, offset, language)
  }

  /** The Videos section: albums and loose videos, sorted by shown title. */
  listVideos(
    userId: string,
    limit?: number,
    offset?: number,
    language?: string,
  ): Promise<MediaItemPage> {
    return this.pageOf(['album', 'video'], userId, limit, offset, language)
  }

  listMovies(
    userId: string,
    limit?: number,
    offset?: number,
    language?: string,
  ): Promise<MediaItemPage> {
    return this.pageOf('movie', userId, limit, offset, language)
  }

  async listRecentlyAdded(
    userId: string,
    limit?: number,
    language?: string,
  ): Promise<MediaRecentEntry[]> {
    const wanted = limit ?? RECENT_DEFAULT_LIMIT
    const rule = await this.ruleFor(userId)
    // Newest first, read in pages: a row with nothing to play (an arr movie without a file, a series
    // whose episodes have none) is skipped, and the next page fills the row so it is never short.
    const page =
      rule.maxAge === null ? wanted + rule.hidden.size : Math.max(wanted, RECENT_LIMITED_PAGE)
    const shown: ItemRow[] = []
    for (let offset = 0; shown.length < wanted; offset += page) {
      const rows = await this.queryItems({
        where: { topLevel: true },
        orderBy: { field: 'recentAt', direction: 'desc' },
        limit: page,
        offset,
      })
      for (const row of await this.visible(userId, rows)) {
        if (shown.length >= wanted) break
        if (!(await this.hasPlayable(userId, row))) continue
        shown.push(row)
      }
      if (rows.length < page) break
    }
    const summaries = await this.summaries(shown, userId, language)
    return Promise.all(
      shown.map(async (row, index) =>
        recentEntry(row, summaries[index], await this.latestBatch(userId, row)),
      ),
    )
  }

  /** A movie or video has a file; a series or album has at least one child with one that `userId` may see. */
  private async hasPlayable(userId: string, row: ItemRow): Promise<boolean> {
    if (!isParentKind(row)) return row.filePath !== null
    const children = await this.visible(userId, await this.episodesOf(row.id))
    return children.some((child) => child.filePath !== null)
  }

  /** The episodes a series gained in its latest batch; empty when the series is itself the newest thing. */
  private async latestBatch(userId: string, row: ItemRow): Promise<ItemRow[]> {
    if (!isParentKind(row) || row.recentAt == null || row.recentAt <= row.addedAt) return []
    const episodes = await this.visible(userId, await this.episodesOf(row.id))
    const newest = Math.max(0, ...episodes.map((episode) => episode.addedAt))
    return episodes.filter((episode) => episode.addedAt >= newest - RECENT_EPISODE_BATCH_MS)
  }

  /** The TMDB ids the library holds, per kind: what "not in your library" is measured against. */
  async tmdbIds(): Promise<{
    series: ReadonlySet<number>
    movie: ReadonlySet<number>
  }> {
    const rows = await this.queryAllItems({ where: { topLevel: true } })
    const series = new Set<number>()
    const movie = new Set<number>()
    for (const row of rows) {
      if (row.tmdbId === null) continue
      if (row.kind === 'series') series.add(row.tmdbId)
      else if (row.kind === 'movie') movie.add(row.tmdbId)
    }
    return { series, movie }
  }

  async search(
    userId: string,
    query: string,
    limit?: number,
    language?: string,
  ): Promise<MediaItemSummary[]> {
    const needle = searchNeedle(query)
    if (needle.plain === '') return []
    const rows = await this.visible(userId, await this.queryAllItems({ where: { topLevel: true } }))
    const fallback = this.serverLanguage()
    // The title the reader sees is searched too, so a translated title is found by its own words.
    const hits = sortByShownTitle(
      rows.filter(
        (row) =>
          placeInTitle(row.titleFold, needle) !== null ||
          placeInTitle(foldTitle(resolveItemText(row, language, fallback).title), needle) !== null,
      ),
      language,
      fallback,
    ).slice(0, limit ?? SEARCH_DEFAULT_LIMIT)
    return this.summaries(hits, userId, language)
  }

  private episodesOf(seriesId: string): Promise<ItemRow[]> {
    return this.queryItems({
      where: { parentId: seriesId },
      orderBy: { field: 'seasonNumber', direction: 'asc' },
    })
  }

  /** The videos of one album, newest published first (a video without a date last). */
  async listAlbumVideos(
    userId: string,
    albumId: string,
    language?: string,
  ): Promise<MediaEpisodeSummary[]> {
    const rows = (await this.visible(userId, await this.episodesOf(albumId))).toSorted(
      (a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0) || a.id.localeCompare(b.id),
    )
    const summaries = await this.summaries(rows, userId, language)
    const fallback = this.serverLanguage()
    return summaries.map((summary, index) => {
      const row = rows[index]
      return {
        ...summary,
        overview: row === undefined ? null : resolveItemText(row, language, fallback).overview,
      }
    })
  }

  attachCoverPreviews(previews: CoverPreviews): void {
    this.coverPreviews = previews
  }

  /** The pictures administrators put on the seasons of a series, for the title it is matched to now. */
  async chosenCovers(series: Pick<ItemRow, 'id' | 'tmdbId'>): Promise<Map<number, SeasonCoverRow>> {
    const rows = parseRows(
      SeasonCoverRowSchema,
      await this.db.query(SEASON_COVERS, { where: { itemId: series.id } }),
      (message) => this.logger.warn(`dropped an unreadable season cover: ${message}`),
    )
    return new Map(rows.flatMap((row) => (row.tmdbId === series.tmdbId ? [[row.season, row]] : [])))
  }

  async listSeasons(userId: string, seriesId: string): Promise<MediaSeason[]> {
    const episodes = await this.visible(userId, await this.episodesOf(seriesId))
    if (episodes.length === 0) return []
    const [series] = await this.queryItems({
      where: { id: seriesId },
      limit: 1,
    })
    const posters = series?.seasonPosters ?? {}
    const chosen =
      series === undefined ? new Map<number, SeasonCoverRow>() : await this.chosenCovers(series)
    const watched = new Set(
      (
        await this.queryProgress({
          where: { userId, watched: true },
          whereIn: { itemId: idList(episodes) },
        })
      ).map((row) => row.itemId),
    )
    const seasons = new Map<number, { count: number; watched: number }>()
    for (const episode of episodes) {
      const number = episode.seasonNumber ?? 0
      const entry = seasons.get(number) ?? { count: 0, watched: 0 }
      entry.count += 1
      if (watched.has(episode.id)) entry.watched += 1
      seasons.set(number, entry)
    }
    return [...seasons.entries()]
      .toSorted(([a], [b]) => a - b)
      .map(([seasonNumber, entry]) => ({
        seasonNumber,
        episodeCount: entry.count,
        watchedCount: entry.watched,
        posterUrl:
          posters[String(seasonNumber)] === undefined && !chosen.has(seasonNumber)
            ? null
            : imagePathOf(
                seriesId,
                seasonImageKey(seasonNumber),
                // The time of the choice: a new address, so no cached picture is served for it.
                chosen.get(seasonNumber)?.chosenAt ?? series?.matchRev,
              ),
      }))
  }

  async listEpisodes(
    userId: string,
    seriesId: string,
    seasonNumber: number,
    language?: string,
  ): Promise<MediaEpisodeSummary[]> {
    const rows = await this.visible(
      userId,
      await this.queryItems({
        where: { parentId: seriesId, seasonNumber },
        orderBy: { field: 'episodeNumber', direction: 'asc' },
      }),
    )
    const summaries = await this.summaries(rows, userId, language)
    const fallback = this.serverLanguage()
    return summaries.map((summary, index) => {
      const row = rows[index]
      return {
        ...summary,
        overview: row === undefined ? null : resolveItemText(row, language, fallback).overview,
      }
    })
  }

  /** The row of an item the caller may see; `undefined` when unknown or hidden from them. */
  async itemRow(userId: string, itemId: string): Promise<ItemRow | undefined> {
    return this.visibleItem(userId, itemId)
  }

  /** The row of a movie the caller may see; `undefined` for anything else. */
  async movieRow(userId: string, itemId: string): Promise<ItemRow | undefined> {
    const row = await this.visibleItem(userId, itemId)
    return row?.kind === 'movie' ? row : undefined
  }

  async getItem(
    userId: string,
    itemId: string,
    language?: string,
  ): Promise<MediaItemDetail | null> {
    const row = await this.visibleItem(userId, itemId)
    if (row === undefined) return null
    const [summary] = await this.summaries([row], userId, language)
    if (summary === undefined) return null
    const [file] =
      row.filePath === null
        ? []
        : await this.queryFiles({ where: { path: row.filePath }, limit: 1 })
    return {
      ...summary,
      overview: resolveItemText(row, language, this.serverLanguage()).overview,
      ids: { tvdb: row.tvdbId, tmdb: row.tmdbId, imdb: row.imdbId },
      fanartPath: row.fanartSource === null ? null : imagePathOf(row.id, 'fanart', row.matchRev),
      playPath: file === undefined ? null : playPathOf(row.id),
      file: file === undefined ? null : toFileInfo(file),
      chapters: file?.chapters ?? [],
      externalSubtitles: (await this.sidecarsOf(row)).map((sidecar) => ({
        id: sidecar.id,
        language: sidecar.language,
        forced: sidecar.forced,
        format: sidecar.format,
        label: sidecar.label,
        path: subtitlePathOf(row.id, sidecar.id),
      })),
      trickplay:
        file === undefined || this.trickplay === null
          ? null
          : await this.trickplay.request(trickplaySourceOf(row.id, file), trickplayBaseOf(row.id)),
      markers:
        row.kind !== 'episode' || this.markers === null
          ? NO_MARKERS
          : await this.markers.markersOf(
              row.id,
              file === undefined ? null : fileFingerprintOf(file),
            ),
    }
  }

  /**
   * What a signed playback link needs about `itemId` for `userId`: the duration (sets the TTL) and the
   * sidecar ids. `null` when the item is unknown, blocked for them, or has no file.
   */
  async playbackLinkSource(
    userId: string,
    itemId: string,
  ): Promise<{
    readonly durationMs: number | null
    readonly sidecarIds: readonly string[]
  } | null> {
    const row = await this.visibleItem(userId, itemId)
    if (row === undefined) return null
    const catalogued = await this.fileOf(row)
    if (catalogued === null) return null
    return {
      durationMs: catalogued.row.probeOk ? catalogued.row.durationMs : null,
      sidecarIds: (await this.sidecarsOf(row)).map((sidecar) => sidecar.id),
    }
  }

  /** Every season with the files of its episodes, for the markers sweep after a scan. */
  async markerSeasons(): Promise<MarkerSeasonSource[]> {
    const episodes = await this.queryAllItems({ where: { kind: 'episode' } })
    const files = new Map(
      parseRows(FileRowSchema, await queryAll(this.db, FILES, 'path', {}), this.invalid(FILES)).map(
        (file) => [file.path, file] as const,
      ),
    )
    const seasons = new Map<
      string,
      {
        seriesId: string
        seasonNumber: number
        episodes: MarkerSourceEpisode[]
      }
    >()
    for (const episode of episodes) {
      const file = episode.filePath === null ? undefined : files.get(episode.filePath)
      if (
        file === undefined ||
        episode.parentId === null ||
        episode.seasonNumber === null ||
        episode.episodeNumber === null
      )
        continue
      const key = `${episode.parentId}\u0000${episode.seasonNumber}`
      const season = seasons.get(key) ?? {
        seriesId: episode.parentId,
        seasonNumber: episode.seasonNumber,
        episodes: [],
      }
      season.episodes.push({
        itemId: episode.id,
        episodeNumber: episode.episodeNumber,
        path: file.path,
        sizeBytes: file.sizeBytes,
        mtimeMs: file.mtimeMs,
        durationSec: file.probeOk && file.durationMs !== null ? file.durationMs / 1000 : null,
        audio: file.streams
          .filter((stream) => stream.kind === 'audio')
          .map((stream) => ({
            language: stream.language,
            isDefault: stream.isDefault,
          })),
      })
      seasons.set(key, season)
    }
    return [...seasons.values()]
  }

  /** The catalogued file of `itemId` as the trickplay cache sees it; `null` when it has none, or `userId` may not see it. */
  async trickplaySource(userId: string, itemId: string): Promise<TrickplaySource | null> {
    const catalogued = await this.playableFile(userId, itemId)
    return catalogued === null ? null : trickplaySourceOf(itemId, catalogued.row)
  }

  /** Every catalogued file, for the sweep after a scan. */
  async trickplaySources(): Promise<TrickplaySource[]> {
    const items = await this.queryAllItems()
    const files = new Map(
      parseRows(FileRowSchema, await queryAll(this.db, FILES, 'path', {}), this.invalid(FILES)).map(
        (file) => [file.path, file] as const,
      ),
    )
    const sources: TrickplaySource[] = []
    for (const item of items) {
      const file = item.filePath === null ? undefined : files.get(item.filePath)
      if (file !== undefined) sources.push(trickplaySourceOf(item.id, file))
    }
    return sources
  }

  /** The subtitle files next to the video of `itemId`; empty when it has none or no file, or `userId` may not see it. */
  async subtitleSidecars(userId: string, itemId: string): Promise<readonly SubtitleSidecar[]> {
    const row = await this.visibleItem(userId, itemId)
    return row === undefined ? [] : this.sidecarsOf(row)
  }

  private async sidecarsOf(item: ItemRow): Promise<readonly SubtitleSidecar[]> {
    const catalogued = await this.fileOf(item)
    if (catalogued === null) return []
    const beside = discoverSubtitles(catalogued.path, await this.listDir(dirname(catalogued.path)))
    const online = this.online === null ? [] : await this.online.list(item.id)
    return [...beside, ...online]
  }

  /**
   * What an online subtitle search needs about `itemId`; an episode asks by its series' ids. `null`
   * when the item is unknown, or `userId` may not see it. The system's own call names no person: `null`.
   */
  async subtitleLookup(userId: string | null, itemId: string): Promise<SubtitleLookup | null> {
    const item =
      userId === null
        ? (await this.queryItems({ where: { id: itemId }, limit: 1 }))[0]
        : await this.visibleItem(userId, itemId)
    if (item === undefined) return null
    if (item.kind === 'album' || item.kind === 'video') {
      // A video has no online identity: an id-less search would only spend the quota.
      this.logger.info('online subtitle lookup skipped: videos have no online ids', {
        tags: { itemId },
        meta: { kind: item.kind },
      })
      return null
    }
    const parent =
      item.kind === 'episode' && item.parentId !== null
        ? (await this.queryItems({ where: { id: item.parentId }, limit: 1 }))[0]
        : undefined
    const ids = parent ?? item
    return {
      kind: item.kind === 'episode' ? 'episode' : 'movie',
      tmdbId: ids.tmdbId,
      imdbId: ids.imdbId,
      seasonNumber: item.seasonNumber,
      episodeNumber: item.episodeNumber,
      filePath: item.filePath,
    }
  }

  /** The file `userId` may stream for `itemId`, or `null`: the path comes from here, never from the client. */
  async playableFile(userId: string, itemId: string): Promise<PlayableFile | null> {
    const row = await this.visibleItem(userId, itemId)
    return row === undefined ? null : this.fileOf(row)
  }

  private async fileOf(item: ItemRow): Promise<PlayableFile | null> {
    if (item.filePath === null) return null
    const [file] = await this.queryFiles({
      where: { path: item.filePath },
      limit: 1,
    })
    return file === undefined ? null : { path: item.filePath, row: file }
  }

  /**
   * Where an image may come from, best first; none when `userId` may not see the item. A cover that
   * fails falls back to a frame of the file.
   */
  async imageSource(userId: string, itemId: string, which: ImageKind): Promise<ImageSource[]> {
    const item = await this.visibleItem(userId, itemId)
    return item === undefined ? [] : this.imageSourcesOf(item, which)
  }

  /**
   * Where the poster of a title may come from, for the hub itself. No person asks: whoever hands the
   * picture on decides who may read it.
   */
  async posterSources(itemId: string): Promise<ImageSource[]> {
    const [item] = await this.queryItems({ where: { id: itemId }, limit: 1 })
    return item === undefined ? [] : this.imageSourcesOf(item, 'poster')
  }

  /** Where one stored picture value is read from; none for an empty or a foreign one. */
  private coverSources(item: ItemRow, cover: string | null): ImageSource[] {
    if (cover === null) return []
    const local = localCoverPath(cover)
    if (local !== null) return [{ kind: 'local', path: local }]
    if (isRemoteUrl(cover)) return [{ kind: 'remote', url: cover }]
    // A path, or an absolute http URL: both go to the arr door, which fetches only on the arr's own origin.
    if (cover.startsWith('/') || cover.startsWith('http://')) {
      return [{ kind: 'arr', path: cover, sourceId: item.sourceId }]
    }
    this.logger.warn('image skipped: no usable source', {
      tags: { itemId: item.id },
      meta: { reason: 'foreign-origin' },
    })
    return []
  }

  private async imageSourcesOf(item: ItemRow, which: ImageKind): Promise<ImageSource[]> {
    const itemId = item.id
    const personId = personIdOf(which)
    if (personId !== null) {
      // Only a person of THIS item's stored credits, and only the source's https picture: nothing a client names.
      const photo =
        item.details === null || item.details === undefined
          ? null
          : personPhotoOf(item.details, personId)
      return photo !== null && isPersonPhotoUrl(photo) ? [{ kind: 'remote', url: photo }] : []
    }
    const offered = coverOfImageKey(which)
    if (offered !== null) {
      if (offered.coverId !== AUTOMATIC_COVER) {
        const source = this.coverPreviews?.sourceOf(itemId, offered.season, offered.coverId)
        return source === undefined ? [] : this.coverSources(item, source)
      }
      return this.coverSources(
        item,
        item.seasonPosters?.[String(offered.season)] ?? item.posterSource,
      )
    }
    const season = seasonOfImageKey(which)
    const automatic =
      season !== null
        ? (item.seasonPosters?.[String(season)] ?? null)
        : which === 'poster'
          ? item.posterSource
          : item.fanartSource
    const chosen = season === null ? undefined : (await this.chosenCovers(item)).get(season)
    // The automatic picture stands behind a chosen one that no longer reads.
    const out =
      chosen === undefined
        ? this.coverSources(item, automatic)
        : [...this.coverSources(item, chosen.source), ...this.coverSources(item, automatic)]
    if (which === 'poster' && isPlayableKind(item) && item.filePath !== null) {
      const [file] = await this.queryFiles({
        where: { path: item.filePath },
        limit: 1,
      })
      if (file !== undefined) {
        out.push({
          kind: 'frame',
          filePath: item.filePath,
          durationMs: file.durationMs,
        })
      }
    }
    return out
  }

  // ── watchlist ─────────────────────────────────────────────────────────

  /** The ids on the caller's watchlist, the latest added first; an id may name nothing any more. */
  async watchlistIds(userId: string): Promise<string[]> {
    const entries = await queryAll(this.db, WATCHLIST, 'itemId', { where: { userId } })
    return parseRows(WatchlistRowSchema, entries, this.invalid(WATCHLIST))
      .toSorted((a, b) => b.addedAt - a.addedAt || a.itemId.localeCompare(b.itemId))
      .map((entry) => entry.itemId)
  }

  /** Put a series or a movie on the caller's watchlist, or take it off. Idempotent; an episode is refused. */
  setWatchlisted(userId: string, itemId: string, on: boolean): Promise<{ readonly on: boolean }> {
    return this.locked(`watchlist\u0000${userId}\u0000${itemId}`, async () => {
      const item = await this.requirePlayable(userId, itemId)
      if (item.kind === 'episode' || item.kind === 'album' || item.kind === 'video') {
        throw new WatchlistKindError(itemId, item.kind)
      }
      if (!on) {
        await this.db.deleteWhere(WATCHLIST, { where: { userId, itemId } })
        return { on: false }
      }
      const [held] = await this.queryWatchlist({
        where: { userId, itemId },
        limit: 1,
      })
      if (held === undefined) {
        await this.db.upsertMany(
          WATCHLIST,
          ['userId', 'itemId'],
          [{ userId, itemId, addedAt: this.now() }],
        )
      }
      return { on: true }
    })
  }

  // ── details ───────────────────────────────────────────────────────────

  /** Genres, runtime, rating, crew and cast of one item, in the reader's language; empty when nothing was fetched. */
  async getItemDetails(
    userId: string,
    itemId: string,
    language?: string,
  ): Promise<MediaItemDetails | null> {
    const row = await this.visibleItem(userId, itemId)
    if (row === undefined) return null
    const details = row.details ?? EMPTY_DETAILS
    const person = (entry: StoredPerson): MediaPerson => ({
      id: entry.id,
      name: entry.name,
      photoPath:
        entry.photo === null || !isPersonPhotoUrl(entry.photo)
          ? null
          : imagePathOf(row.id, personImageKey(entry.id)),
    })
    const member = (entry: StoredCast): MediaCastMember => ({
      ...person(entry),
      character: entry.character,
      order: entry.order,
    })
    return {
      itemId: row.id,
      genres: [...genresIn(details.genres, language, this.serverLanguage())],
      runtimeMinutes: details.runtimeMinutes,
      certification: details.certification,
      creators: details.creators.map(person),
      directors: details.directors.map(person),
      writers: details.writers.map(person),
      cast: details.cast.map(member),
      guestStars: details.guestStars.map(member),
      trailerUrl: trailerUrlOf(details),
    }
  }

  // ── progress ──────────────────────────────────────────────────────────

  /** Serialise the read-compare-write of one (user, item) so two writes of one person cannot interleave. */
  private async locked<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve()
    const next = previous.then(run, run)
    this.locks.set(key, next)
    try {
      return await next
    } finally {
      if (this.locks.get(key) === next) this.locks.delete(key)
    }
  }

  async getProgress(userId: string, itemId: string): Promise<MediaProgress | null> {
    if ((await this.visibleItem(userId, itemId)) === undefined) return null
    const [row] = await this.queryProgress({
      where: { userId, itemId },
      limit: 1,
    })
    return row === undefined ? null : toProgress(row, this.now())
  }

  /** Write `next` unless the stored row is NEWER; answer the row that holds. Last write wins on the client clock. */
  private async writeIfNewer(
    userId: string,
    next: ProgressRow,
    seriesId: string | null = null,
  ): Promise<MediaProgress> {
    return (await this.writeIfNewerOutcome(userId, next, seriesId)).progress
  }

  /**
   * The write that lands is stamped with the hub's clock (`receivedAt`), and it ends what the
   * person removed from continue watching there: the title's own mark and, with `seriesId`, its series'.
   */
  private async writeIfNewerOutcome(
    userId: string,
    next: ProgressRow,
    seriesId: string | null = null,
  ): Promise<{ readonly progress: MediaProgress; readonly written: boolean }> {
    const outcome = await this.storeIfNewer(userId, next)
    if (outcome.receivedAt !== null) {
      const keys = seriesId === null ? [next.itemId] : [next.itemId, seriesId]
      await this.dropContinueMarks(userId, keys, outcome.receivedAt)
    }
    return outcome
  }

  private storeIfNewer(
    userId: string,
    next: ProgressRow,
  ): Promise<{
    readonly progress: MediaProgress
    readonly written: boolean
    /** When the hub took the write; `null` for one that lost to a newer row. */
    readonly receivedAt: number | null
  }> {
    return this.locked(`${userId}\u0000${next.itemId}`, async () => {
      const [stored] = await this.queryProgress({
        where: { userId, itemId: next.itemId },
        limit: 1,
      })
      if (stored !== undefined && stored.updatedAt >= next.updatedAt) {
        this.logger.debug('progress write ignored: a newer one is stored', {
          tags: { itemId: next.itemId },
          meta: { stored: stored.updatedAt, incoming: next.updatedAt },
        })
        return { progress: toProgress(stored, this.now()), written: false, receivedAt: null }
      }
      const receivedAt = this.now()
      const landed: ProgressRow = { ...next, receivedAt }
      await this.db.upsertMany(PROGRESS, ['userId', 'itemId'], [{ ...landed }])
      return { progress: toProgress(landed, receivedAt), written: true, receivedAt }
    })
  }

  /**
   * Bring in a place another system held, on THAT system's clock: written only when nothing equal or
   * newer is stored, so a re-run changes nothing and a newer Dominevo position survives.
   * With `dryRun` nothing is written; the answer says what would have been.
   */
  async importProgress(
    userId: string,
    next: {
      readonly itemId: string
      readonly positionMs: number
      readonly durationMs: number
      readonly updatedAt: number
      readonly watched: boolean
    },
    dryRun: boolean,
  ): Promise<boolean> {
    const row: ProgressRow = { userId, ...next, deviceId: null, deviceName: null }
    if (!dryRun) return (await this.writeIfNewerOutcome(userId, row)).written
    const [stored] = await this.queryProgress({
      where: { userId, itemId: next.itemId },
      limit: 1,
    })
    return stored === undefined || stored.updatedAt < next.updatedAt
  }

  private async requirePlayable(userId: string, itemId: string): Promise<ItemRow> {
    const item = await this.visibleItem(userId, itemId)
    if (item === undefined) throw new Error(`unknown item ${itemId}`)
    return item
  }

  async setProgress(
    userId: string,
    input: {
      itemId: string
      positionMs: number
      durationMs: number
      updatedAt: number
      /** The device writing; it is stored in the same row as the position, never apart from it. */
      device?: MediaProgressDevice
      /** Whether playback goes on after this write; absent from an app that does not say. */
      playing?: boolean
    },
  ): Promise<MediaProgress> {
    const item = await this.requirePlayable(userId, input.itemId)
    if (!isPlayableKind(item)) throw new Error('progress belongs to a movie, an episode or a video')
    return this.writeIfNewer(
      userId,
      {
        userId,
        itemId: input.itemId,
        positionMs: input.positionMs,
        durationMs: input.durationMs,
        updatedAt: input.updatedAt,
        watched: isWatched(input.positionMs, input.durationMs),
        deviceId: input.device?.id ?? null,
        deviceName: input.device?.name ?? null,
        playing: input.playing ?? null,
      },
      item.kind === 'episode' ? item.parentId : null,
    )
  }

  async markWatched(
    userId: string,
    input: { itemId: string; watched?: boolean; updatedAt: number },
  ): Promise<MediaProgress> {
    const item = await this.requirePlayable(userId, input.itemId)
    const watched = input.watched ?? true
    const targets = isParentKind(item)
      ? await this.visible(userId, await this.episodesOf(item.id))
      : [item]
    let last: MediaProgress | null = null
    for (const target of targets) {
      const stored = await this.getProgress(userId, target.id)
      const [file] =
        target.filePath === null
          ? []
          : await this.queryFiles({
              where: { path: target.filePath },
              limit: 1,
            })
      const durationMs = file?.durationMs ?? stored?.durationMs ?? 0
      last = await this.writeIfNewer(
        userId,
        {
          userId,
          itemId: target.id,
          positionMs: watched ? durationMs : 0,
          durationMs,
          updatedAt: input.updatedAt,
          watched,
          // a mark is the person's word, not a position a device left
          deviceId: null,
          deviceName: null,
        },
        target.kind === 'episode' ? target.parentId : null,
      )
    }
    return (
      last ?? {
        itemId: item.id,
        positionMs: 0,
        durationMs: 0,
        updatedAt: input.updatedAt,
        watched,
      }
    )
  }

  /**
   * What to watch next, latest first: every episode or movie started and not finished, and, for a series
   * whose latest progress row is a FINISHED episode, the episode after it (`upNext`, position 0) when it
   * exists, is visible and is not watched. A series with any started episode shows only that one.
   */
  async listContinue(
    userId: string,
    limit?: number,
    language?: string,
  ): Promise<MediaContinueEntry[]> {
    const wanted = limit ?? CONTINUE_DEFAULT_LIMIT
    const entries: MediaContinueEntry[] = []
    for await (const { item, row, upNext } of this.continueRows(
      userId,
      wanted * CONTINUE_OVERFETCH,
    )) {
      const [summary] = await this.summaries([item], userId, language)
      if (summary === undefined) continue
      entries.push({
        item: summary,
        progress: upNext
          ? {
              itemId: item.id,
              positionMs: 0,
              durationMs: 0,
              updatedAt: row.updatedAt,
              watched: false,
            }
          : toProgress(row, this.now()),
        upNext,
      })
      if (entries.length >= wanted) break
    }
    return entries
  }

  /**
   * Every title {@link listContinue} draws from, past any limit: a series for its episodes, an album
   * for its videos, each with when it was last watched there.
   */
  async continueTitles(userId: string): Promise<ReadonlyMap<string, number>> {
    const out = new Map<string, number>()
    for await (const { item, row } of this.continueRows(userId, CONTINUE_ALL_WINDOW)) {
      const titleId = item.parentId ?? item.id
      if (!out.has(titleId)) out.set(titleId, row.updatedAt)
    }
    return out
  }

  /** The one rule of continue watching, latest first; `window` is how many positions are read at a time. */
  private async *continueRows(userId: string, window: number): AsyncGenerator<ContinueRow> {
    /** Series whose latest row was already seen: only that row decides whether the series offers an up-next. */
    const decided = new Set<string>()
    const hidden = await this.continueRemovals(userId)
    // Two reads of the continue index (started, finished), merged latest first and paged for as long as they are asked for.
    const started = this.progressStream(userId, false, window)
    const finished = this.progressStream(userId, true, window)
    let nextStarted = await started.next()
    let nextFinished = await finished.next()
    while (!nextStarted.done || !nextFinished.done) {
      const takeStarted =
        !nextStarted.done &&
        (nextFinished.done || nextStarted.value.row.updatedAt >= nextFinished.value.row.updatedAt)
      const current = takeStarted ? nextStarted : nextFinished
      if (current.done) break
      if (takeStarted) nextStarted = await started.next()
      else nextFinished = await finished.next()
      const { row, item } = current.value
      // A finished special neither offers an up-next nor hides the one a regular episode earned.
      if (row.watched && item.seasonNumber === 0) continue
      const seriesId = item.kind === 'episode' ? item.parentId : null
      const first = seriesId !== null && !decided.has(seriesId)
      if (seriesId !== null) decided.add(seriesId)
      // Removed by the person, and no position reached the hub since: both times are the hub's own.
      const hiddenAt = hidden.get(seriesId ?? item.id)
      if (hiddenAt !== undefined && (row.receivedAt ?? 0) <= hiddenAt) continue
      if (!row.watched) {
        if (row.positionMs > 0) yield { item, row, upNext: false }
      } else if (first && seriesId !== null) {
        const next = await this.upNextAfter(userId, seriesId, item)
        if (next !== null) yield { item: next, row, upNext: true }
      }
    }
  }

  /** What `userId` took out of continue watching: when, on the hub's clock, per key (a series id, else an item id). */
  async continueRemovals(userId: string): Promise<ReadonlyMap<string, number>> {
    const rows = parseRows(
      ContinueHiddenRowSchema,
      await queryAll(this.db, CONTINUE_HIDDEN, 'key', { where: { userId } }),
      this.invalid(CONTINUE_HIDDEN),
    )
    return new Map(rows.map((row) => [row.key, row.hiddenAt]))
  }

  /**
   * Take a title out of the caller's continue watching: a series whole (named by itself or by any
   * episode), a movie or a video by its id. No position and no watched mark is touched: only the
   * hub's time of the removal is noted, and a position the hub receives after it lists the title
   * again. Nothing started there, or an item the caller cannot see: `dismissed` is false.
   */
  async dismissContinue(userId: string, itemId: string): Promise<{ readonly dismissed: boolean }> {
    const item = await this.visibleItem(userId, itemId)
    if (item === undefined) return { dismissed: false }
    const key = item.kind === 'episode' ? (item.parentId ?? item.id) : item.id
    const targets =
      item.kind === 'episode' || item.kind === 'series' ? await this.episodesOf(key) : [item]
    if (targets.length === 0) return { dismissed: false }
    return this.locked(continueLock(userId, key), async () => {
      const mine = await this.queryProgress({
        where: { userId },
        whereIn: { itemId: idList(targets) },
        limit: 1,
      })
      if (mine.length === 0) return { dismissed: false }
      const hiddenAt = this.now()
      await this.db.upsertMany(CONTINUE_HIDDEN, ['userId', 'key'], [{ userId, key, hiddenAt }])
      this.logger.info('a title was taken out of continue watching', {
        tags: { itemId },
        meta: { key, hiddenAt },
      })
      return { dismissed: true }
    })
  }

  /**
   * Delete the removal marks a position received at `receivedAt` made useless. One read for the
   * common case (nothing was removed there); a mark is deleted under the lock its writer holds, and
   * only when it is older than the position, so a removal asked meanwhile stands.
   */
  private async dropContinueMarks(
    userId: string,
    keys: readonly string[],
    receivedAt: number,
  ): Promise<void> {
    const marked = parseRows(
      ContinueHiddenRowSchema,
      await this.db.query(CONTINUE_HIDDEN, { where: { userId }, whereIn: { key: [...keys] } }),
      this.invalid(CONTINUE_HIDDEN),
    )
    for (const { key } of marked) {
      await this.locked(continueLock(userId, key), async () => {
        const [row] = parseRows(
          ContinueHiddenRowSchema,
          await this.db.query(CONTINUE_HIDDEN, { where: { userId, key }, limit: 1 }),
          this.invalid(CONTINUE_HIDDEN),
        )
        if (row === undefined || row.hiddenAt >= receivedAt) return
        await this.db.deleteWhere(CONTINUE_HIDDEN, { where: { userId, key } })
      })
    }
  }

  // ── what a person chose about playback ────────────────────────────────

  getPlaybackPrefs(userId: string): Promise<MediaPlaybackPrefs> {
    return this.prefs.get(userId)
  }

  setPlaybackPrefs(
    userId: string,
    values: MediaPlaybackPrefsPatch,
    onlyUnset = false,
  ): Promise<MediaPlaybackPrefs> {
    return this.prefs.set(userId, values, onlyUnset)
  }

  private async requireSeries(userId: string, seriesId: string): Promise<void> {
    const item = await this.visibleItem(userId, seriesId)
    if (item === undefined || item.kind !== 'series') throw new Error(`unknown series ${seriesId}`)
  }

  /** The languages the caller chose inside a series; nothing (every field `null`) for one they cannot see. */
  async getSeriesLanguage(userId: string, seriesId: string): Promise<MediaSeriesLanguage> {
    if ((await this.visibleItem(userId, seriesId)) === undefined) return NO_SERIES_LANGUAGE
    return this.prefs.getSeriesLanguage(userId, seriesId)
  }

  async setSeriesLanguage(
    userId: string,
    seriesId: string,
    patch: SeriesLanguagePatch,
  ): Promise<MediaSeriesLanguage> {
    await this.requireSeries(userId, seriesId)
    return this.prefs.setSeriesLanguage(userId, seriesId, patch)
  }

  /** One user's progress rows of one kind (started or finished), latest first, as rows whose item the caller can see. */
  private async *progressStream(
    userId: string,
    watched: boolean,
    window: number,
  ): AsyncGenerator<{ row: ProgressRow; item: ItemRow }> {
    const cap = watched ? CONTINUE_FINISHED_MAX_ROWS : Number.POSITIVE_INFINITY
    for (let offset = 0; offset < cap; offset += window) {
      const rows = await this.queryProgress({
        where: { userId, watched },
        orderBy: { field: 'updatedAt', direction: 'desc' },
        limit: Math.min(window, cap - offset),
        offset,
      })
      if (rows.length === 0) return
      const items = new Map(
        (
          await this.visible(
            userId,
            await this.queryItems({
              whereIn: { id: rows.map((row) => row.itemId) },
            }),
          )
        ).map((item) => [item.id, item]),
      )
      for (const row of rows) {
        const item = items.get(row.itemId)
        if (item !== undefined) yield { row, item }
      }
      if (rows.length < window) return
    }
  }

  /**
   * The episode after `finished` in its series (the same season, else the first of the next season with
   * episodes; season 0 never) that has a file, when the caller can see it and has not watched it, and has no started
   * episode in the series: otherwise `null`.
   */
  private async upNextAfter(
    userId: string,
    seriesId: string,
    finished: ItemRow,
  ): Promise<ItemRow | null> {
    const season = finished.seasonNumber ?? 0
    const episodes = (await this.visible(userId, await this.episodesOf(seriesId))).filter(
      (episode) => (episode.seasonNumber ?? 0) > 0,
    )
    const playable = episodes.filter((episode) => episode.filePath !== null)
    const mine = await this.queryProgress({
      where: { userId },
      whereIn: { itemId: idList(episodes) },
    })
    if (mine.some((row) => !row.watched && row.positionMs > 0)) return null
    const order = (episode: ItemRow): readonly [number, number] => [
      episode.seasonNumber ?? 0,
      episode.episodeNumber ?? 0,
    ]
    const after = playable
      .filter((episode) => {
        const [s, e] = order(episode)
        return s > season || (s === season && e > (finished.episodeNumber ?? 0))
      })
      .toSorted((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1])[0]
    if (after === undefined) return null
    return mine.some((row) => row.itemId === after.id && row.watched) ? null : after
  }
}

function trickplaySourceOf(itemId: string, file: FileRow): TrickplaySource {
  const video = file.streams.find((stream) => stream.kind === 'video')
  return {
    itemId,
    path: file.path,
    sizeBytes: file.sizeBytes,
    mtimeMs: file.mtimeMs,
    durationMs: file.probeOk ? file.durationMs : null,
    width: video?.width ?? null,
    height: video?.height ?? null,
  }
}

async function defaultListDir(dir: string): Promise<DirListing> {
  try {
    return new Map((await readdir(dir)).map((name) => [name.toLowerCase(), name]))
  } catch {
    return new Map()
  }
}

/** The lock a removal from continue watching and the deletion of its mark share. */
function continueLock(userId: string, key: string): string {
  return `continue\u0000${userId}\u0000${key}`
}

/**
 * `now` is the hub's clock: a position a device signed is `recent` while the hub received it
 * within the time a playing device stays silent between two writes. A write that says the
 * device stopped ends it at once; one that does not say (an older app) is judged by arrival alone.
 */
function toProgress(row: ProgressRow, now: number): MediaProgress {
  return {
    itemId: row.itemId,
    positionMs: row.positionMs,
    durationMs: row.durationMs,
    updatedAt: row.updatedAt,
    watched: row.watched,
    device:
      row.deviceId === null || row.deviceId === undefined
        ? null
        : { id: row.deviceId, name: row.deviceName ?? null },
    recent:
      !row.watched &&
      typeof row.deviceId === 'string' &&
      // the device said it stopped (pause, exit, end): not playing, however fresh the write
      row.playing !== false &&
      typeof row.receivedAt === 'number' &&
      now - row.receivedAt <= PROGRESS_PLAYING_WINDOW_MS,
  }
}

function toFileInfo(file: FileRow): LibraryFileInfo {
  return {
    container: file.container,
    sizeBytes: file.sizeBytes,
    durationMs: file.durationMs,
    streams: streamsOf(file),
    probed: file.probeOk,
  }
}

/** The recent-row entry of `row`: `new`, or `newEpisodes` with the batch's size and its first episode. */
function recentEntry(
  row: ItemRow,
  summary: MediaItemSummary | undefined,
  batch: readonly ItemRow[],
): MediaRecentEntry {
  if (summary === undefined) throw new Error(`no summary was built for ${row.id}`)
  const [first] = [...batch].sort(
    (a, b) =>
      (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0) ||
      (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0) ||
      // An album's batch opens on its newest video.
      (b.publishedAt ?? 0) - (a.publishedAt ?? 0),
  )
  // A series that moved up for its episodes keeps that reason even when those episodes are gone
  // from the library (a removed file, a source that answered short): no count, no episode to open.
  if (first === undefined) {
    const moved = isParentKind(row) && row.recentAt != null && row.recentAt > row.addedAt
    return {
      ...summary,
      reason: moved ? 'newEpisodes' : 'new',
      newEpisodeCount: null,
      targetEpisode: null,
    }
  }
  return {
    ...summary,
    reason: 'newEpisodes',
    newEpisodeCount: batch.length,
    targetEpisode: {
      itemId: first.id,
      seasonNumber: first.seasonNumber,
      episodeNumber: first.episodeNumber,
    },
  }
}

/** A row that plays: a movie, an episode, a video. A series and an album only hold others. */
function isPlayableKind(row: Pick<ItemRow, 'kind'>): boolean {
  return row.kind === 'movie' || row.kind === 'episode' || row.kind === 'video'
}

/** A row whose children are its content: a series (episodes) and an album (videos). */
function isParentKind(row: Pick<ItemRow, 'kind'>): boolean {
  return row.kind === 'series' || row.kind === 'album'
}

function chunksOf<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function toSummary(
  row: ItemRow,
  file: FileRow | undefined,
  progress: MediaProgress | null,
  title: string,
  watchlisted?: boolean,
): MediaItemSummary {
  return {
    id: row.id,
    kind: row.kind,
    title,
    year: row.year,
    seriesId: row.kind === 'episode' ? row.parentId : null,
    albumId: row.kind === 'video' ? row.parentId : null,
    publishedAt: row.publishedAt ?? null,
    seasonNumber: row.seasonNumber,
    episodeNumber: row.episodeNumber,
    posterPath: posterPathOf(row, file !== undefined),
    addedAt: row.addedAt,
    durationMs: file?.durationMs ?? null,
    playable: isPlayableKind(row) && file !== undefined,
    progress,
    ...(watchlisted === undefined ? {} : { watchlisted }),
  }
}
