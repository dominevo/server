/**
 * media-player-facts — what the player says about the title it plays: its name as one heading,
 * the line of details, and where the picture sits in an upright window. Pure: a fact the library
 * does not have is left out, never guessed.
 */
import type { MediaItemDetails, MediaItemSummary } from './media-model.js'
import type { SurfaceBand } from './media-player-gestures.js'
import { formatDuration } from './media-progress.js'
import { SPACING } from './media-tokens.js'

/** `S2 E1`: the player's short code. */
export function shortEpisodeCode(
  item: Pick<MediaItemSummary, 'seasonNumber' | 'episodeNumber'>,
): string {
  return `S${String(item.seasonNumber ?? 0)} E${String(item.episodeNumber ?? 0)}`
}

type HeadingItem = Pick<
  MediaItemSummary,
  'kind' | 'title' | 'seasonNumber' | 'episodeNumber' | 'year'
>

export interface PlayerHeading {
  /** The series of an episode; `null` for anything else, or while it is not known. */
  readonly series: string | null
  /** The whole name: `S2 E1 · title` for an episode. */
  readonly heading: string
}

export function playerHeading(item: HeadingItem | null, seriesTitle: string | null): PlayerHeading {
  if (item === null) return { series: null, heading: '' }
  if (item.kind !== 'episode') return { series: null, heading: item.title }
  const heading =
    item.episodeNumber === null ? item.title : `${shortEpisodeCode(item)} · ${item.title}`
  return { series: seriesTitle, heading }
}

export interface PlayerFactsInput {
  readonly kind: MediaItemSummary['kind']
  readonly durationMs: number | null
  readonly year: number | null
  /** A video's publish date, ms since epoch. */
  readonly publishedAt: number | null
  readonly resolution: string | null
  readonly details: Pick<MediaItemDetails, 'certification' | 'runtimeMinutes'> | null
  readonly language: string
}

/**
 * Length, date, picture height, rating. The library holds no air date of an episode it has, so an
 * episode's line has none; a film says its year, a video the day it was published.
 */
export function playerFacts({
  kind,
  durationMs,
  year,
  publishedAt,
  resolution,
  details,
  language,
}: PlayerFactsInput): readonly string[] {
  const minutes = details?.runtimeMinutes ?? null
  const length = durationMs ?? (minutes === null ? null : minutes * 60_000)
  const date =
    publishedAt !== null
      ? new Date(publishedAt).toLocaleDateString(language, {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })
      : kind === 'movie' && year !== null
        ? String(year)
        : null
  const certification = details?.certification?.trim() ?? ''
  return [
    length === null ? null : formatDuration(length),
    date,
    resolution,
    certification === '' ? null : certification,
  ].filter((part) => part !== null)
}

/** The size of a window, or of a picture. */
export interface PlayerSize {
  readonly width: number
  readonly height: number
}

/** An upright window: taller than wide. */
export function isUpright(window: PlayerSize): boolean {
  return window.height > window.width
}

/** A picture in an upright window takes at most this share of it. */
const PICTURE_SHARE = 0.42
const DEFAULT_RATIO = 16 / 9

export interface PictureBandInput {
  readonly width: number
  readonly height: number
  /** Where the top row ends. */
  readonly top: number
  readonly video: PlayerSize | null
}

/** Where the picture sits, under the top row of an upright window. */
export function pictureBand({ width, height, top, video }: PictureBandInput): SurfaceBand {
  const ratio = video === null || video.height <= 0 ? DEFAULT_RATIO : video.width / video.height
  const tall = Math.round(Math.min(width / ratio, height * PICTURE_SHARE))
  return { top, bottom: top + tall }
}

/** The height of one button under the bar, and of the bar's own row. */
export const DOCK_BUTTON_HEIGHT = 48
export const SEEK_ROW_HEIGHT = 44

/** The rows the buttons under the bar take: one where the window is wide, else the first alone and the others below. */
export function dockRows(buttons: number, upright: boolean): number {
  if (buttons <= 0) return 0
  return upright && buttons > 1 ? 2 : 1
}

export interface PlayerFootInput {
  readonly buttons: number
  readonly upright: boolean
  readonly insetBottom: number
}

/** How much of the window's foot the bar and its buttons take, shown or not: the texts above never reach into it. */
export function playerFoot({ buttons, upright, insetBottom }: PlayerFootInput): number {
  const rows = dockRows(buttons, upright)
  const dock = rows * DOCK_BUTTON_HEIGHT + Math.max(0, rows - 1) * SPACING.md
  return insetBottom + SPACING.md + SEEK_ROW_HEIGHT + dock
}

/** The description of an upright window: three lines at most. */
export const OVERVIEW_LINES = 3
export const OVERVIEW_LINE_HEIGHT = 19

/**
 * How many lines of the description fit under the names, in what the picture and the foot leave: on
 * a small phone, or under a long name, fewer than three, and none before the names were measured.
 */
export function overviewLines(available: number, namesHeight: number): number {
  if (namesHeight <= 0) return 0
  const room = available - namesHeight - SPACING.md
  return Math.max(0, Math.min(OVERVIEW_LINES, Math.floor(room / OVERVIEW_LINE_HEIGHT)))
}

/** What the "next" button says is next: the number in the same season, the short code in another. */
export function nextValue(
  current: Pick<MediaItemSummary, 'seasonNumber'> | null,
  next: Pick<MediaItemSummary, 'seasonNumber' | 'episodeNumber'>,
  numbered: (number: number) => string,
): string {
  if (next.episodeNumber === null) return ''
  return current !== null && current.seasonNumber === next.seasonNumber
    ? numbered(next.episodeNumber)
    : shortEpisodeCode(next)
}

/** Where an episode stands in its season, counted from one. */
export interface QueuePlace {
  readonly at: number
  readonly total: number
}

/** `null` while the season is not read, or the episode is not in it. */
export function queuePlace(
  episodes: readonly Pick<MediaItemSummary, 'id'>[] | undefined,
  itemId: string,
): QueuePlace | null {
  if (episodes === undefined) return null
  const index = episodes.findIndex((episode) => episode.id === itemId)
  return index < 0 ? null : { at: index + 1, total: episodes.length }
}
