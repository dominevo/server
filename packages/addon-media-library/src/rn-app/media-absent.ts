/**
 * media-absent — the episodes a followed series has and the library holds no file for: read from the
 * hub's answer, and set among the ones it holds. Only an answer makes an episode absent; without one
 * (not followed, not known, failed, an older hub) the list is just what the library has.
 */
import type { MediaAbsentEpisode, MediaAbsentEpisodes } from '@dominevo/types'
import type { MediaSeason, MediaSummaryRow } from './media-model.js'

type Wire = Readonly<Record<string, unknown>>

function isWire(v: unknown): v is Wire {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function whole(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function parseEpisode(raw: unknown): MediaAbsentEpisode | null {
  if (!isWire(raw)) return null
  const seasonNumber = whole(raw.seasonNumber)
  const episodeNumber = whole(raw.episodeNumber)
  const { airDate, state, title } = raw
  if (seasonNumber === null || episodeNumber === null) return null
  if (typeof airDate !== 'string' || !DATE.test(airDate)) return null
  if (state !== 'missing' && state !== 'upcoming') return null
  return {
    seasonNumber,
    episodeNumber,
    title: typeof title === 'string' && title.length > 0 ? title : null,
    airDate,
    state,
  }
}

export function parseAbsent(raw: unknown): MediaAbsentEpisodes | null {
  if (!isWire(raw) || !Array.isArray(raw.episodes) || !Array.isArray(raw.seasons)) return null
  return {
    episodes: raw.episodes.map(parseEpisode).filter((e) => e !== null),
    seasons: raw.seasons.flatMap((row: unknown) => {
      if (!isWire(row)) return []
      const seasonNumber = whole(row.seasonNumber)
      const missing = whole(row.missing)
      const upcoming = whole(row.upcoming)
      return seasonNumber === null || missing === null || upcoming === null
        ? []
        : [{ seasonNumber, missing, upcoming }]
    }),
  }
}

export type SeriesRow =
  | { readonly kind: 'episode'; readonly key: string; readonly episode: MediaSummaryRow }
  | { readonly kind: 'absent'; readonly key: string; readonly absent: MediaAbsentEpisode }

/** One season's rows by number. An episode the library holds is never also an absent one. */
export function seriesRows(
  episodes: readonly MediaSummaryRow[],
  absent: MediaAbsentEpisodes | null,
  season: number | null,
): readonly SeriesRow[] {
  const held = new Set(episodes.map((e) => e.episodeNumber))
  const lacking = (absent?.episodes ?? [])
    .filter((e) => e.seasonNumber === season && !held.has(e.episodeNumber))
    .sort((a, b) => a.episodeNumber - b.episodeNumber)
  const rows: SeriesRow[] = []
  let next = 0
  const lackingBefore = (limit: number): void => {
    for (; next < lacking.length && lacking[next]!.episodeNumber < limit; next += 1) {
      const row = lacking[next]!
      rows.push({
        kind: 'absent',
        key: `absent-${row.seasonNumber}-${row.episodeNumber}`,
        absent: row,
      })
    }
  }
  // The library's own order is kept: an episode without a number does not move the others.
  for (const episode of episodes) {
    if (episode.episodeNumber !== null) lackingBefore(episode.episodeNumber)
    rows.push({ kind: 'episode', key: episode.id, episode })
  }
  lackingBefore(Number.POSITIVE_INFINITY)
  return rows
}

export interface SeasonChoice {
  readonly seasonNumber: number
  readonly posterUrl: string | null
  /** `null` for a season the library holds nothing of: there is nothing to count. */
  readonly count: { readonly watched: number; readonly total: number } | null
}

/** The seasons to choose from: the library's, and the ones it holds nothing of, by number. */
export function seasonChoices(
  seasons: readonly MediaSeason[],
  absent: MediaAbsentEpisodes | null,
): readonly SeasonChoice[] {
  const held = seasons.map((s) => ({
    seasonNumber: s.seasonNumber,
    posterUrl: s.posterUrl ?? null,
    count: { watched: s.watchedCount, total: s.episodeCount },
  }))
  const numbers = new Set(held.map((s) => s.seasonNumber))
  const whollyAbsent = (absent?.seasons ?? [])
    .filter((s) => !numbers.has(s.seasonNumber) && s.missing + s.upcoming > 0)
    .map((s) => ({ seasonNumber: s.seasonNumber, posterUrl: null, count: null }))
  return whollyAbsent.length === 0
    ? held
    : [...held, ...whollyAbsent].sort((a, b) => a.seasonNumber - b.seasonNumber)
}

export type AirLabel = { readonly today: true } | { readonly today: false; readonly date: string }

/** When an upcoming episode airs, in words; the year only when it is not this one. */
export function airLabel(airDate: string, now: number, language: string): AirLabel {
  const [, year, month, day] = (DATE.exec(airDate) ?? []).map(Number)
  if (year === undefined || month === undefined || day === undefined) {
    return { today: false, date: airDate }
  }
  // a calendar date, not a moment: built in local time so no time zone moves it by a day
  const at = new Date(year, month - 1, day)
  const today = new Date(now)
  if (at.toDateString() === today.toDateString()) return { today: true }
  return {
    today: false,
    date: at.toLocaleDateString(language, {
      month: 'short',
      day: 'numeric',
      ...(year === today.getFullYear() ? {} : { year: 'numeric' }),
    }),
  }
}
