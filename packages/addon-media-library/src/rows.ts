import { z } from 'zod'
import { AnnouncedSeasonSchema } from './announced-seasons.js'
import type { DbCollectionDeclaration } from './db.js'
import { FILE_DECLARATIONS } from './files/declarations.js'
import { OFFLINE_DECLARATIONS } from './offline/declarations.js'
import { MATCHES_DECLARATION } from './match-cache.js'
import { PERSON_NAMES_DECLARATION } from './person-names.js'
import { ItemDetailsSchema } from './item-details.js'
import { TranslationMapSchema } from './metadata.js'
import {
  MediaMatchSourceSchema,
  LibraryStreamSchema,
  type LibraryStream,
  MediaAgeStepSchema,
  MediaChapterSchema,
  MediaItemKindSchema,
} from '@dominevo/types'

/** The collections live in the shared settings database; the closed `database` enum has no media file. */
export const ITEMS = 'media-library:items'
export const FILES = 'media-library:files'
export const PROGRESS = 'media-library:progress'
export const PINS = 'media-library:pins'
export const FOLDER_PINS = 'media-library:folder-pins'
export const WATCHLIST = 'media-library:watchlist'
export const CONTINUE_HIDDEN = 'media-library:continue-hidden'
export const PLAYBACK_PREFS = 'media-library:playback-prefs'
export const SERIES_LANGUAGE = 'media-library:series-language'
export const BLOCKS = 'media-library:blocks'
export const AGE_LIMITS = 'media-library:age-limits'
export const MARKERS = 'media-library:markers'
export const FOLLOWED = 'media-library:followed'
export const FOLLOWED_EPISODES = 'media-library:followed-episodes'
export const FOLLOWED_COLLECTIONS = 'media-library:collections'
export const COLLECTION_PARTS = 'media-library:collection-parts'
export const STOPPED_MOVIES = 'media-library:stopped-movies'
export const MOVIE_FACTS = 'media-library:movie-facts'
/** The title a person chose for a film or a series, by item id. */
export const CHOSEN_MATCHES = 'media-library:chosen-matches'

/** What a source said an item was, before anything was looked up: a choice is made about that. */
export const SourceSaysSchema = z.object({
  tmdbId: z.number().int().nullable(),
  tvdbId: z.number().int().nullable(),
  title: z.string(),
  year: z.number().int().nullable(),
})
export type SourceSays = z.infer<typeof SourceSaysSchema>

export const SEASON_COVERS = 'media-library:season-covers'

/** The picture an administrator put on one season; it wins over every source. */
export const SeasonCoverRowSchema = z.object({
  itemId: z.string(),
  season: z.number().int().nonnegative(),
  /** The title it was chosen for: another match of the item does not take it. */
  tmdbId: z.number().int().nullable(),
  /** The same forms as `posterSource`: a `local:` path or an https URL. Never handed to a client. */
  source: z.string(),
  chosenBy: z.string(),
  chosenAt: z.number().int(),
})
export type SeasonCoverRow = z.infer<typeof SeasonCoverRowSchema>

/** Item row: one series, movie, episode, album or video of the catalogue. */
export const ItemRowSchema = z.object({
  id: z.string(),
  kind: MediaItemKindSchema,
  parentId: z.string().nullable(),
  title: z.string(),
  sortTitle: z.string(),
  titleFold: z.string(),
  year: z.number().int().nullable(),
  seasonNumber: z.number().int().nullable(),
  episodeNumber: z.number().int().nullable(),
  overview: z.string().nullable(),
  /** The title and overview in other languages; absent on a row written before they were kept. */
  translations: TranslationMapSchema.nullish(),
  /** Genres, rating, crew and cast; absent on a row written before they were kept, `null` when no source gave any. */
  details: ItemDetailsSchema.nullish(),
  tvdbId: z.number().int().nullable(),
  tmdbId: z.number().int().nullable(),
  imdbId: z.string().nullable(),
  /** Where the poster comes from: an arr-relative path, or `null`. Never handed to a client. */
  posterSource: z.string().nullable(),
  fanartSource: z.string().nullable(),
  /** Series only: a poster source per season number (a `local:` path or an https URL), the same forms as `posterSource`. */
  seasonPosters: z.record(z.string(), z.string()).nullish(),
  /** Which source owns the item (`arr-series`, `arr-movies`, `folder`). */
  sourceId: z.string(),
  filePath: z.string().nullable(),
  /** Videos only: when it was published, ms since epoch. `null` on every other kind. */
  publishedAt: z.number().int().nullish(),
  /** Series, movies, albums and loose videos are listed; an episode or an album's video is reached through its parent. */
  topLevel: z.boolean(),
  addedAt: z.number().int(),
  /**
   * Top-level rows only: the later of the row's own `addedAt` and its newest episode's. The home
   * "recently added" row orders by it. `null` on an episode, and on a top-level row written before the
   * column existed (the store backfills it from the stored `addedAt` values at init).
   */
  recentAt: z.number().int().nullish(),
  /** The last scan that saw it. */
  seenAt: z.number().int(),
  /** Series and movies: where the matched title came from; absent on a row written before it was kept. */
  matchSource: MediaMatchSourceSchema.nullish(),
  /** Set when a person changes the match: the picture paths carry it, so no cached picture is served again. */
  matchRev: z.number().int().nullish(),
  /** Series and movies: what the source said at the last scan; absent on a row written before it was kept. */
  sourceSays: SourceSaysSchema.nullish(),
})
export type ItemRow = z.infer<typeof ItemRowSchema>

export const ChosenMatchRowSchema = z.object({
  itemId: z.string(),
  kind: z.enum(['series', 'movie']),
  tmdbId: z.number().int().positive(),
  chosenBy: z.string(),
  chosenAt: z.number().int(),
  /** What the source said the item was when it was chosen; absent until a scan has said. */
  sourceSays: SourceSaysSchema.nullish(),
  /** Since when the library no longer holds the item; `null` while it does. */
  goneAt: z.number().int().nullish(),
})
export type ChosenMatchRow = z.infer<typeof ChosenMatchRowSchema>

/** An admin hid one series or movie from one user: the item and everything under it disappears for them. */
export const BlockRowSchema = z.object({
  userId: z.string(),
  itemId: z.string(),
  /** Only a record: a row whose time cannot be read still hides its title from its person. */
  blockedAt: z.number().int().catch(0),
})
export type BlockRow = z.infer<typeof BlockRowSchema>

/**
 * A hidden-title row as far as it can be read. The store hands text that is JSON back as the value it
 * stands for, so a damaged key arrives as a list or an object: `null` here.
 */
export interface StoredBlock {
  readonly userId: string | null
  readonly itemId: string | null
}

export function storedBlockOf(row: Readonly<Record<string, unknown>>): StoredBlock {
  const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)
  return { userId: textOf(row['userId']), itemId: textOf(row['itemId']) }
}

/** The age limit of one person, as an administrator set it; a person without a row has none. */
export const AgeLimitRowSchema = z.object({
  userId: z.string(),
  /** `null`: no limit now, and the row only remembers the switch. */
  maxAge: MediaAgeStepSchema.nullable(),
  showUnrated: z.boolean(),
  setAt: z.number().int(),
})

/** A stream as it is stored: a row probed before titles were read has neither of the two. */
const StoredStreamSchema = LibraryStreamSchema.extend({
  title: z.string().nullable().optional(),
  isHearingImpaired: z.boolean().optional(),
})

/** One probed (or not yet probed) file, keyed by path. */
export const FileRowSchema = z.object({
  path: z.string(),
  sizeBytes: z.number().int(),
  mtimeMs: z.number().int(),
  probedAt: z.number().int(),
  probeOk: z.boolean(),
  container: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  streams: z.array(StoredStreamSchema),
  /** Absent on a row probed before chapters were read: the next scan probes it again. */
  chapters: z.array(MediaChapterSchema).nullish(),
  probeError: z.string().nullable(),
})
export type FileRow = z.infer<typeof FileRowSchema>

/** The streams of a stored file as everything outside the table reads them. */
export function streamsOf(row: Pick<FileRow, 'streams'>): LibraryStream[] {
  return row.streams.map((stream) => ({
    ...stream,
    title: stream.title ?? null,
    isHearingImpaired: stream.isHearingImpaired ?? false,
  }))
}

/** True for a file probed before the titles of its tracks were read. */
export function lacksTrackTitles(row: Pick<FileRow, 'streams'>): boolean {
  return row.streams.some((stream) => stream.title === undefined)
}

/** True when two audio or two subtitle tracks share a language: only their titles tell them apart. */
export function hasTracksAlike(row: Pick<FileRow, 'streams'>): boolean {
  const told = row.streams
    .filter((stream) => stream.kind === 'audio' || stream.kind === 'subtitle')
    .map((stream) => `${stream.kind}:${stream.language ?? ''}`)
  return new Set(told).size < told.length
}

/**
 * An identity pinned onto an item from outside the catalogue sources: `plex` (an import) or `manual`
 * (an admin's identify; wins over `plex`). It outlives a rescan and never replaces an id the arr or
 * a local NFO supplied.
 */
export const PIN_SOURCES = ['plex', 'manual'] as const
export const PinSourceSchema = z.enum(PIN_SOURCES)
export type PinSource = z.infer<typeof PinSourceSchema>

/**
 * A folder (or a movie file) pinned to external ids: the scanner asks the providers for these ids
 * instead of parsing the folder name. `arr` rows come from the follow import, `manual` ones from an admin.
 */
export const FolderPinRowSchema = z.object({
  path: z.string(),
  source: z.enum(['arr', 'manual']),
  kind: z.enum(['series', 'movie']),
  tvdbId: z.number().int().nullable(),
  tmdbId: z.number().int().nullable(),
  pinnedAt: z.number().int(),
})
export type FolderPinRow = z.infer<typeof FolderPinRowSchema>

export const PinRowSchema = z.object({
  itemId: z.string(),
  source: PinSourceSchema,
  kind: MediaItemKindSchema,
  tvdbId: z.number().int().nullable(),
  tmdbId: z.number().int().nullable(),
  imdbId: z.string().nullable(),
  pinnedAt: z.number().int(),
})
export type PinRow = z.infer<typeof PinRowSchema>

export const ProgressRowSchema = z.object({
  userId: z.string(),
  itemId: z.string(),
  positionMs: z.number().int(),
  durationMs: z.number().int(),
  updatedAt: z.number().int(),
  watched: z.boolean(),
  /** The device that wrote the position; absent on a row written before it was kept. */
  deviceId: z.string().nullish(),
  deviceName: z.string().nullish(),
  /**
   * When the hub received this write, on the HUB's clock (`updatedAt` is the device's). Absent on
   * a row written before it was kept: such a row arrived before anything it is compared with.
   */
  receivedAt: z.number().int().nullish(),
  /**
   * What the device said of itself with this write: `false` when it stopped (pause, exit, end).
   * Absent when the app did not say, and on a row no device wrote.
   */
  playing: z.boolean().nullish(),
})
export type ProgressRow = z.infer<typeof ProgressRowSchema>

/**
 * One title a person took out of continue watching. `key` is the series id for an episode, else the
 * item id; `hiddenAt` is when the hub was asked, on the hub's clock. It is compared with the time
 * the hub RECEIVED a position (`receivedAt`), never with a device's clock: a position that arrived
 * later lists the title again, and the row is then deleted.
 */
export const ContinueHiddenRowSchema = z.object({
  userId: z.string(),
  key: z.string(),
  hiddenAt: z.number().int(),
})
export type ContinueHiddenRow = z.infer<typeof ContinueHiddenRowSchema>

/** A person's playback preferences; a column is `null` until the person chose it. */
export const PlaybackPrefsRowSchema = z.object({
  userId: z.string(),
  autoplayNext: z.boolean().nullish(),
  stillWatching: z.boolean().nullish(),
  stillWatchingAfter: z.number().int().nullish(),
  introSkip: z.string().nullish(),
  audioLanguage: z.string().nullish(),
  subtitleLanguage: z.string().nullish(),
  /** A `MediaSubtitleLook`; read through its schema. */
  subtitleLook: z.unknown(),
  updatedAt: z.number().int(),
})
export type PlaybackPrefsRow = z.infer<typeof PlaybackPrefsRowSchema>

/** The languages a person chose inside one series. */
export const SeriesLanguageRowSchema = z.object({
  userId: z.string(),
  seriesId: z.string(),
  audioLanguage: z.string().nullish(),
  subtitleMode: z.string().nullish(),
  subtitleLanguage: z.string().nullish(),
  updatedAt: z.number().int(),
})
export type SeriesLanguageRow = z.infer<typeof SeriesLanguageRowSchema>

/** One series or movie a person put on their watchlist. */
export const WatchlistRowSchema = z.object({
  userId: z.string(),
  itemId: z.string(),
  addedAt: z.number().int(),
})
export type WatchlistRow = z.infer<typeof WatchlistRowSchema>

/**
 * The intro and ending markers of one episode, with what they were computed from: the season's file
 * fingerprint (a changed episode file recomputes the whole season) and this episode's own file fingerprint
 * (a row that no longer matches its file is never served).
 */
export const MarkerRowSchema = z.object({
  itemId: z.string(),
  seasonFingerprint: z.string(),
  fileFingerprint: z.string(),
  introStartSec: z.number().nullable(),
  introEndSec: z.number().nullable(),
  creditsStartSec: z.number().nullable(),
  /** The audio language read for the whole season (`und` when the streams name none). */
  audioTrack: z.string().nullable(),
  /** The detectors that decided a marker, joined by `+` (`audio`, `audio+video-credits`); `null` when none did. */
  source: z.string().nullable(),
  /** A per-episode detector could not read this episode: the next sweep runs that detector again, alone. */
  detectorsPending: z.boolean(),
  computedAt: z.number().int(),
})
export type MarkerRow = z.infer<typeof MarkerRowSchema>

/**
 * One followed series, household-wide. The id is the library series id when the series was on disk at
 * follow time, else `tmdb:<tmdbId>`; the library series is resolved at read time (by id, then by TMDB id).
 */
export const FollowedRowSchema = z.object({
  id: z.string(),
  /** Series: the announced seasons; `null` while they were never read. */
  announced: z.array(AnnouncedSeasonSchema).nullish(),
  /** Series: the library numbers it another way than the catalogue, so its seasons do too. */
  numberedElsewhere: z.boolean().nullish(),
  tmdbId: z.number().int(),
  title: z.string(),
  year: z.number().int().nullable(),
  /** The first season wanted; 1 is every season. */
  fromSeason: z.number().int(),
  createdAt: z.number().int(),
  /** `movie` for a followed movie; absent or `series` (a row written before movies) is a series. */
  kind: z.enum(['series', 'movie']).nullish(),
  /** Movies: `YYYY-MM-DD` of the home release, from which the movie is out; `null` while TMDB holds none. */
  homeDate: z.string().nullish(),
  /** Movies: `YYYY-MM-DD` in cinemas. */
  cinemaDate: z.string().nullish(),
  /**
   * Movies: when both dates were last fetched, ms since epoch. A row of before they were told apart has
   * none: which of the two its one date was is not known, so it is read again.
   */
  datesCheckedAt: z.number().int().nullish(),
  /** Movies: when the home release was learned, when that may be after its day; see `home-learned.ts`. */
  homeLearnedAt: z.number().int().nullish(),
  /** Movies: when both dates were first asked for; `null` once a home release was learned after another answer. */
  homeAskedAt: z.number().int().nullish(),
  /** Movies: the home release the last answers do not have any more. */
  homeGoneDate: z.string().nullish(),
  /** Series: when TMDB last answered with the catalog, an empty one too (a series with no episode yet). */
  catalogCheckedAt: z.number().int().nullish(),
  /** Series: TMDB says no episode will follow. */
  ended: z.boolean().nullish(),
  /** The TMDB poster, shown while the library has none. */
  posterUrl: z.string().nullish(),
})
export type FollowedRow = z.infer<typeof FollowedRowSchema>

/** One episode of a followed series as the last successful TMDB fetch listed it. */
export const FollowedEpisodeRowSchema = z.object({
  followId: z.string(),
  season: z.number().int(),
  episode: z.number().int(),
  title: z.string().nullable(),
  /** `YYYY-MM-DD`; `null` while TMDB lists the episode without a date. */
  airDate: z.string().nullable(),
  refreshedAt: z.number().int(),
})
export type FollowedEpisodeRow = z.infer<typeof FollowedEpisodeRowSchema>

/** One followed TMDB collection, as it was last read. */
export const CollectionRowSchema = z.object({
  collectionId: z.number().int(),
  name: z.string(),
  posterUrl: z.string().nullable(),
  followedAt: z.number().int(),
  /** When TMDB last answered with its movies, ms since epoch. */
  checkedAt: z.number().int(),
  /** The last question got no answer; `null` once one came. */
  failedAt: z.number().int().nullable(),
  /** What the last answer lacks and a second one has to confirm: `gone`, or the ids of the movies. */
  pending: z.string().nullable(),
  /** When that was answered first. */
  pendingAt: z.number().int().nullable(),
  /** TMDB has no such collection any more: when it last said so. */
  goneAt: z.number().int().nullable(),
})
export type CollectionRow = z.infer<typeof CollectionRowSchema>

/**
 * How a movie of a followed collection is followed. `auto`: by the collection, and it goes with it.
 * `own`: by somebody, and it stays; then it is in every collection that has it. `held`: it had a file, so
 * it was not. `stopped`: the household had stopped it, so it was not. Whether it is followed now is the
 * follow's to say: one somebody stopped has none, and no read of the collection makes it again.
 */
export const CollectionPartRowSchema = z.object({
  collectionId: z.number().int(),
  tmdbId: z.number().int(),
  title: z.string(),
  releaseDate: z.string().nullable(),
  posterUrl: z.string().nullable(),
  state: z.enum(['auto', 'own', 'held', 'stopped']),
  /** When it joined the collection; `null` for one that was there when it was followed. */
  addedAt: z.number().int().nullable(),
  /** When it left the collection; the row stays only to say so. */
  leftAt: z.number().int().nullable(),
})
export type CollectionPartRow = z.infer<typeof CollectionPartRowSchema>

/**
 * A movie the household stopped while a followed collection had it: no collection follows it again,
 * somebody who does removes this.
 */
export const StoppedMovieRowSchema = z.object({
  tmdbId: z.number().int(),
  stoppedAt: z.number().int(),
})

/** What TMDB says of a movie, in the library or not: its rating, its dates and its collection. */
export const MovieFactsRowSchema = z.object({
  tmdbId: z.number().int(),
  certification: z.string().nullable(),
  certificationCountry: z.string().nullable(),
  collectionId: z.number().int().nullable(),
  collectionName: z.string().nullable(),
  homeDate: z.string().nullable(),
  cinemaDate: z.string().nullable(),
  checkedAt: z.number().int(),
})
export type MovieFactsRow = z.infer<typeof MovieFactsRowSchema>

const text = (name: string, notNull = false) => ({
  name,
  type: 'TEXT' as const,
  notNull,
})
const int = (name: string, notNull = false) => ({
  name,
  type: 'INTEGER' as const,
  notNull,
})

export const COLLECTIONS: readonly DbCollectionDeclaration[] = [
  ...FILE_DECLARATIONS,
  ...OFFLINE_DECLARATIONS,
  {
    collection: ITEMS,
    primaryKey: ['id'],
    columns: [
      text('id', true),
      text('kind', true),
      text('parentId'),
      text('title', true),
      text('sortTitle', true),
      text('titleFold', true),
      int('year'),
      int('seasonNumber'),
      int('episodeNumber'),
      text('overview'),
      { name: 'translations', type: 'JSON' },
      { name: 'details', type: 'JSON' },
      int('tvdbId'),
      int('tmdbId'),
      text('imdbId'),
      text('posterSource'),
      text('fanartSource'),
      { name: 'seasonPosters', type: 'JSON' },
      text('sourceId', true),
      text('filePath'),
      { name: 'topLevel', type: 'BOOLEAN', notNull: true },
      int('addedAt', true),
      int('recentAt'),
      int('publishedAt'),
      int('seenAt', true),
      text('matchSource'),
      int('matchRev'),
      { name: 'sourceSays', type: 'JSON' },
    ],
    indexes: [
      // Recently added: topLevel = 1 ORDER BY recentAt DESC LIMIT n. (A new name: an index of an old
      // name keeps its old columns, so `idx_media_items_recent` is left behind unused.)
      { name: 'idx_media_items_recent_at', columns: ['topLevel', 'recentAt'] },
      {
        name: 'idx_media_items_episodes',
        columns: ['parentId', 'seasonNumber', 'episodeNumber'],
      },
      { name: 'idx_media_items_list', columns: ['kind', 'sortTitle'] },
      { name: 'idx_media_items_path', columns: ['filePath'] },
      // The copies of titles: topLevel = 1 AND tmdbId IN (…), and tmdbId = ? for one. topLevel is in it
      // so the episodes that carry their show's id are passed over without reading their rows.
      { name: 'idx_media_items_tmdb', columns: ['tmdbId', 'topLevel', 'id'] },
    ],
  },
  {
    collection: FILES,
    primaryKey: ['path'],
    columns: [
      text('path', true),
      int('sizeBytes', true),
      int('mtimeMs', true),
      int('probedAt', true),
      { name: 'probeOk', type: 'BOOLEAN', notNull: true },
      text('container'),
      int('durationMs'),
      { name: 'streams', type: 'JSON', notNull: true },
      { name: 'chapters', type: 'JSON' },
      text('probeError'),
    ],
  },
  MATCHES_DECLARATION,
  {
    collection: CHOSEN_MATCHES,
    primaryKey: ['itemId'],
    columns: [
      text('itemId', true),
      text('kind', true),
      int('tmdbId', true),
      text('chosenBy', true),
      int('chosenAt', true),
      { name: 'sourceSays', type: 'JSON' },
      int('goneAt'),
    ],
  },
  PERSON_NAMES_DECLARATION,
  {
    collection: SEASON_COVERS,
    primaryKey: ['itemId', 'season'],
    columns: [
      text('itemId', true),
      int('season', true),
      int('tmdbId'),
      text('source', true),
      text('chosenBy', true),
      int('chosenAt', true),
    ],
  },
  {
    collection: PINS,
    primaryKey: ['itemId', 'source'],
    columns: [
      text('itemId', true),
      text('source', true),
      text('kind', true),
      int('tvdbId'),
      int('tmdbId'),
      text('imdbId'),
      int('pinnedAt', true),
    ],
  },
  {
    collection: FOLDER_PINS,
    primaryKey: ['path', 'source'],
    columns: [
      text('path', true),
      text('source', true),
      text('kind', true),
      int('tvdbId'),
      int('tmdbId'),
      int('pinnedAt', true),
    ],
  },
  {
    collection: PROGRESS,
    primaryKey: ['userId', 'itemId'],
    withoutRowid: true,
    columns: [
      text('userId', true),
      text('itemId', true),
      int('positionMs', true),
      int('durationMs', true),
      int('updatedAt', true),
      { name: 'watched', type: 'BOOLEAN', notNull: true },
      text('deviceId'),
      text('deviceName'),
      int('receivedAt'),
      { name: 'playing', type: 'BOOLEAN' },
    ],
    indexes: [
      // Continue watching: userId = ? AND watched = 0 ORDER BY updatedAt DESC LIMIT n.
      {
        name: 'idx_media_progress_continue',
        columns: ['userId', 'watched', 'updatedAt'],
      },
    ],
  },
  {
    collection: WATCHLIST,
    primaryKey: ['userId', 'itemId'],
    withoutRowid: true,
    columns: [text('userId', true), text('itemId', true), int('addedAt', true)],
    indexes: [
      // The watchlist: userId = ? ORDER BY addedAt DESC.
      { name: 'idx_media_watchlist_user', columns: ['userId', 'addedAt'] },
    ],
  },
  {
    collection: CONTINUE_HIDDEN,
    primaryKey: ['userId', 'key'],
    withoutRowid: true,
    columns: [text('userId', true), text('key', true), int('hiddenAt', true)],
  },
  {
    collection: PLAYBACK_PREFS,
    primaryKey: ['userId'],
    withoutRowid: true,
    columns: [
      text('userId', true),
      { name: 'autoplayNext', type: 'BOOLEAN' },
      { name: 'stillWatching', type: 'BOOLEAN' },
      int('stillWatchingAfter'),
      text('introSkip'),
      text('audioLanguage'),
      text('subtitleLanguage'),
      { name: 'subtitleLook', type: 'JSON' },
      int('updatedAt', true),
    ],
  },
  {
    collection: SERIES_LANGUAGE,
    primaryKey: ['userId', 'seriesId'],
    withoutRowid: true,
    columns: [
      text('userId', true),
      text('seriesId', true),
      text('audioLanguage'),
      text('subtitleMode'),
      text('subtitleLanguage'),
      int('updatedAt', true),
    ],
  },
  {
    collection: MARKERS,
    primaryKey: ['itemId'],
    withoutRowid: true,
    columns: [
      text('itemId', true),
      text('seasonFingerprint', true),
      text('fileFingerprint', true),
      { name: 'introStartSec', type: 'REAL' },
      { name: 'introEndSec', type: 'REAL' },
      { name: 'creditsStartSec', type: 'REAL' },
      text('audioTrack'),
      text('source'),
      { name: 'detectorsPending', type: 'BOOLEAN', notNull: true },
      int('computedAt', true),
    ],
  },
  {
    collection: FOLLOWED,
    primaryKey: ['id'],
    withoutRowid: true,
    columns: [
      text('id', true),
      int('tmdbId', true),
      text('title', true),
      int('year'),
      int('fromSeason', true),
      int('createdAt', true),
      { name: 'announced', type: 'JSON' },
      { name: 'numberedElsewhere', type: 'BOOLEAN' },
      text('kind'),
      text('homeDate'),
      text('cinemaDate'),
      int('datesCheckedAt'),
      int('homeLearnedAt'),
      int('homeAskedAt'),
      text('homeGoneDate'),
      int('catalogCheckedAt'),
      { name: 'ended', type: 'BOOLEAN' },
      text('posterUrl'),
    ],
    indexes: [
      // One follow per TMDB series: tmdbId = ?.
      { name: 'idx_media_followed_tmdb', columns: ['tmdbId'] },
    ],
  },
  {
    // The primary key leads with followId, so "every episode of one followed series" needs no extra index.
    collection: FOLLOWED_EPISODES,
    primaryKey: ['followId', 'season', 'episode'],
    withoutRowid: true,
    columns: [
      text('followId', true),
      int('season', true),
      int('episode', true),
      text('title'),
      text('airDate'),
      int('refreshedAt', true),
    ],
  },
  {
    // Read whole: a row per followed collection. The store keeps a key as text: `id` is `collectionId`.
    collection: FOLLOWED_COLLECTIONS,
    primaryKey: ['id'],
    columns: [
      text('id', true),
      int('collectionId', true),
      text('name', true),
      text('posterUrl'),
      int('followedAt', true),
      int('checkedAt', true),
      int('failedAt'),
      text('pending'),
      int('pendingAt'),
      int('goneAt'),
    ],
  },
  {
    collection: COLLECTION_PARTS,
    primaryKey: ['collectionId', 'tmdbId'],
    withoutRowid: true,
    columns: [
      int('collectionId', true),
      int('tmdbId', true),
      text('title', true),
      text('releaseDate'),
      text('posterUrl'),
      text('state', true),
      int('addedAt'),
      int('leftAt'),
    ],
    indexes: [
      // A follow or a stop of one movie marks it in its collection: tmdbId = ?.
      { name: 'idx_media_collection_parts_tmdb', columns: ['tmdbId'] },
    ],
  },
  {
    // Read whole: a row per movie stopped while a followed collection had it. `id` is `tmdbId` as text, as the store keeps a key.
    collection: STOPPED_MOVIES,
    primaryKey: ['id'],
    columns: [text('id', true), int('tmdbId', true), int('stoppedAt', true)],
  },
  {
    // Read by its key only: `id` is `tmdbId` as text, as the store keeps a key.
    collection: MOVIE_FACTS,
    primaryKey: ['id'],
    columns: [
      text('id', true),
      int('tmdbId', true),
      text('certification'),
      text('certificationCountry'),
      int('collectionId'),
      text('collectionName'),
      text('homeDate'),
      text('cinemaDate'),
      int('checkedAt', true),
    ],
  },
  {
    collection: BLOCKS,
    primaryKey: ['userId', 'itemId'],
    withoutRowid: true,
    columns: [text('userId', true), text('itemId', true), int('blockedAt', true)],
    indexes: [
      // The admin view and a replace: itemId = ?.
      { name: 'idx_media_blocks_item', columns: ['itemId'] },
    ],
  },
  {
    // Read whole and held in memory: a row per person with a choice, no index beside the key.
    collection: AGE_LIMITS,
    primaryKey: ['userId'],
    withoutRowid: true,
    columns: [
      text('userId', true),
      int('maxAge'),
      { name: 'showUnrated', type: 'BOOLEAN', notNull: true },
      int('setAt', true),
    ],
  },
]
