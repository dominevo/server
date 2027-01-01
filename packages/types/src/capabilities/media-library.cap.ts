import { z } from 'zod'
import { NonEmptyString, NonNegativeInt } from '../schema-parts.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import {
  MediaConversionSlotsSchema,
  MediaStreamStateSchema,
  MediaTranscodeRefusalSchema,
} from './media-transcode.cap.js'
import {
  MediaBinEmptySchema,
  MediaBinKeepDaysSchema,
  MediaBinListSchema,
  MediaBinMoveSchema,
  MediaBinPreviewSchema,
  MediaBinRestoreSchema,
  MediaFileHistorySchema,
  MediaMovePreviewSchema,
  MediaMoveStartSchema,
  MediaMoveStatusSchema,
  MediaMoveTargetsSchema,
  MediaTargetSchema,
  MediaUseFolderPreviewSchema,
  MediaUseFolderSchema,
  MediaTitleFilesSchema,
} from './media-library-files.js'
import {
  MediaOfflineChoiceSchema,
  MediaOfflineCopyIdSchema,
  MediaOfflineCopySchema,
  MediaOfflineOptionsSchema,
  MediaOfflinePackageSchema,
  MediaOfflinePrepareResultSchema,
  MediaOfflineVerdictSchema,
} from './media-offline.js'
import { MediaDeliveredQualitySchema, MediaQualityOfferSchema } from './media-renditions.js'

/**
 * `media-library` — the catalogue of the self-hosted media stack (D1120) and each
 * user's place in it. A hub-placed singleton owned by `addon-media-library`.
 *
 * The catalogue is read: series, movies, seasons, episodes, one item with its
 * streams and a direct-play path, a title search and a recently-added row. The
 * per-user half — progress, watched, continue watching — takes the CALLER from the
 * session (`caller: 'required'`), so a user reads and writes only their own rows.
 * Progress is written by RPC and never by an event: events are lossy and a lost
 * write would rewind a person's episode (D8, D11).
 *
 * Every method but the two scan calls is the `media` viewer feature (D921): an
 * admin grants it per user. A path in an answer (`playPath`, `posterPath`) is
 * RELATIVE to the hub origin and names an item, never a file: the data plane
 * serves by item id, and no filesystem path or arr key ever leaves the addon.
 *
 * Known gap: the `file` and `img` data planes are gated by the session only, not by the
 * `media` feature. The hub hands an addon the caller's username and no feature set, so
 * a plane cannot tell a viewer without the feature (see ADR 1123, "Known gap").
 */

/**
 * What an item is. A series, a season and an album are browsed; a movie, an episode and a video are
 * played. An album (a channel, a folder of videos) is like a series without seasons: its videos are its
 * children. A video sits in an album, or alone at the top level.
 */
export const MEDIA_ITEM_KINDS = ['series', 'movie', 'episode', 'album', 'video'] as const
export const MediaItemKindSchema = z.enum(MEDIA_ITEM_KINDS)
export type MediaItemKind = z.infer<typeof MediaItemKindSchema>

/** One stream of a probed file. A fact the probe could not read is `null`, never `0` or `''` (D393). */
export const LibraryStreamSchema = z.object({
  index: z.number().int().nonnegative(),
  kind: z.enum(['video', 'audio', 'subtitle']),
  codec: z.string(),
  profile: z.string().nullable(),
  language: z.string().nullable(),
  channels: z.number().int().positive().nullable(),
  /** Video only: 8, 10, … */
  bitDepth: z.number().int().positive().nullable(),
  /** Video only: the dynamic-range format, `null` for SDR or unknown. */
  hdr: z.enum(['hdr10', 'hlg', 'dolby-vision']).nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  isDefault: z.boolean(),
  isForced: z.boolean(),
  /** The track's own title in the file (sound and subtitles); `null` when it says none. */
  title: z.string().nullable(),
  isHearingImpaired: z.boolean(),
})
export type LibraryStream = z.infer<typeof LibraryStreamSchema>

/**
 * The device a position was written from. `id` is minted by the device for itself and only tells
 * "this device" from another one of the same person; `name` is what a person reads, `null` when the
 * device has no name. Both are the device's own words: they are stored with the caller's row and
 * answered only to that caller.
 */
export const MediaProgressDeviceSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  name: z.string().trim().min(1).max(64).nullable(),
})
export type MediaProgressDevice = z.infer<typeof MediaProgressDeviceSchema>

/** A person's place in one item. `updatedAt` is the CLIENT's clock: the later write wins. */
export const MediaProgressSchema = z.object({
  itemId: z.string(),
  positionMs: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  /** True from 90 % of the duration, or when the person said so. */
  watched: z.boolean(),
  /**
   * The device that wrote this position; `null` when the writer did not say (an app from before
   * the field, a cast, a mark). Absent from a hub that does not keep it.
   */
  device: MediaProgressDeviceSchema.nullable().optional(),
  /**
   * True when a device signed this position and it reached the hub a moment ago, by the hub's own
   * clock: that device is playing now. Decided by the hub, because two devices' clocks cannot be
   * compared. Absent from a hub that does not say.
   */
  recent: z.boolean().optional(),
})
export type MediaProgress = z.infer<typeof MediaProgressSchema>

/** What happens inside an intro marker: nothing, a "Skip intro" button, or the jump by itself. */
export const MEDIA_INTRO_SKIP_MODES = ['off', 'button', 'auto'] as const
export const MediaIntroSkipModeSchema = z.enum(MEDIA_INTRO_SKIP_MODES)
export type MediaIntroSkipMode = z.infer<typeof MediaIntroSkipModeSchema>

/** A language a preference names: a short code such as `it`; the empty string is "no preference". */
const PreferenceLanguageSchema = z.string().max(35)

/** The ready looks of the subtitles the app draws. */
export const MEDIA_SUBTITLE_PRESETS = ['classic', 'box', 'yellow', 'contrast', 'soft'] as const
export const MEDIA_SUBTITLE_COLOURS = ['white', 'yellow', 'cyan', 'green', 'grey'] as const
export const MEDIA_SUBTITLE_OUTLINES = ['none', 'soft', 'normal', 'strong'] as const

/** How a person's subtitles look: a ready look and what they changed in it. */
export const MediaSubtitleLookSchema = z.object({
  preset: z.enum(MEDIA_SUBTITLE_PRESETS),
  /** Text size, percent of the standard one. */
  size: z.number().int().min(50).max(175),
  colour: z.enum(MEDIA_SUBTITLE_COLOURS),
  /** Distance from the foot of the picture, percent of its height. */
  height: z.number().int().min(0).max(30),
  outline: z.enum(MEDIA_SUBTITLE_OUTLINES),
  /** How solid the box behind the text is, percent; 0 is no box. */
  background: z.number().int().min(0).max(100),
})
export type MediaSubtitleLook = z.infer<typeof MediaSubtitleLookSchema>

const PlaybackPrefsFields = {
  /** At the end of an episode, start the next one after the countdown. */
  autoplayNext: z.boolean(),
  /** Ask "Still watching?" after `stillWatchingAfter` episodes in a row. */
  stillWatching: z.boolean(),
  stillWatchingAfter: z.number().int().positive().max(20),
  introSkip: MediaIntroSkipModeSchema,
  audioLanguage: PreferenceLanguageSchema,
  subtitleLanguage: PreferenceLanguageSchema,
  subtitleLook: MediaSubtitleLookSchema,
} as const

/**
 * A person's playback preferences, kept on the hub so every device of theirs reads the same.
 * A field is `null` until the person chose it: the reader then applies its own default.
 */
export const MediaPlaybackPrefsSchema = z.object({
  autoplayNext: PlaybackPrefsFields.autoplayNext.nullable(),
  stillWatching: PlaybackPrefsFields.stillWatching.nullable(),
  stillWatchingAfter: PlaybackPrefsFields.stillWatchingAfter.nullable(),
  introSkip: PlaybackPrefsFields.introSkip.nullable(),
  audioLanguage: PlaybackPrefsFields.audioLanguage.nullable(),
  subtitleLanguage: PlaybackPrefsFields.subtitleLanguage.nullable(),
  subtitleLook: PlaybackPrefsFields.subtitleLook.nullable(),
})
export type MediaPlaybackPrefs = z.infer<typeof MediaPlaybackPrefsSchema>

/** The fields a write names; a field left out is not touched. */
export const MediaPlaybackPrefsPatchSchema = z.object(PlaybackPrefsFields).partial()
export type MediaPlaybackPrefsPatch = z.infer<typeof MediaPlaybackPrefsPatchSchema>

/**
 * The audio and subtitle language a person chose inside one series. `subtitleMode` says whether
 * they turned the subtitles off or picked `subtitleLanguage`; every field is `null` until chosen.
 */
export const MediaSeriesLanguageSchema = z.object({
  audioLanguage: PreferenceLanguageSchema.min(1).nullable(),
  subtitleMode: z.enum(['off', 'language']).nullable(),
  subtitleLanguage: PreferenceLanguageSchema.min(1).nullable(),
})
export type MediaSeriesLanguage = z.infer<typeof MediaSeriesLanguageSchema>

/**
 * Where the caller stands with a title. A series and an album are judged by what they hold:
 * `watched` when every episode is, `inProgress` when some are watched or started.
 */
export const MEDIA_WATCH_STATES = ['unwatched', 'inProgress', 'watched'] as const
export const MediaWatchStateSchema = z.enum(MEDIA_WATCH_STATES)
export type MediaWatchState = z.infer<typeof MediaWatchStateSchema>

export const MediaItemSummarySchema = z.object({
  id: z.string(),
  kind: MediaItemKindSchema,
  title: z.string(),
  year: z.number().int().nullable(),
  /** Episodes only: the series they belong to. */
  seriesId: z.string().nullable(),
  /** Videos in an album only: the album they belong to; `null` (or absent) otherwise. */
  albumId: z.string().nullable().optional(),
  /** Videos only: when the video was published, ms since epoch (its nfo, its file-name date, else its file's mtime). */
  publishedAt: z.number().int().nullable().optional(),
  seasonNumber: z.number().int().nullable(),
  episodeNumber: z.number().int().nullable(),
  /** Relative hub path of the poster, or `null` when the source has none. */
  posterPath: z.string().nullable(),
  /** When the library first saw it, ms since epoch. */
  addedAt: z.number().int(),
  durationMs: z.number().int().nullable(),
  /** False when the catalogue lists it but no playable file is on disk. */
  playable: z.boolean(),
  /** The caller's progress; `null` when they have none. Absent on a catalogue-only row (series). */
  progress: MediaProgressSchema.nullable(),
  /**
   * The caller's watchlist state, on series and movie rows (list, get and search). Absent on an
   * episode, which cannot be watchlisted.
   */
  watchlisted: z.boolean().optional(),
  /**
   * Where the caller stands with a series, a movie or an album, on the rows of `browse` and
   * `listWatchlist`. A series has no `progress` of its own, so this is what says it is watched.
   * Absent on every other list: not computed there, which is not `unwatched`.
   */
  watchState: MediaWatchStateSchema.optional(),
})
export type MediaItemSummary = z.infer<typeof MediaItemSummarySchema>

/** Why an item is in the "recently added" row. */
export const MEDIA_RECENT_REASONS = ['new', 'newEpisodes'] as const
export const MediaRecentReasonSchema = z.enum(MEDIA_RECENT_REASONS)
export type MediaRecentReason = z.infer<typeof MediaRecentReasonSchema>

/** The episode a "new episodes" series opens on: the first of the latest batch. */
export const MediaRecentTargetSchema = z.object({
  itemId: z.string(),
  seasonNumber: z.number().int().nullable(),
  episodeNumber: z.number().int().nullable(),
})
export type MediaRecentTarget = z.infer<typeof MediaRecentTargetSchema>

/** One entry of the "recently added" row: the summary plus why it is there. */
export const MediaRecentEntrySchema = MediaItemSummarySchema.extend({
  reason: MediaRecentReasonSchema,
  /** `newEpisodes` only: how many episodes the latest batch added; `null` for `new`, and when the series' episodes are no longer on disk. */
  newEpisodeCount: z.number().int().positive().nullable(),
  /** `newEpisodes` only: the lowest season/episode of the latest batch; `null` for `new`, and when the series' episodes are no longer on disk. */
  targetEpisode: MediaRecentTargetSchema.nullable(),
})
export type MediaRecentEntry = z.infer<typeof MediaRecentEntrySchema>

/** An episode of a season list: the summary plus its plot, read in the same query. */
export const MediaEpisodeSummarySchema = MediaItemSummarySchema.extend({
  overview: z.string().nullable(),
})
export type MediaEpisodeSummary = z.infer<typeof MediaEpisodeSummarySchema>

export const MediaItemPageSchema = z.object({
  items: z.array(MediaItemSummarySchema).readonly(),
  /** How many the whole list holds, for paging. */
  total: z.number().int().nonnegative(),
})
export type MediaItemPage = z.infer<typeof MediaItemPageSchema>

export const LibraryFileInfoSchema = z.object({
  container: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative(),
  /** `null` when the probe could not read the duration. */
  durationMs: z.number().int().nullable(),
  streams: z.array(LibraryStreamSchema).readonly(),
  /** False while the file is catalogued but not probed yet, or the probe failed. */
  probed: z.boolean(),
})
export type LibraryFileInfo = z.infer<typeof LibraryFileInfoSchema>

/** One chapter of a file: seconds from the start; `title` is `null` when the file names none. */
export const MediaChapterSchema = z.object({
  startSec: z.number().nonnegative(),
  endSec: z.number().nonnegative(),
  title: z.string().nullable(),
})
export type MediaChapter = z.infer<typeof MediaChapterSchema>

/** Signed links to one item's bytes; see `getPlaybackLinks`. `subtitles` is keyed by the sidecar id. */
export const PlaybackLinksSchema = z.object({
  video: z.string(),
  subtitles: z.record(z.string(), z.string()),
  expiresAt: z.number().int().nonnegative(),
})
export type PlaybackLinks = z.infer<typeof PlaybackLinksSchema>

export const EXTERNAL_SUBTITLE_FORMATS = ['srt', 'ass', 'ssa', 'vtt'] as const

/**
 * A subtitle file next to the video. `path` is the relative hub path that serves it as WebVTT;
 * append `?offsetMs=<signed integer, at most 600000 either way>` to shift every cue (the subtitle delay).
 */
export const ExternalSubtitleSchema = z.object({
  id: z.string(),
  language: z.string().nullable(),
  forced: z.boolean(),
  /** The format of the file on disk; the served body is always WebVTT. */
  format: z.enum(EXTERNAL_SUBTITLE_FORMATS),
  label: z.string(),
  path: z.string(),
})
export type ExternalSubtitle = z.infer<typeof ExternalSubtitleSchema>

/** One subtitle an online provider offers for an item. `fileId` is what `fetchSubtitle` asks for. */
export const SubtitleSearchResultSchema = z.object({
  id: z.string(),
  fileId: z.number().int(),
  language: z.string(),
  release: z.string(),
  hearingImpaired: z.boolean(),
  downloadCount: z.number().int().nonnegative(),
  /** The file's content hash matched the provider's: the subtitle was cut for this exact release. */
  hashMatch: z.boolean(),
})
export type SubtitleSearchResult = z.infer<typeof SubtitleSearchResultSchema>

/**
 * The online subtitle allowance as the last download answered it. Both fields are `null` while it is
 * unknown (nothing downloaded since the server started): unknown is never zero.
 */
export const SubtitleQuotaSchema = z.object({
  /** Whether this build carries the service's key: `false` means no search and no download. */
  configured: z.boolean(),
  /**
   * The operator's own account: `none` (downloads go without login), `set`, or `refused` by the
   * service (downloads go without login until the username or password change).
   */
  account: z.enum(['none', 'set', 'refused']),
  remaining: z.number().int().nonnegative().nullable(),
  /** Epoch ms of the next reset (UTC midnight), when the answer named one. */
  resetAt: z.number().int().nonnegative().nullable(),
})
export type SubtitleQuota = z.infer<typeof SubtitleQuotaSchema>

export const MEDIA_TRICKPLAY_STATUSES = [
  'ready',
  'pending',
  'failed',
  'skipped',
  'disabled',
] as const

/**
 * Scrub thumbnails of the file. `path` is the relative hub path of the WebVTT index (cues point at
 * `sprite-N.jpg#xywh=x,y,w,h` beside it), set only when `status` is `ready`. `pending`: being generated in the
 * background, ask again later; `failed`: ffmpeg could not; `skipped`: the file has no duration or is too short;
 * `disabled`: the installation turned generation off.
 */
export const MediaTrickplaySchema = z.object({
  status: z.enum(MEDIA_TRICKPLAY_STATUSES),
  path: z.string().nullable(),
})
export type MediaTrickplay = z.infer<typeof MediaTrickplaySchema>

/**
 * Where the player may offer "skip intro" and "next episode" for an episode, in seconds of the file. Found
 * from the audio the episodes of a season share, never guessed: a `null` field means no button, and a movie
 * has none. `credits.startSec` is where the ending begins (the end of the file is its end).
 */
export const MediaMarkersSchema = z.object({
  intro: z.object({ startSec: z.number(), endSec: z.number() }).nullable(),
  credits: z.object({ startSec: z.number() }).nullable(),
})
export type MediaMarkers = z.infer<typeof MediaMarkersSchema>

export const MediaItemDetailSchema = MediaItemSummarySchema.extend({
  overview: z.string().nullable(),
  ids: z.object({
    tvdb: z.number().int().nullable(),
    tmdb: z.number().int().nullable(),
    imdb: z.string().nullable(),
  }),
  fanartPath: z.string().nullable(),
  /** Relative hub path that direct-plays the file, with HTTP Range. `null` when not playable. */
  playPath: z.string().nullable(),
  file: LibraryFileInfoSchema.nullable(),
  /** The file's chapters in order; empty when it has none or it is not probed yet. */
  chapters: z.array(MediaChapterSchema).readonly(),
  /** Sidecar subtitle files found next to the video; empty when none. */
  externalSubtitles: z.array(ExternalSubtitleSchema).readonly(),
  /** Scrub thumbnails of the file; `null` when the item has no file. */
  trickplay: MediaTrickplaySchema.nullable(),
  /** Intro and ending markers of an episode; both `null` when none was found or the item is not an episode. */
  markers: MediaMarkersSchema,
})
export type MediaItemDetail = z.infer<typeof MediaItemDetailSchema>

/**
 * A person of an item's credits. `photoPath` is an image-plane handle relative to the hub origin
 * (the same plane that serves posters), `null` when the source has no photo: a provider's own URL
 * never leaves the addon.
 */
export const MediaPersonSchema = z.object({
  /** The metadata source's id of the person. */
  id: z.number().int(),
  name: z.string(),
  photoPath: z.string().nullable(),
})
export type MediaPerson = z.infer<typeof MediaPersonSchema>

export const MediaCastMemberSchema = MediaPersonSchema.extend({
  /** The role played; `null` when the source names none. */
  character: z.string().nullable(),
  /** Billing order, 0 first. */
  order: z.number().int().nonnegative(),
})
export type MediaCastMember = z.infer<typeof MediaCastMemberSchema>

/**
 * What the metadata source holds about an item beyond its plot. Nothing fetched yet answers empty
 * arrays and `null`s; a failed re-fetch never replaces what is stored.
 */
export const MediaItemDetailsSchema = z.object({
  itemId: z.string(),
  genres: z.array(z.string()).readonly(),
  /** `null` when the source does not know it. */
  runtimeMinutes: z.number().int().positive().nullable(),
  /** The age rating for the server's region (`PG-13`, `TV-MA`, `12`), or `null`. */
  certification: z.string().nullable(),
  creators: z.array(MediaPersonSchema).readonly(),
  directors: z.array(MediaPersonSchema).readonly(),
  writers: z.array(MediaPersonSchema).readonly(),
  cast: z.array(MediaCastMemberSchema).readonly(),
  /** Episodes only; empty on a series or a movie. */
  guestStars: z.array(MediaCastMemberSchema).readonly(),
  /** Movies only: the web page of the trailer, opened in a browser. `null` or absent: none is known. */
  trailerUrl: z.string().nullable().optional(),
})
export type MediaItemDetails = z.infer<typeof MediaItemDetailsSchema>

export const MediaSeasonSchema = z.object({
  seasonNumber: z.number().int(),
  episodeCount: z.number().int().nonnegative(),
  /** How many of them the CALLER has watched. */
  watchedCount: z.number().int().nonnegative(),
  /** The season's own poster on the image plane, or `null`: the series poster stands in for it. */
  posterUrl: z.string().nullable(),
})
export type MediaSeason = z.infer<typeof MediaSeasonSchema>

/** A picture an administrator may put on a season. The app names it by `id`, never by an address. */
export const MediaSeasonCoverSchema = z.object({
  id: z.string(),
  /** `season`: a source's poster of that season; `series`: the series poster; `file`: a picture in the season's folder. */
  kind: z.enum(['season', 'series', 'file']),
  /** Two-letter language of the words on it; `null`: no words (`textless`), or not known. */
  language: z.string().nullable(),
  textless: z.boolean(),
  /** Relative hub path of the picture on the image plane. */
  previewUrl: z.string(),
})
export type MediaSeasonCover = z.infer<typeof MediaSeasonCoverSchema>

export const MediaSeasonCoversSchema = z.object({
  /** What the season shows with no choice; `null`: there is no picture. */
  automaticUrl: z.string().nullable(),
  /** The chosen picture; `null`: automatic. */
  chosenId: z.string().nullable(),
  covers: z.array(MediaSeasonCoverSchema).readonly(),
  /** A source did not answer: the list may lack some. */
  unread: z.boolean(),
})
export type MediaSeasonCovers = z.infer<typeof MediaSeasonCoversSchema>

/** The most absent episodes one season answers with. */
export const ABSENT_EPISODES_MAX = 500

/** An episode the metadata source lists and the library holds no file for. */
export const MediaAbsentEpisodeSchema = z.object({
  seasonNumber: z.number().int().positive(),
  episodeNumber: z.number().int().nonnegative(),
  title: z.string().nullable(),
  /** `YYYY-MM-DD`. */
  airDate: z.string(),
  /** `missing`: aired before today (server date). `upcoming`: airs today or later. */
  state: z.enum(['missing', 'upcoming']),
})
export type MediaAbsentEpisode = z.infer<typeof MediaAbsentEpisodeSchema>

/** A season a source lists with no dated episode. */
export const MediaAnnouncedSeasonSchema = z.object({
  seasonNumber: z.number().int(),
  /** `YYYY-MM-DD`, or `YYYY` when only the year is known; `null`: neither. */
  date: z.string().nullable(),
  overview: z.string().nullable(),
  /** When Media first saw it, ms since epoch; `null`: it was there at the first read. */
  announcedAt: z.number().int().nullable(),
})
export type MediaAnnouncedSeason = z.infer<typeof MediaAnnouncedSeasonSchema>
export const MediaAbsentEpisodesSchema = z.object({
  /** Those of the season asked for, by number. */
  episodes: z.array(MediaAbsentEpisodeSchema).max(ABSENT_EPISODES_MAX).readonly(),
  /** Every season that lacks some, one the library holds nothing of included. */
  seasons: z
    .array(
      z.object({
        seasonNumber: z.number().int().positive(),
        missing: z.number().int().nonnegative(),
        upcoming: z.number().int().nonnegative(),
      }),
    )
    .readonly(),
  /** The announced seasons, after every one the library holds; an addon that predates them says none. */
  announced: z.array(MediaAnnouncedSeasonSchema).default([]),
})
export type MediaAbsentEpisodes = z.infer<typeof MediaAbsentEpisodesSchema>

export const MediaContinueEntrySchema = z.object({
  item: MediaItemSummarySchema,
  progress: MediaProgressSchema,
  /** True for the episode that follows a finished one: nothing was started, `progress.positionMs` is 0. */
  upNext: z.boolean(),
})
export type MediaContinueEntry = z.infer<typeof MediaContinueEntrySchema>

export const MediaScanStatusSchema = z.object({
  running: z.boolean(),
  /** When the last scan ended, ms since epoch; `null` before the first one. */
  lastFinishedAt: z.number().int().nullable(),
  lastError: z.string().nullable(),
  items: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  /** Files of the last scan that were probed, were reused unchanged, or were dropped. */
  probed: z.number().int().nonnegative(),
  reused: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
})
export type MediaScanStatus = z.infer<typeof MediaScanStatusSchema>

/**
 * One series the household follows (series only for now). The id is the library series id when the
 * series is on disk, else `tmdb:<tmdbId>`; `libraryItemId` is the library series NOW (a followed series
 * that was not on disk when followed gets one once its first episode lands).
 */
export const FollowedSeriesSchema = z.object({
  kind: z.literal('series'),
  id: z.string(),
  tmdbId: z.number().int().positive(),
  title: z.string(),
  year: z.number().int().nullable(),
  /** The first season wanted; `1` is every season. Season 0 (specials) is never wanted. */
  fromSeason: z.number().int().min(1),
  createdAt: z.number().int().nonnegative(),
  libraryItemId: z.string().nullable(),
  /**
   * Hub-relative image-plane path of the linked library item's poster; `null` when no library item is
   * linked or it has no poster.
   */
  posterPath: z.string().nullable().optional(),
  /** The full TMDB poster URL, for a series the library has no poster of; `null` when none is known. */
  onlinePosterUrl: z.string().nullable().optional(),
  /** How many seasons the catalog holds (never season 0); 0 while it holds none. */
  seasonCount: z.number().int().nonnegative().optional(),
  /**
   * How many episodes of the wanted seasons aired (air date today or earlier). 0 with a
   * `catalogRefreshedAt`: the series waits for its first episode.
   */
  airedCount: z.number().int().nonnegative().optional(),
  /** TMDB says no episode will follow (ended or cancelled); `null` while that is not known. */
  ended: z.boolean().nullable().optional(),
  /** Aired episodes (air date today or earlier) with no file in the library. */
  missingCount: z.number().int().nonnegative(),
  /** The earliest air date after today (`YYYY-MM-DD`), `null` when none is known. */
  nextAirDate: z.string().nullable(),
  /**
   * When the catalog was last fetched, ms since epoch, also when TMDB lists no episode yet; `null`
   * before the first fetch that answered.
   */
  catalogRefreshedAt: z.number().int().nullable(),
})
export type FollowedSeries = z.infer<typeof FollowedSeriesSchema>

/**
 * One movie the household follows. The id is `tmdb-movie:<tmdbId>`; `libraryItemId` is the library movie
 * with that TMDB id NOW. A movie is out from `releaseDate`, its home release, and wanted from then on while
 * the library holds no file for it. The day it is in cinemas never makes it out.
 */
export const FollowedMovieSchema = z.object({
  kind: z.literal('movie'),
  id: z.string(),
  tmdbId: z.number().int().positive(),
  title: z.string(),
  year: z.number().int().nullable(),
  createdAt: z.number().int().nonnegative(),
  libraryItemId: z.string().nullable(),
  /**
   * Hub-relative image-plane path of the linked library item's poster; `null` when no library item is
   * linked or it has no poster.
   */
  posterPath: z.string().nullable().optional(),
  /** The full TMDB poster URL, for a movie the library has no poster of; `null` when none is known. */
  onlinePosterUrl: z.string().nullable().optional(),
  /**
   * `YYYY-MM-DD` of the digital or physical release in the household's country, else the first in any;
   * `null` while TMDB has none.
   */
  releaseDate: z.string().nullable(),
  /** `YYYY-MM-DD` in cinemas, `null` when TMDB has none; absent: not told by this version of the addon. */
  cinemaDate: z.string().nullable().optional(),
  /** The library holds a file for this movie. */
  hasFile: z.boolean(),
  /** When the dates were last fetched, ms since epoch; `null` before the first fetch. */
  catalogRefreshedAt: z.number().int().nullable(),
})
export type FollowedMovie = z.infer<typeof FollowedMovieSchema>

/** A follow, series or movie, told apart by `kind`. */
export const FollowedSchema = z.discriminatedUnion('kind', [
  FollowedSeriesSchema,
  FollowedMovieSchema,
])
export type Followed = z.infer<typeof FollowedSchema>

/** One aired episode of a followed series that the library holds no file for. */
export const WantedEpisodeSchema = z.object({
  kind: z.literal('series'),
  followId: z.string(),
  tmdbId: z.number().int().positive(),
  seriesTitle: z.string(),
  season: z.number().int().min(1),
  episode: z.number().int().nonnegative(),
  title: z.string().nullable(),
  /** `YYYY-MM-DD`. */
  airDate: z.string(),
  /**
   * 1-based position of the episode across seasons >= 1 of the follow's catalog, in (season, episode) order
   * (TMDB's order, specials excluded, every catalog row counted).
   */
  absolute: z.number().int().positive().nullable(),
})
export type WantedEpisode = z.infer<typeof WantedEpisodeSchema>

/** One followed movie that is out at home and that the library holds no file for. */
export const WantedMovieSchema = z.object({
  kind: z.literal('movie'),
  followId: z.string(),
  tmdbId: z.number().int().positive(),
  title: z.string(),
  year: z.number().int().nullable(),
  /** `YYYY-MM-DD` of its home release, never the day it is in cinemas. */
  releaseDate: z.string(),
})
export type WantedMovie = z.infer<typeof WantedMovieSchema>

/** What a downloader should fetch: an episode or a movie, told apart by `kind`. */
export const WantedSchema = z.discriminatedUnion('kind', [WantedEpisodeSchema, WantedMovieSchema])
export type Wanted = z.infer<typeof WantedSchema>

/** One catalog row of a followed series. */
export const FollowEpisodeSchema = z.object({
  season: z.number().int().min(1),
  episode: z.number().int().nonnegative(),
  /** See `WantedEpisode.absolute`. */
  absolute: z.number().int().positive().nullable(),
  title: z.string().nullable(),
  /** `YYYY-MM-DD`, or null when TMDB has no date yet. */
  airDate: z.string().nullable(),
  /** The library holds a file for it (a multi-episode file covers its range), the rule `wanted` uses. */
  hasFile: z.boolean(),
})
export type FollowEpisode = z.infer<typeof FollowEpisodeSchema>

/** One episode of a followed series that airs after today (or today, with `includeToday`). */
export const FollowCalendarEntrySchema = z.object({
  kind: z.literal('series'),
  followId: z.string(),
  seriesTitle: z.string(),
  season: z.number().int().min(1),
  episode: z.number().int().nonnegative(),
  title: z.string().nullable(),
  airDate: z.string(),
  /** The library holds a file for it already, the rule `wanted` uses. */
  hasFile: z.boolean().optional(),
})
export type FollowCalendarEntry = z.infer<typeof FollowCalendarEntrySchema>

/**
 * One followed movie that comes out after today (or today, with `includeToday`), or is in cinemas from
 * then: a movie with two dates in the days asked is there twice.
 */
export const FollowCalendarMovieSchema = z.object({
  kind: z.literal('movie'),
  followId: z.string(),
  title: z.string(),
  year: z.number().int().nullable(),
  /** `YYYY-MM-DD` of the release that `release` names. */
  releaseDate: z.string(),
  /** `cinema`: that day it is in cinemas, and not out. Absent: not told by this version of the addon. */
  release: z.enum(['home', 'cinema']).optional(),
  /** The library holds a file for it already. */
  hasFile: z.boolean().optional(),
})
export type FollowCalendarMovie = z.infer<typeof FollowCalendarMovieSchema>

export const FollowCalendarItemSchema = z.discriminatedUnion('kind', [
  FollowCalendarEntrySchema,
  FollowCalendarMovieSchema,
])
export type FollowCalendarItem = z.infer<typeof FollowCalendarItemSchema>

/** Where a downloaded episode of one season of a followed series belongs on disk. */
export const FollowDestinationSchema = z.object({
  /** The season folder: where the file goes. */
  path: z.string(),
  /** The series folder, the parent of `path`. */
  seriesFolder: z.string(),
  /** True when the library already sees this season folder; false when `path` is a new folder by the naming rule. */
  existing: z.boolean(),
})
export type FollowDestination = z.infer<typeof FollowDestinationSchema>

/** Where a new file of one followed movie belongs on disk. */
export const MovieDestinationSchema = z.object({
  /** The movie folder: where the file goes. */
  path: z.string(),
})
export type MovieDestination = z.infer<typeof MovieDestinationSchema>

/** One TMDB movie hit of a title search, with whether the household follows it already. */
export const MovieLookupHitSchema = z.object({
  tmdbId: z.number().int().positive(),
  title: z.string(),
  year: z.number().int().nullable(),
  overview: z.string().nullable(),
  /** A TMDB poster URL (the title is usually not in the library), `null` when TMDB has none. */
  posterPath: z.string().nullable(),
  followed: z.boolean(),
})
export type MovieLookupHit = z.infer<typeof MovieLookupHitSchema>

/** One TMDB series hit of a title search, with whether the household follows it already. */
export const SeriesSearchHitSchema = z.object({
  tmdbId: z.number().int().positive(),
  title: z.string(),
  year: z.number().int().nullable(),
  overview: z.string().nullable(),
  /** A full TMDB poster URL, `null` when TMDB has none. */
  posterPath: z.string().nullable(),
  followed: z.boolean(),
})
export type SeriesSearchHit = z.infer<typeof SeriesSearchHitSchema>

/**
 * Where a movie of a collection stands. `upcoming`: it has a day to come, or is in cinemas only.
 * `undated`: announced, with no day. `not-followed`: the collection is followed and this movie is not.
 * `unread`: its dates could not be read yet.
 */
export const MediaCollectionPartStateSchema = z.enum([
  'watched',
  'in-library',
  'missing',
  'upcoming',
  'undated',
  'not-followed',
  'unread',
])
export type MediaCollectionPartState = z.infer<typeof MediaCollectionPartStateSchema>

/** One movie of a collection, as the person who asks may see it. */
export const MediaCollectionPartSchema = z.object({
  tmdbId: z.number().int().positive(),
  title: z.string(),
  year: z.number().int().nullable(),
  state: MediaCollectionPartStateSchema,
  /** `YYYY-MM-DD` of the home release, from which the movie is out; `null` when none is known. */
  releaseDate: z.string().nullable(),
  /** `YYYY-MM-DD` in cinemas; it never makes the movie out. */
  cinemaDate: z.string().nullable(),
  libraryItemId: z.string().nullable(),
  /** Hub-relative poster path of the library item, `null` without one. */
  posterPath: z.string().nullable(),
  /** A full TMDB poster URL, `null` when TMDB has none. */
  onlinePosterUrl: z.string().nullable(),
  /** Its follow, `null` when nobody follows it; always `null` for who is not an administrator. */
  followId: z.string().nullable(),
})
export type MediaCollectionPart = z.infer<typeof MediaCollectionPartSchema>

/** How many movies of a collection the person who asks may see, by where each stands. */
export const MediaCollectionCountsSchema = z.object({
  total: z.number().int().nonnegative(),
  /** With a file, watched or not. */
  inLibrary: z.number().int().nonnegative(),
  missing: z.number().int().nonnegative(),
  upcoming: z.number().int().nonnegative(),
  undated: z.number().int().nonnegative(),
  notFollowed: z.number().int().nonnegative(),
  unread: z.number().int().nonnegative(),
})
export type MediaCollectionCounts = z.infer<typeof MediaCollectionCountsSchema>

/**
 * A TMDB collection: the movies of one series of sequels, by date, the undated last. A movie the person
 * who asks may not see is left out of the list and of every count.
 */
export const MediaCollectionSchema = z.object({
  collectionId: z.number().int().positive(),
  name: z.string(),
  onlinePosterUrl: z.string().nullable(),
  /** The household follows it; always `false` for who is not an administrator. */
  followed: z.boolean(),
  /** How many of its movies stop being followed with it: those it followed itself. */
  followedByIt: z.number().int().nonnegative(),
  parts: z.array(MediaCollectionPartSchema).readonly(),
  counts: MediaCollectionCountsSchema,
  /** When TMDB last answered with this list, ms since epoch. */
  checkedAt: z.number().int(),
  /** TMDB did not answer the last time it was asked: the list is the one of `checkedAt`. */
  unanswered: z.boolean(),
  /** TMDB has no such collection any more: its movies are followed one by one. */
  gone: z.boolean(),
  /** Movies that left the collection, still followed on their own. */
  departed: z
    .array(z.object({ tmdbId: z.number().int().positive(), title: z.string() }))
    .readonly(),
})
export type MediaCollection = z.infer<typeof MediaCollectionSchema>

/** The collection of a movie of the library. `unknown`: whether it has one could not be read. */
export const MediaMovieCollectionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('unknown') }),
  /** It has one, and the list of its movies could not be read. */
  z.object({
    kind: z.literal('unread'),
    collectionId: z.number().int().positive(),
    name: z.string(),
  }),
  z.object({ kind: z.literal('read'), collection: MediaCollectionSchema }),
])
export type MediaMovieCollection = z.infer<typeof MediaMovieCollectionSchema>

/** One TMDB collection found by name. */
export const MediaCollectionHitSchema = z.object({
  collectionId: z.number().int().positive(),
  name: z.string(),
  onlinePosterUrl: z.string().nullable(),
  /** `null` when its list could not be read. */
  counts: z.object({ total: z.number().int(), inLibrary: z.number().int() }).nullable(),
  followed: z.boolean(),
})
export type MediaCollectionHit = z.infer<typeof MediaCollectionHitSchema>

/** What following a collection added, among the movies the person who asks may see. */
export const MediaCollectionFollowedSchema = z.object({
  collection: MediaCollectionSchema,
  added: MediaCollectionCountsSchema.pick({
    total: true,
    missing: true,
    upcoming: true,
    undated: true,
    unread: true,
  }),
})
export type MediaCollectionFollowed = z.infer<typeof MediaCollectionFollowedSchema>

/** What a path rescan did: the scanner only walks whole sources, so `scope` says what ran. */
export const RescanPathResultSchema = z.object({
  started: z.boolean(),
  scope: z.literal('library'),
})
export type RescanPathResult = z.infer<typeof RescanPathResultSchema>

/** One streaming service a title is offered on, in the operator's region. */
export const StreamingProviderSchema = z.object({
  /** The TMDB watch-provider id. */
  id: z.number().int(),
  name: z.string(),
  logoUrl: z.string().nullable(),
  /** The service's own search page for this title (opens the installed app); `null` when the service is not known. */
  searchUrl: z.string().nullable(),
})
export type StreamingProvider = z.infer<typeof StreamingProviderSchema>

/** A title that is NOT in the library, with where the operator can watch it. */
export const StreamingTitleSchema = z.object({
  kind: z.enum(['series', 'movie']),
  tmdbId: z.number().int(),
  title: z.string(),
  year: z.number().int().nullable(),
  posterUrl: z.string().nullable(),
  /**
   * Subscribed services that stream it (flatrate, in the configured region); empty when none does,
   * `null` when the offers could not be read (unknown, never "none").
   */
  providers: z.array(StreamingProviderSchema).readonly().nullable(),
  /** The region's page listing every offer for the title; `null` when TMDB gave none. */
  watchLink: z.string().nullable(),
})
export type StreamingTitle = z.infer<typeof StreamingTitleSchema>

/** A section the library is browsed by. `titles` is series and movies together (a person's titles). */
export const MEDIA_BROWSE_SECTIONS = ['series', 'movies', 'videos', 'titles'] as const
export const MediaBrowseSectionSchema = z.enum(MEDIA_BROWSE_SECTIONS)
export type MediaBrowseSection = z.infer<typeof MediaBrowseSectionSchema>

/**
 * The whole of a shelf of the home, whatever its kinds: `continue` is everything `listContinue`
 * draws from (a series by its title, a title the caller removed left out), `recent` everything
 * `listRecentlyAdded` does. The section is not applied.
 */
export const MEDIA_BROWSE_SHELVES = ['continue', 'recent'] as const
export const MediaBrowseShelfSchema = z.enum(MEDIA_BROWSE_SHELVES)
export type MediaBrowseShelf = z.infer<typeof MediaBrowseShelfSchema>

/**
 * The ages a limit is set at and titles are grouped by. A rating that says another age belongs to
 * the next one up (10 is 12, 17 is 18), so nothing passes a limit that its own rating is above.
 */
export const MEDIA_AGE_STEPS = [0, 6, 12, 14, 16, 18] as const
export const MediaAgeStepSchema = z.literal(MEDIA_AGE_STEPS)
export type MediaAgeStep = z.infer<typeof MediaAgeStepSchema>

/** How a browsed list is ordered. `watched` is the caller's own: what they watched last comes first. */
export const MEDIA_BROWSE_SORTS = ['title', 'added', 'year', 'watched'] as const
export const MediaBrowseSortBySchema = z.enum(MEDIA_BROWSE_SORTS)
export type MediaBrowseSortBy = z.infer<typeof MediaBrowseSortBySchema>

export const MediaBrowseSortSchema = z.object({
  by: MediaBrowseSortBySchema,
  direction: z.enum(['asc', 'desc']),
})
export type MediaBrowseSort = z.infer<typeof MediaBrowseSortSchema>

/**
 * What narrows a browsed list. Values of one field are alternatives (any of them matches), fields
 * add up (all of them must match). An absent or empty field narrows nothing.
 */
export const MediaBrowseFiltersSchema = z.object({
  states: z.array(MediaWatchStateSchema).max(MEDIA_WATCH_STATES.length).optional(),
  /** Genre names as the facets of the answer spell them, in the language asked for. */
  genres: z.array(z.string().min(1).max(80)).max(40).optional(),
  /** First years of decades: `2010` is 2010 to 2019. */
  decades: z.array(z.number().int().min(1800).max(2990)).max(30).optional(),
  /** Age steps; a title whose age is not known is in none. */
  ages: z.array(MediaAgeStepSchema).max(MEDIA_AGE_STEPS.length).optional(),
  /** Only the titles this person is credited in (cast, directors, creators). */
  personId: z.number().int().optional(),
})
export type MediaBrowseFilters = z.infer<typeof MediaBrowseFiltersSchema>

const facetOf = <V extends z.ZodType>(value: V) =>
  z.object({ value, count: z.number().int().nonnegative() })

/**
 * What each filter value would leave, counted over the whole section on the hub: a field's counts
 * honour the OTHER fields' choices and not its own, so a number is what ticking that value shows.
 */
export const MediaBrowseFacetsSchema = z.object({
  states: z.array(facetOf(MediaWatchStateSchema)).readonly(),
  /** Most titles first. Empty for a section whose titles carry no genre (videos). */
  genres: z.array(facetOf(z.string())).readonly(),
  /** Newest decade first; a title without a year is in none. */
  decades: z.array(facetOf(z.number().int())).readonly(),
  /** The youngest first; a title whose age is not known is in none. Absent from an older hub. */
  ages: z.array(facetOf(MediaAgeStepSchema)).readonly().optional(),
})
export type MediaBrowseFacets = z.infer<typeof MediaBrowseFacetsSchema>

/** Where a letter starts in a list ordered by title: `cursor` opens the list on its first title. */
export const MediaBrowseLetterSchema = z.object({
  /**
   * An upper-case letter; `#` for titles that start with a digit or a sign (before the letters);
   * `…` for titles in another script (after them).
   */
  letter: z.string(),
  cursor: z.string(),
})
export type MediaBrowseLetter = z.infer<typeof MediaBrowseLetterSchema>

export const MediaBrowsePageSchema = z.object({
  items: z.array(MediaItemSummarySchema).readonly(),
  /** Hand it back to read what follows; `null` at the end of the list. */
  nextCursor: z.string().nullable(),
  /** How many titles the filters leave. */
  total: z.number().int().nonnegative(),
  /** How many titles the section holds for the caller, filters aside. */
  sectionTotal: z.number().int().nonnegative(),
  facets: MediaBrowseFacetsSchema,
  /** The letters the filtered list holds, in list order; empty unless it is ordered by title. */
  letters: z.array(MediaBrowseLetterSchema).readonly(),
  /** The person of `filters.personId`; `null` without one, or when nothing the caller may see credits them. */
  person: MediaPersonSchema.nullable(),
})
export type MediaBrowsePage = z.infer<typeof MediaBrowsePageSchema>

/** A person found by name, with how many titles the caller may see credit them. */
export const MediaPersonHitSchema = MediaPersonSchema.extend({
  titleCount: z.number().int().positive(),
})
export type MediaPersonHit = z.infer<typeof MediaPersonHitSchema>

/** An episode found by its title, with the series it belongs to. */
export const MediaEpisodeHitSchema = MediaItemSummarySchema.extend({
  seriesTitle: z.string().nullable(),
})
export type MediaEpisodeHit = z.infer<typeof MediaEpisodeHitSchema>

const groupOf = <V extends z.ZodType>(item: V) =>
  z.object({
    items: z.array(item).readonly(),
    /** How many matched, of which `items` are the first. */
    total: z.number().int().nonnegative(),
  })

/** What a search found, in groups; each group is cut to the limit and says how many matched. */
export const MediaSearchResultsSchema = z.object({
  /** Series, movies, albums and loose videos. */
  titles: groupOf(MediaItemSummarySchema),
  people: groupOf(MediaPersonHitSchema),
  episodes: groupOf(MediaEpisodeHitSchema),
})
export type MediaSearchResults = z.infer<typeof MediaSearchResultsSchema>

/** How many titles with something to play. */
export const MediaTitleCountsSchema = z.object({
  movies: z.number().int().nonnegative(),
  series: z.number().int().nonnegative(),
})
export type MediaTitleCounts = z.infer<typeof MediaTitleCountsSchema>

/** One person as the administrator sees them: their age limit, and what they can see with it. */
export const MediaPersonAgeLimitSchema = z.object({
  userId: z.string(),
  username: z.string(),
  /** `null` when they have no limit, and when it is `unreadable`. */
  maxAge: MediaAgeStepSchema.nullable(),
  /**
   * Under a limit, titles, home videos and albums whose age is not known are shown too. Off until an
   * administrator turns it on; it changes nothing for a person without a limit.
   */
  showUnrated: z.boolean(),
  /** The stored limit cannot be read: this person is served nothing until it is set again. */
  unreadable: z.boolean(),
  /**
   * What they can see now, titles hidden from them by hand left out; `null` when `unreadable`, and when
   * it could not be counted.
   */
  sees: MediaTitleCountsSchema.nullable(),
})
export type MediaPersonAgeLimit = z.infer<typeof MediaPersonAgeLimitSchema>

export const MediaAgeLimitsSchema = z.object({
  /** Every account of the hub, by name. */
  people: z.array(MediaPersonAgeLimitSchema).readonly(),
  /** Titles of the library whose age is not known: a person with a limit sees them only with `showUnrated`. */
  unrated: MediaTitleCountsSchema,
})
export type MediaAgeLimits = z.infer<typeof MediaAgeLimitsSchema>

/**
 * The language the caller wants item text in (`title`, `overview`): a locale tag such as `it`; a
 * regional form (`it-IT`) reads as its language. Absent means the server's default language. A language
 * the item has no text in falls back to the server default, then to the text stored with the item.
 */
const LanguageInputSchema = z.string().min(2).max(35).optional()

const PageInputSchema = z.object({
  language: LanguageInputSchema,
  limit: z.number().int().positive().max(500).optional(),
  offset: z.number().int().nonnegative().optional(),
})

/** The players a film is judged for: each accepts its own containers, pictures and sounds. */
export const MEDIA_STREAM_PLAYERS = ['ios', 'android', 'web'] as const
export const MediaStreamPlayerSchema = z.enum(MEDIA_STREAM_PLAYERS)
export type MediaStreamPlayer = z.infer<typeof MediaStreamPlayerSchema>

export const MEDIA_STREAM_QUALITIES = ['automatic', 'original', '720p', '480p', '360p'] as const
export const MediaStreamQualitySchema = z.enum(MEDIA_STREAM_QUALITIES)
export type MediaStreamQuality = z.infer<typeof MediaStreamQualitySchema>

/**
 * What kept the film from being played as it is. `player-failed`: the player was given the film and
 * gave up. `dynamic-range`: the picture's colours cannot be carried over safely.
 */
export const MEDIA_STREAM_CAUSES = [
  'container',
  'video-codec',
  'dynamic-range',
  'audio-codec',
  'audio-track',
  'quality',
  'player-failed',
] as const
export const MediaStreamCauseSchema = z.enum(MEDIA_STREAM_CAUSES)
export type MediaStreamCause = z.infer<typeof MediaStreamCauseSchema>

/**
 * Why a film cannot be delivered as asked. `picture-conversion-needed`: only a new picture would do,
 * and the hub does not make that one; `cause` says what for (a smaller picture it does make: D1347). `not-probed`: its streams are not known.
 * `no-keyframe-index`: the file does not say where its keyframes are. The rest is the converter's.
 */
export const MEDIA_STREAM_REFUSALS = [
  'picture-conversion-needed',
  'not-probed',
  'no-keyframe-index',
  'file-unreadable',
  'unknown-audio-track',
  'converter-unavailable',
] as const
export const MediaStreamRefusalSchema = z.union([
  z.enum(MEDIA_STREAM_REFUSALS),
  MediaTranscodeRefusalSchema,
])
export type MediaStreamRefusal = z.infer<typeof MediaStreamRefusalSchema>

export const MediaStreamOpenResultSchema = z.discriminatedUnion('delivery', [
  /**
   * Play the file as it is, by the path or the links the item already has. `qualities`: what this
   * title can be watched as on this player, best first, with what each takes of the line.
   */
  z.object({
    delivery: z.literal('original'),
    qualities: z.array(MediaQualityOfferSchema).readonly(),
  }),
  z.object({
    delivery: z.literal('stream'),
    streamId: z.string(),
    /**
     * Hub-relative address of the playlist. It carries its own proof and needs no `Authorization`.
     * Its times are the film's own: a position in it is a position in the film.
     */
    url: z.string(),
    renewEveryMs: NonNegativeInt,
    cause: MediaStreamCauseSchema,
    /** What the stream carries: the film's own picture, or the smaller one that was asked for. */
    quality: MediaDeliveredQualitySchema,
    /** As for `original`. */
    qualities: z.array(MediaQualityOfferSchema).readonly(),
    soundConverted: z.boolean(),
    /** The sound track the stream carries, by its index in the file. */
    audioStream: NonNegativeInt.nullable(),
    /**
     * The subtitle renditions of the playlist, by the name the player reports; absent when it has
     * none. `fileId` is the external subtitle of the item a rendition is, `null` for a track inside
     * the film. `title` is the track's own title in the film, `null` or absent when it says none.
     */
    subtitles: z
      .array(
        z.object({
          name: z.string(),
          fileId: z.string().nullable(),
          forced: z.boolean(),
          title: z.string().nullable().optional(),
        }),
      )
      .optional(),
  }),
  z.object({
    delivery: z.literal('refused'),
    reason: MediaStreamRefusalSchema,
    cause: MediaStreamCauseSchema.nullable(),
    /** With `converter-busy`: which limit was met, in numbers; else `null`. */
    slots: MediaConversionSlotsSchema.nullable(),
  }),
])
export type MediaStreamOpenResult = z.infer<typeof MediaStreamOpenResultSchema>

/**
 * What the converter is told about a film: where it is now, or why it gets nothing. `hidden`: this
 * person may not see it (or it is unknown). `gone`: they may, and the file is not there.
 */
export const MediaConversionSourceSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('visible'),
    path: z.string(),
    size: NonNegativeInt,
    mtimeMs: NonNegativeInt,
    /** The subtitle files of the title, inside the library's folders; absent: none. */
    subtitleFiles: z
      .array(
        z.object({
          id: z.string(),
          path: z.string(),
          format: z.enum(EXTERNAL_SUBTITLE_FORMATS),
          language: z.string().nullable(),
          forced: z.boolean(),
        }),
      )
      .optional(),
    /** The subtitle files could not be listed: not "none", ask again. */
    subtitleFilesUnknown: z.literal(true).optional(),
  }),
  z.object({ state: z.enum(['hidden', 'gone']) }),
])
export type MediaConversionSource = z.infer<typeof MediaConversionSourceSchema>

/** Where the title an item is matched to came from. */
export const MediaMatchSourceSchema = z.enum([
  'chosen',
  'folder',
  'library-manager',
  'sidecar',
  'title',
  'none',
])
export type MediaMatchSource = z.infer<typeof MediaMatchSourceSchema>

/** What a film or a series of the library is matched to now. */
export const MediaMatchSchema = z.object({
  tmdbId: z.number().int().positive().nullable(),
  title: z.string(),
  year: z.number().int().nullable(),
  source: MediaMatchSourceSchema,
  /**
   * The base name of the film's file, or of the folder of a series; never a path. `null` when the
   * title has no file or no name is known.
   */
  fileName: z.string().nullable(),
})
export type MediaMatch = z.infer<typeof MediaMatchSchema>

/** One title of the film database an item can be matched to. */
export const MediaMatchCandidateSchema = z.object({
  tmdbId: z.number().int().positive(),
  title: z.string(),
  year: z.number().int().nullable(),
  overview: z.string().nullable(),
  posterUrl: z.string().nullable(),
  /** The one the item is matched to now. */
  current: z.boolean(),
})
export type MediaMatchCandidate = z.infer<typeof MediaMatchCandidateSchema>

export const MediaMatchChangeSchema = z.object({
  /** `pending`: the choice is stored, the details come with the next read. */
  status: z.enum(['applied', 'pending']),
  match: MediaMatchSchema,
  /** The household follows the title the item was matched to before; no follow is changed by itself. */
  followedAsOther: z.boolean(),
})
export type MediaMatchChange = z.infer<typeof MediaMatchChangeSchema>

export const mediaLibraryCapability = {
  name: 'media-library',
  scope: 'system',
  mode: 'singleton',
  // Every method not labelled otherwise is the 'media' feature (D921).
  role: { feature: 'media.library' },
  features: [
    {
      id: 'media.library',
      app: 'media',
      label: { key: 'feature.media.library', fallback: 'Media library' },
      description: {
        key: 'feature.media.library.description',
        fallback: 'Browse the media library.',
      },
      defaultRoles: ['admin', 'viewer'],
    },
  ],
  methods: {
    /** Series, sorted by title. */
    listSeries: method(PageInputSchema, MediaItemPageSchema, {
      caller: 'required',
    }),
    /** Movies, sorted by title. */
    listMovies: method(PageInputSchema, MediaItemPageSchema, {
      caller: 'required',
    }),
    /** The Videos section: albums and the videos that sit alone at the top level, sorted by title. */
    listVideos: method(PageInputSchema, MediaItemPageSchema, {
      caller: 'required',
    }),
    /** The videos of one album, newest published first, each with the caller's progress. */
    listAlbumVideos: method(
      z.object({ albumId: z.string().min(1), language: LanguageInputSchema }),
      z.array(MediaEpisodeSummarySchema).readonly(),
      { caller: 'required' },
    ),
    /** The seasons of a series, with how many episodes the caller has watched. */
    listSeasons: method(z.object({ seriesId: z.string().min(1) }), z.array(MediaSeasonSchema), {
      caller: 'required',
    }),
    /** The episodes of one season in order, each with the caller's progress. */
    listEpisodes: method(
      z.object({
        seriesId: z.string().min(1),
        seasonNumber: z.number().int(),
        language: LanguageInputSchema,
      }),
      z.array(MediaEpisodeSummarySchema).readonly(),
      { caller: 'required' },
    ),
    /** One item with its streams and direct-play path; `null` when the id is unknown. */
    getItem: method(
      z.object({ itemId: z.string().min(1), language: LanguageInputSchema }),
      MediaItemDetailSchema.nullable(),
      { caller: 'required' },
    ),
    /**
     * Signed, expiring links to the bytes of one item, for a `<video>` that cannot send a
     * credential (a web page on another origin than the hub). `video` and every `subtitles` value
     * are hub-relative URLs that carry their own proof and name exactly this item: they need no
     * `Authorization`, and `expiresAt` (epoch ms) is when they stop working. `null` when the id is
     * unknown, blocked for the caller, or has no file.
     *
     * See D707.
     */
    getPlaybackLinks: method(
      z.object({ itemId: z.string().min(1) }),
      PlaybackLinksSchema.nullable(),
      { caller: 'required' },
    ),
    /**
     * How this device should play a film. The hub picks the first way that works: the file as it is,
     * else the same picture in a segmented stream with the sound converted only if it must be. When
     * the player then gives up, ask again with `failed` naming what was tried. A stream replaces the
     * one this device had; the same film asked again in the same way is the same stream. `null` when
     * the id is unknown, hidden from the caller, or has no file.
     *
     * `quality`: a smaller picture (`720p`, `480p`, `360p`) is made by the hub, never larger than
     * the film: one the film is not larger than is answered as `original`. `automatic` is the film
     * itself unless `bandwidthKbps` says the line does not carry it (`pickAutomaticQuality`, D1347);
     * a smaller picture it chose that cannot be had now is answered as the film itself, not refused.
     */
    openStream: method(
      z.object({
        itemId: NonEmptyString,
        /** An id the device minted for itself. */
        clientId: z.string().min(1).max(64),
        player: MediaStreamPlayerSchema,
        quality: MediaStreamQualitySchema.optional(),
        /** The sound track to play, by its index in the file. Absent: the file's own first choice. */
        audioStream: NonNegativeInt.optional(),
        positionMs: NonNegativeInt.optional(),
        failed: z.enum(['original', 'stream']).optional(),
        /** With `automatic`: what the device measured its line to carry. Absent: not measured. */
        bandwidthKbps: z.number().int().positive().max(10_000_000).optional(),
      }),
      MediaStreamOpenResultSchema.nullable(),
      { kind: 'mutation', caller: 'required' },
    ),
    /** Keep a stream of the caller converting; call it every `renewEveryMs` while the player is open. */
    renewStream: method(z.object({ streamId: NonEmptyString }), MediaStreamStateSchema, {
      kind: 'mutation',
      caller: 'required',
    }),
    /** End a stream of the caller. */
    closeStream: method(z.object({ streamId: NonEmptyString }), MediaStreamStateSchema, {
      kind: 'mutation',
      caller: 'required',
    }),
    /**
     * How a title can be taken offline by this phone. `null` when the id is unknown, hidden from the
     * caller, or has no file.
     */
    offlineOptions: method(
      z.object({ itemId: NonEmptyString, player: MediaStreamPlayerSchema }),
      MediaOfflineOptionsSchema.nullable(),
      { caller: 'required' },
    ),
    /**
     * Ask for a copy. The same title, choice and tracks asked twice are the same copy. `null` as for
     * `offlineOptions`.
     */
    prepareOfflineCopy: method(
      z.object({
        itemId: NonEmptyString,
        /** An id the device minted for itself. */
        clientId: z.string().min(1).max(64),
        player: MediaStreamPlayerSchema,
        choice: MediaOfflineChoiceSchema,
        /** Sound tracks by their index in the film; empty: the film's own first choice. */
        audioTracks: z.array(NonNegativeInt).max(16),
        /** Subtitles by the id `offlineOptions` gave them. */
        subtitles: z.array(NonEmptyString).max(32),
      }),
      MediaOfflinePrepareResultSchema.nullable(),
      { kind: 'mutation', caller: 'required' },
    ),
    /** The caller's copies on this device. The event tells a change; this list is the truth. */
    listOfflineCopies: method(
      z.object({ clientId: z.string().min(1).max(64) }),
      z.array(MediaOfflineCopySchema).readonly(),
      { caller: 'required' },
    ),
    /**
     * The files of a ready copy, each with an address for this person and device. Asked again, new
     * addresses for the same bytes. `null` when the copy is not the caller's, not ready, or not
     * theirs to see any more.
     */
    openOfflineCopy: method(
      z.object({
        copyId: MediaOfflineCopyIdSchema,
        clientId: z.string().min(1).max(64),
        language: LanguageInputSchema,
      }),
      MediaOfflinePackageSchema.nullable(),
      { kind: 'mutation', caller: 'required' },
    ),
    /** Cancelled, or the phone has everything: its addresses stop. */
    dropOfflineCopy: method(
      z.object({ copyId: MediaOfflineCopyIdSchema, clientId: z.string().min(1).max(64) }),
      z.object({ dropped: z.boolean() }),
      { kind: 'mutation', caller: 'required' },
    ),
    /** What the phone asks at each contact: for each copy it holds, keep it or remove it. */
    checkOfflineCopies: method(
      z.object({ copyIds: z.array(MediaOfflineCopyIdSchema).max(500) }),
      z.array(MediaOfflineVerdictSchema).readonly(),
      // Not the Media feature: a person who lost it is still told to remove what they hold.
      { caller: 'required', role: 'baseline' },
    ),
    /**
     * The file of a film as one person may see it NOW, for the hub's own converter, which asks again
     * while it serves them. It throws when that cannot be read: an unreadable answer is not "hidden".
     */
    conversionSource: method(
      z.object({ itemId: NonEmptyString, userId: NonEmptyString }),
      MediaConversionSourceSchema,
      { auth: 'admin', role: 'admin' },
    ),
    /**
     * The episodes of one season the metadata source lists and the library holds no file for, and how
     * many each season lacks. Known only for a followed series: `null` when nobody follows it, its
     * catalog is not read yet, the library numbers it another way, or the caller cannot see it. A
     * caller never reads `null` as "nothing is missing".
     */
    listAbsentEpisodes: method(
      z.object({
        seriesId: z.string().min(1),
        seasonNumber: z.number().int().nonnegative(),
      }),
      MediaAbsentEpisodesSchema.nullable(),
      { caller: 'required' },
    ),
    /** Series and movies whose title contains the query, case and accents ignored. */
    search: method(
      z.object({
        query: z.string().min(1),
        limit: z.number().int().positive().max(100).optional(),
        language: LanguageInputSchema,
      }),
      z.array(MediaItemSummarySchema).readonly(),
      { caller: 'required' },
    ),
    /**
     * One page of a section, filtered and ordered on the hub, with what every filter value would
     * leave. A list of any length is read by handing `nextCursor` back: the cursor names the last
     * title read, so a library that changes between two pages repeats none and skips none.
     * An unreadable cursor is refused (`bad-cursor`).
     */
    browse: method(
      z.object({
        section: MediaBrowseSectionSchema,
        language: LanguageInputSchema,
        limit: z.number().int().positive().max(100).optional(),
        cursor: z.string().min(1).max(600).optional(),
        /** Absent: by title, A first. */
        sort: MediaBrowseSortSchema.optional(),
        filters: MediaBrowseFiltersSchema.optional(),
        /**
         * The list behind a shelf instead of a section. An older hub ignores it and lists the
         * section, so a caller sends the section and filters that come closest.
         */
        shelf: MediaBrowseShelfSchema.optional(),
        /** Only titles with something to play: a file of their own, or an episode or video with one. */
        playable: z.boolean().optional(),
      }),
      MediaBrowsePageSchema,
      { caller: 'required' },
    ),
    /**
     * Titles, people (cast, directors, creators) and episodes whose name contains the query, case
     * and accents ignored; a match at the start of a word comes before one inside. `limit` bounds
     * each group.
     */
    searchLibrary: method(
      z.object({
        query: z.string().min(1).max(200),
        limit: z.number().int().positive().max(60).optional(),
        language: LanguageInputSchema,
      }),
      MediaSearchResultsSchema,
      { caller: 'required' },
    ),
    /**
     * Titles that are NOT in the library, found online, with the subscribed streaming services that
     * offer them. Empty when no TMDB token or no service is configured, and for a caller with an age
     * limit: the hub does not know the rating of a title it does not hold.
     */
    searchElsewhere: method(
      z.object({
        query: z.string().min(1),
        limit: z.number().int().positive().max(20).optional(),
        language: LanguageInputSchema,
      }),
      z.array(StreamingTitleSchema).readonly(),
      { caller: 'required', systemCaller: true },
    ),
    /** The series and movies added most recently. */
    listRecentlyAdded: method(
      z.object({
        limit: z.number().int().positive().max(100).optional(),
        language: LanguageInputSchema,
      }),
      z.array(MediaRecentEntrySchema).readonly(),
      { caller: 'required' },
    ),
    /** The caller's series and movies they watchlisted, the latest added first. */
    listWatchlist: method(PageInputSchema, MediaItemPageSchema, {
      caller: 'required',
    }),
    /**
     * Put a series or a movie on the caller's watchlist, or take it off. Idempotent: the answer is the
     * state now. An episode is refused (`watchlist-kind`).
     */
    setWatchlisted: method(
      z.object({ itemId: z.string().min(1), on: z.boolean() }),
      z.object({ on: z.boolean() }),
      { kind: 'mutation', caller: 'required' },
    ),
    /** Genres, runtime, rating, crew and cast of one item; `null` when the id is unknown. */
    getItemDetails: method(
      z.object({ itemId: z.string().min(1), language: LanguageInputSchema }),
      MediaItemDetailsSchema.nullable(),
      { caller: 'required' },
    ),
    /** The caller's progress in one item; `null` when they have none. */
    getProgress: method(z.object({ itemId: z.string().min(1) }), MediaProgressSchema.nullable(), {
      caller: 'required',
    }),
    /**
     * Record the caller's position. The write with the later `updatedAt` wins, so an
     * offline replay can arrive late and out of order; an older write is ignored and
     * the stored row is answered.
     */
    setProgress: method(
      z.object({
        itemId: z.string().min(1),
        positionMs: z.number().int().nonnegative(),
        durationMs: z.number().int().nonnegative(),
        updatedAt: z.number().int().nonnegative(),
        /** The device writing; kept with the position, so a write that loses the race changes neither. */
        device: MediaProgressDeviceSchema.optional(),
        /**
         * Whether playback goes on after this write: `false` for the one made on pause, exit or
         * end, so the device stops reading as playing at once. Absent from an app that does not
         * say: the arrival time alone decides.
         */
        playing: z.boolean().optional(),
      }),
      MediaProgressSchema,
      { kind: 'mutation', caller: 'required' },
    ),
    /** Mark one item watched, or unwatched (`watched: false` also rewinds it). */
    markWatched: method(
      z.object({
        itemId: z.string().min(1),
        watched: z.boolean().optional(),
        updatedAt: z.number().int().nonnegative(),
      }),
      MediaProgressSchema,
      { kind: 'mutation', caller: 'required' },
    ),
    /** What the caller started and did not finish, the latest first. */
    listContinue: method(
      z.object({
        limit: z.number().int().positive().max(100).optional(),
        language: LanguageInputSchema,
      }),
      z.array(MediaContinueEntrySchema).readonly(),
      { caller: 'required' },
    ),
    /**
     * Take one title out of the caller's continue watching: a movie or a video by its id, a series by
     * the id of any of its episodes or its own. Nothing of the watched history is deleted, and the
     * title is listed again as soon as a position of the caller reaches the hub after the removal
     * (the hub's own clock decides, never a device's). `dismissed` is false when the caller has
     * nothing started there.
     */
    dismissContinue: method(
      z.object({ itemId: z.string().min(1) }),
      z.object({ dismissed: z.boolean() }),
      { kind: 'mutation', caller: 'required' },
    ),
    /** The caller's playback preferences. Never `null`: a person who chose nothing has every field `null`. */
    getPlaybackPrefs: method(z.object({}), MediaPlaybackPrefsSchema, { caller: 'required' }),
    /**
     * Write the named fields of the caller's playback preferences and answer all of them. With
     * `onlyUnset`, a field the hub already holds is kept: that is how a device hands over what was
     * kept on it, once, without replacing a choice made elsewhere.
     */
    setPlaybackPrefs: method(
      z.object({ values: MediaPlaybackPrefsPatchSchema, onlyUnset: z.boolean().optional() }),
      MediaPlaybackPrefsSchema,
      { kind: 'mutation', caller: 'required' },
    ),
    /** The languages the caller chose inside one series. Never `null`: nothing chosen is every field `null`. */
    getSeriesLanguage: method(
      z.object({ seriesId: z.string().min(1) }),
      MediaSeriesLanguageSchema,
      {
        caller: 'required',
      },
    ),
    /** Remember the languages the caller chose inside one series; a field left out is not touched. */
    setSeriesLanguage: method(
      z.object({ seriesId: z.string().min(1) }).extend(MediaSeriesLanguageSchema.partial().shape),
      MediaSeriesLanguageSchema,
      { kind: 'mutation', caller: 'required' },
    ),
    /**
     * Subtitles an online provider offers for the item, in the language asked (an ISO 639-1 code).
     * Refused with a code-prefixed message: `not-configured`, `rate-limited`, `not-found`, `rejected`, `upstream`.
     */
    searchSubtitles: method(
      z.object({
        itemId: z.string().min(1),
        language: z.string().min(2).max(12),
      }),
      z.array(SubtitleSearchResultSchema).readonly(),
      { caller: 'required', systemCaller: true },
    ),
    /**
     * Download one search result and keep it as a sidecar of the item: the answer is the new track,
     * served like any other (`externalSubtitles`). Spends one of the day's downloads; also refused with
     * `quota-exhausted`. `language` names the track when the file does not.
     */
    fetchSubtitle: method(
      z.object({
        itemId: z.string().min(1),
        fileId: z.number().int().positive(),
        language: z.string().min(2).max(12).optional(),
      }),
      ExternalSubtitleSchema,
      { kind: 'mutation', caller: 'required', systemCaller: true },
    ),
    /** The online subtitle allowance left, from the last download answer; unknown fields are `null`. */
    subtitleQuota: method(z.object({}), SubtitleQuotaSchema, {
      caller: 'required',
      systemCaller: true,
    }),
    /**
     * The highest age the caller may see, `null` without a limit, and whether titles whose age is not
     * known are shown under it. Only an administrator changes either.
     */
    getAgeLimit: method(
      z.object({}),
      z.object({ maxAge: MediaAgeStepSchema.nullable(), showUnrated: z.boolean() }),
      { caller: 'required' },
    ),
    /** The age limit of every person, with how many titles each can see. */
    listAgeLimits: method(z.object({}), MediaAgeLimitsSchema, { auth: 'admin', role: 'admin' }),
    /**
     * Set the highest age a person may see (`null` lifts it), whether titles whose age is not known
     * are shown under it, or both, and answer how they stand after it. A field left out keeps what is
     * stored, so lifting a limit does not forget the switch. The limit holds everywhere the library is read: lists, search, counts, shelves, one title, and the
     * media files, links already made included. Refused with `unknown-user`, and with
     * `age-limit-unreadable` when only the switch is given and the stored limit cannot be read.
     */
    setAgeLimit: method(
      z
        .object({
          userId: z.string().min(1),
          maxAge: MediaAgeStepSchema.nullable().optional(),
          showUnrated: z.boolean().optional(),
        })
        .refine((input) => input.maxAge !== undefined || input.showUnrated !== undefined, {
          message: 'give maxAge, showUnrated or both',
        }),
      MediaPersonAgeLimitSchema,
      // The caller is who the audit log names.
      { kind: 'mutation', auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * What a film or a series is matched to now. An episode follows its series. Refused with
     * `unknown-item` (also one hidden from the caller) or `not-a-film-or-series`.
     */
    getMatch: method(z.object({ itemId: z.string().min(1) }), MediaMatchSchema, {
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /**
     * Read-only: the titles a film or a series could be matched to, at most 20. Without `term` the name
     * read from the file is searched. A search that failed is refused, never an empty list:
     * `tmdb-not-configured`, `tmdb-unavailable`, besides the refusals of `getMatch`.
     */
    listMatchCandidates: method(
      z.object({
        itemId: z.string().min(1),
        term: z.string().trim().min(1).optional(),
        year: z.number().int().min(1870).max(2200).optional(),
      }),
      z.array(MediaMatchCandidateSchema).readonly(),
      { auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * Choose the title a film or a series is matched to; `null` goes back to the automatic match. The
     * choice wins over every other source and survives a rescan. The item keeps its id. The title, year,
     * plot, picture addresses and rating of this item (of a series, its episodes too) are read before the
     * answer; pictures are fetched when first asked for, and the collection of a film follows the next
     * time collections are read. When a source does not answer the answer is `pending`, its age is not
     * known, and a later scan completes it. A choice is dropped when the item's own source comes to name
     * another title. Refused like `getMatch`, and with `tmdb-not-configured` or `tmdb-not-found`.
     */
    setMatch: method(
      z.object({ itemId: z.string().min(1), tmdbId: z.number().int().positive().nullable() }),
      MediaMatchChangeSchema,
      { kind: 'mutation', auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * The pictures one season of a series may take: the sources' posters of that season, the series
     * poster and the picture files of its folder. A source that did not answer sets `unread`. Refused
     * with `unknown-item` (also one hidden from the caller) or `not-a-series`.
     */
    listSeasonCovers: method(
      z.object({ seriesId: z.string().min(1), seasonNumber: z.number().int().nonnegative() }),
      MediaSeasonCoversSchema,
      { auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * Put one of the listed pictures on a season, for the whole home; `null` goes back to the
     * automatic one. The choice survives rescans and a new match of the same title. Refused like
     * `listSeasonCovers`, and with `unknown-cover` (not one the hub lists) or `source-unavailable`.
     */
    setSeasonCover: method(
      z.object({
        seriesId: z.string().min(1),
        seasonNumber: z.number().int().nonnegative(),
        coverId: z.string().min(1).max(64).nullable(),
      }),
      z.object({ chosenId: z.string().nullable() }),
      { kind: 'mutation', auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /** Start a scan of every source now; answers at once, the scan runs in the background. */
    rescan: method(z.object({}), z.object({ started: z.boolean() }), {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
    }),
    /**
     * Follow a series or a movie, household-wide. `kind` defaults to `series`. A movie is followed by `tmdbId`
     * alone (nothing else is accepted with `kind: 'movie'`), and is wanted once its home release has come and
     * the library holds no file for it. Series: give the library `seriesId`, or a `tmdbId` for one
     * not on disk, or a `tvdbId` (resolved to TMDB; `tvdb-not-found` when TMDB has none). `fromSeason` (default 1, every season) is the first season wanted. Idempotent: following
     * again updates `fromSeason`. Fetches the aired-episode catalog at once. Refused with a code-prefixed
     * message: `not-a-series`, `no-tmdb-id`, `tmdb-not-configured`, `tmdb-not-found`, `tvdb-not-found`.
     */
    follow: method(
      z
        .object({
          kind: z.enum(['series', 'movie']).optional(),
          seriesId: z.string().min(1).optional(),
          tmdbId: z.number().int().positive().optional(),
          tvdbId: z.number().int().positive().optional(),
          fromSeason: z.number().int().min(1).optional(),
        })
        .refine(
          (input) =>
            input.kind === 'movie'
              ? input.tmdbId !== undefined &&
                input.seriesId === undefined &&
                input.tvdbId === undefined &&
                input.fromSeason === undefined
              : [input.seriesId, input.tmdbId, input.tvdbId].filter((key) => key !== undefined)
                  .length === 1,
          {
            message: 'give exactly one of seriesId, tmdbId and tvdbId (a movie: tmdbId alone)',
          },
        ),
      FollowedSchema,
      { kind: 'mutation', auth: 'admin', role: 'admin' },
    ),
    /**
     * Read-only: what a `tvdbId` resolves to (TMDB id, title, year) and whether that series is followed
     * already. Resolves exactly as `follow` does and writes nothing; refused with `tvdb-not-found` (or
     * `tmdb-not-configured`) the same way.
     */
    lookupSeries: method(
      z.object({ tvdbId: z.number().int().positive() }),
      z.object({
        tmdbId: z.number().int().positive(),
        title: z.string(),
        year: z.number().int().nullable(),
        followed: z.boolean(),
      }),
      { auth: 'admin', role: 'admin' },
    ),
    /** Stop following a series and drop its catalog. Idempotent: `removed` is false when it was not followed. */
    unfollow: method(z.object({ id: z.string().min(1) }), z.object({ removed: z.boolean() }), {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
    }),
    /** The followed series and movies, by title; a series with how many aired episodes are missing and the next air date, a movie with its home release, its day in cinemas and whether a file exists. What the person asking may not see is left out, here, in `wanted`, in `calendar` and in the two searches: hidden from them, or above their age limit in any copy the library holds. A title the library does not hold has no known age, so a person with a limit is told of it only with `showUnrated`. An addon's own call reads them all. */
    listFollowed: method(z.object({}), z.array(FollowedSchema).readonly(), {
      auth: 'admin',
      role: 'admin',
      caller: 'required',
      systemCaller: true,
    }),
    /**
     * What a downloader should fetch: episodes aired (air date today or earlier, server date) of a followed
     * series, from `fromSeason` on (never season 0), with no episode file in the library for that
     * series, season and episode (a multi-episode file covers its range). Oldest air date first. Matching is by
     * TMDB season and episode numbers: a library numbered differently (absolute numbering, split seasons)
     * shows as wanted. A followed movie is listed as `kind: 'movie'` once its home release is today or earlier
     * and the library holds no file for its TMDB id; `limit` applies to the merged list, oldest date first.
     */
    wanted: method(
      z.object({ limit: z.number().int().positive().max(1000).optional() }),
      z.array(WantedSchema).readonly(),
      { auth: 'admin', role: 'admin', caller: 'required', systemCaller: true },
    ),
    /** The whole catalog of one follow (aired or not, specials excluded). Refused with `unknown-follow`, also for a title hidden from the caller. */
    followEpisodes: method(
      z.object({ followId: z.string().min(1) }),
      z.array(FollowEpisodeSchema).readonly(),
      { auth: 'admin', role: 'admin', caller: 'required', systemCaller: true },
    ),
    /** Episodes of followed series airing, and followed movies coming out or to cinemas, after today and within `days` days, soonest first; `includeToday` adds today's, on disk or not. */
    calendar: method(
      z.object({
        days: z.number().int().positive().max(366),
        includeToday: z.boolean().optional(),
      }),
      z.array(FollowCalendarItemSchema).readonly(),
      { auth: 'admin', role: 'admin', caller: 'required', systemCaller: true },
    ),
    /**
     * Where a file of one season belongs: the season folder the library already sees (named as it is on
     * disk), else the series folder with a season folder named `Season NN`, else
     * `<first series library root>/<Title (Year)>/Season NN`. Refused with `unknown-follow` or
     * `no-series-root` (no series folder is configured to build a new path in).
     */
    destination: method(
      z.object({
        followId: z.string().min(1),
        season: z.number().int().min(1),
      }),
      FollowDestinationSchema,
      { auth: 'admin', role: 'admin' },
    ),
    /**
     * Where a new file of one FOLLOWED movie belongs: the folder of the library item already holding its
     * file, else `<first movie library root>/<Title (Year)>` (no year when unknown). Refused with
     * `not-followed` (the TMDB id is not a followed movie) or `no-movie-root` (no movie folder is
     * configured to build a new path in).
     */
    movieDestination: method(
      z.object({ tmdbId: z.number().int().positive() }),
      MovieDestinationSchema,
      { auth: 'admin', role: 'admin' },
    ),
    /**
     * Read-only: TMDB movies matching a title, at most 20, each with whether it is followed already.
     * Refused with `tmdb-not-configured` while no TMDB token is set, `tmdb-unavailable` when TMDB answers unreadably.
     */
    lookupMovies: method(
      z.object({ term: z.string().trim().min(1) }),
      z.array(MovieLookupHitSchema).readonly(),
      { auth: 'admin', role: 'admin', caller: 'required', systemCaller: true },
    ),
    /**
     * Read-only: TMDB series matching a title, at most 20, each with whether it is followed already. A hit is
     * followed with `follow({ kind: 'series', tmdbId })`, on disk or not.
     * Refused with `tmdb-not-configured` while no TMDB token is set, `tmdb-unavailable` when TMDB answers unreadably.
     */
    searchSeries: method(
      z.object({ term: z.string().trim().min(1) }),
      z.array(SeriesSearchHitSchema).readonly(),
      { auth: 'admin', role: 'admin', caller: 'required', systemCaller: true },
    ),
    /**
     * The collection a movie of the library belongs to, by TMDB. Reads TMDB when it is not known yet, or
     * was read long ago; what cannot be read is said so, never as "none".
     */
    getMovieCollection: method(
      z.object({ itemId: z.string().min(1) }),
      MediaMovieCollectionSchema,
      { caller: 'required' },
    ),
    /**
     * One collection. A followed one is answered as it was last read, another is read from TMDB. Refused
     * with `tmdb-not-configured`, `tmdb-unavailable` or `collection-not-found`, the last also when the
     * person who asks may see none of its movies.
     */
    getCollection: method(
      z.object({ collectionId: z.number().int().positive() }),
      MediaCollectionSchema,
      { caller: 'required' },
    ),
    /** The collections the household follows, by name. */
    listCollections: method(z.object({}), z.array(MediaCollectionSchema).readonly(), {
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /**
     * Read-only: TMDB collections matching a name, each with whether it is followed already. A person
     * with an age limit is answered none.
     */
    searchCollections: method(
      z.object({ term: z.string().trim().min(1) }),
      z.array(MediaCollectionHitSchema).readonly(),
      { auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * Follow a collection, household-wide: every movie of it without a file is followed now, and so is
     * each one TMDB adds later. A movie that is in the library is not followed. Following it again changes
     * nothing. Refused like `getCollection`.
     */
    followCollection: method(
      z.object({ collectionId: z.number().int().positive() }),
      MediaCollectionFollowedSchema,
      { kind: 'mutation', auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * Stop following a collection and the movies it had followed; one somebody followed by itself stays.
     * Idempotent: `removed` is false when it was not followed. To stop one movie of it use `unfollow`: it
     * is not followed again by the collection.
     */
    unfollowCollection: method(
      z.object({ collectionId: z.number().int().positive() }),
      z.object({ removed: z.boolean() }),
      { kind: 'mutation', auth: 'admin', role: 'admin' },
    ),
    /** Read a followed collection from TMDB now. When TMDB does not answer, `unanswered` says so. */
    refreshCollection: method(
      z.object({ collectionId: z.number().int().positive() }),
      MediaCollectionSchema,
      { kind: 'mutation', auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * The files of a film or a series: folder, free space, sizes and what each file is doing. Refused
     * with `unknown-item` (also one hidden from the caller) or `not-a-film-or-series`. This and every
     * method of the bin is refused with `forbidden` unless an administrator signed in themselves.
     */
    getTitleFiles: method(z.object({ itemId: z.string().min(1) }), MediaTitleFilesSchema, {
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /** Read-only: what moving these files (all of the title's without `fileIds`) to the bin would do. */
    previewFileBin: method(
      z.object({
        itemId: z.string().min(1),
        fileIds: z.array(z.string().min(1)).min(1).optional(),
      }),
      MediaBinPreviewSchema,
      { auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * Move files of a title (all without `fileIds`) to the bin of their library folder. A file that
     * cannot be moved stays and is answered with its reason; the others go on. `stopFetching` also
     * stops following the film or the series, and is refused with `stop-fetching-unavailable`, moving
     * nothing, when the preview answers `unavailable`.
     */
    binFiles: method(
      z.object({
        itemId: z.string().min(1),
        fileIds: z.array(z.string().min(1)).min(1).optional(),
        stopFetching: z.boolean(),
      }),
      MediaBinMoveSchema,
      { kind: 'mutation', auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /** What the bin holds, newest first. */
    listBin: method(z.object({}), MediaBinListSchema, {
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /** Put the files of one bin entry back; a file whose place is taken stays in the bin. */
    restoreBinEntry: method(z.object({ entryId: z.string().min(1) }), MediaBinRestoreSchema, {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /** Delete for good what one entry holds, or the whole bin without `entryId`. */
    emptyBin: method(z.object({ entryId: z.string().min(1).optional() }), MediaBinEmptySchema, {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /** How many days a file stays in the bin. Raising it lengthens what is there, lowering does not. */
    setBinKeepDays: method(
      z.object({ days: MediaBinKeepDaysSchema }),
      z.object({ keepDays: z.number().int() }),
      { kind: 'mutation', auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * Where a film or a series can be kept: the library folders of its kind with free space and the
     * folders they hold. Like every method of the files, for an administrator who signed in.
     */
    listMoveTargets: method(z.object({ itemId: z.string().min(1) }), MediaMoveTargetsSchema, {
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /** Read-only: which of the title's files a folder already has. */
    previewUseFolder: method(MediaTargetSchema, MediaUseFolderPreviewSchema, {
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /**
     * Look for the title's files in a folder that already has them. Nothing is moved or deleted; the
     * title keeps its ids, marks and match.
     */
    useFolder: method(MediaTargetSchema, MediaUseFolderSchema, {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /** Read-only: what moving the title to that folder would take, and what forbids it. */
    previewMove: method(MediaTargetSchema, MediaMovePreviewSchema, {
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /**
     * Move the title's files to that folder, answering at once. A file of another disk is copied and
     * checked first, and no original is removed until every file is. Nothing is ever overwritten.
     */
    startMove: method(MediaTargetSchema, MediaMoveStartSchema, {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /** The running move, or the last one; `null` when there was none. */
    getMoveStatus: method(
      z.object({ operationId: z.string().min(1).optional() }),
      MediaMoveStatusSchema.nullable(),
      { auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * Stop a move. While copying, its copies are removed and the originals were not touched. In a
     * last step that is not advancing it ends where it is and no file is deleted.
     */
    stopMove: method(
      z.object({ operationId: z.string().min(1) }),
      z.object({ stopping: z.boolean() }),
      { kind: 'mutation', auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /** Who moved, restored or deleted what, newest first; of one title with `itemId`, before the limit. */
    listFileHistory: method(
      z.object({
        limit: z.number().int().min(1).max(100).optional(),
        itemId: z.string().min(1).optional(),
      }),
      MediaFileHistorySchema,
      { auth: 'admin', role: 'admin', caller: 'required' },
    ),
    /**
     * Pick up new files under a path: it must lie inside a configured library folder (`path-outside-library`
     * otherwise). The scanner has no per-folder pass, so this starts the whole-library scan (like `rescan`).
     */
    rescanPath: method(z.object({ path: z.string().min(1) }), RescanPathResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
    }),
    /** Where the scan is and what the last one did. */
    getScanStatus: method(z.object({}), MediaScanStatusSchema, {
      auth: 'admin',
      role: 'admin',
    }),
  },
  vocabulary: {
    notOperatorFacing: 'the media library is a viewer app surface, not a device action',
  },
} as const satisfies CapabilityDefinition

export type IMediaLibraryProvider = InferProvider<typeof mediaLibraryCapability>
