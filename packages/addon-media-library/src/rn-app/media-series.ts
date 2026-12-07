/**
 * media-series — the pure choices of a series page: which season opens first
 * and what the main button plays.
 */
import { SPACING } from './media-tokens.js'
import type { MediaContinueEntry, MediaItemSummary, MediaSeason } from './media-model.js'

/**
 * The season the page opens on: the one holding the episode in progress, else
 * the first with something left to watch, else the first. `null` with no seasons.
 */
export function initialSeason(
  seasons: readonly MediaSeason[],
  resuming: Pick<MediaItemSummary, 'seasonNumber'> | null,
): number | null {
  if (seasons.length === 0) return null
  const ordered = [...seasons].sort((a, b) => a.seasonNumber - b.seasonNumber)
  if (resuming?.seasonNumber !== null && resuming?.seasonNumber !== undefined) {
    const held = ordered.find((s) => s.seasonNumber === resuming.seasonNumber)
    if (held !== undefined) return held.seasonNumber
  }
  const open = ordered.find((s) => s.watchedCount < s.episodeCount)
  return (open ?? ordered[0]!).seasonNumber
}

/** The caller's episode in progress for one series, when the continue row has one (an up-next entry is not one). */
export function resumingEpisode(
  entries: readonly MediaContinueEntry[],
  seriesId: string,
): MediaContinueEntry | null {
  return (
    entries.find((e) => !e.upNext && e.item.kind === 'episode' && e.item.seriesId === seriesId) ??
    null
  )
}

/** The `?season=` of the series route: a whole number from 0, else `null`. */
export function parseSeasonParam(raw: string | undefined): number | null {
  if (raw === undefined || !/^\d+$/.test(raw)) return null
  return Number.parseInt(raw, 10)
}

/**
 * The season a series page opens on: the requested one when the series has it
 * (a Continue card of one of its episodes), else the usual choice.
 */
export function openingSeason(
  seasons: readonly MediaSeason[],
  requested: number | null,
  resuming: Pick<MediaItemSummary, 'seasonNumber'> | null,
): number | null {
  if (requested !== null && seasons.some((s) => s.seasonNumber === requested)) return requested
  return initialSeason(seasons, resuming)
}

/**
 * The season the jump button goes to: the one on screen while it still has an
 * episode to watch, else the first season that has one. `null` when everything
 * is watched (the button is hidden).
 */
export function jumpSeason(seasons: readonly MediaSeason[], current: number | null): number | null {
  const open = (s: MediaSeason): boolean => s.watchedCount < s.episodeCount
  const shown = seasons.find((s) => s.seasonNumber === current)
  if (shown !== undefined && open(shown)) return shown.seasonNumber
  const first = [...seasons].sort((a, b) => a.seasonNumber - b.seasonNumber).find(open)
  return first?.seasonNumber ?? null
}

/** The overview is long enough to be cut at three lines on a phone. */
export const OVERVIEW_MORE_CHARS = 130

export function overviewNeedsMore(overview: string | null | undefined): boolean {
  return overview !== null && overview !== undefined && overview.length > OVERVIEW_MORE_CHARS
}

/**
 * The first episode to watch: the first one with a file that is not watched.
 * An episode in progress counts only when it is that first one; remaining time
 * never decides. -1 when there is none.
 */
export function firstUnwatchedIndex(
  episodes: readonly Pick<MediaItemSummary, 'playable' | 'progress'>[],
): number {
  return episodes.findIndex((e) => e.playable && e.progress?.watched !== true)
}

/** The index of the episode with this item id; -1 when it is not in the list (its file is gone). */
export function episodeIndexById(
  episodes: readonly Pick<MediaItemSummary, 'id'>[],
  episodeId: string,
): number {
  return episodes.findIndex((e) => e.id === episodeId)
}

/** The i18n key of a season's name: season 0 holds the specials. */
export function seasonLabelKey(
  seasonNumber: number,
): 'media.series.specials' | 'media.series.season' {
  return seasonNumber === 0 ? 'media.series.specials' : 'media.series.season'
}

/** A season card's picture: its own poster, else the series'. */
export function seasonCardPoster(
  season: Pick<MediaSeason, 'posterUrl'>,
  seriesPoster: string | null,
): string | null {
  return season.posterUrl ?? seriesPoster
}

/** One fixed episode row: the thumbnail and the row's padding. */
export const EPISODE_THUMB = { width: 148, height: 84 } as const
export const EPISODE_ROW_HEIGHT = EPISODE_THUMB.height + 2 * SPACING.xl

export interface EpisodeItemLayout {
  readonly length: number
  readonly offset: number
  readonly index: number
}

/** `getItemLayout` of the episode list: rows are fixed and sit below the list header. */
export function episodeItemLayout(index: number, headerHeight: number): EpisodeItemLayout {
  return {
    length: EPISODE_ROW_HEIGHT,
    offset: headerHeight + index * EPISODE_ROW_HEIGHT,
    index,
  }
}
