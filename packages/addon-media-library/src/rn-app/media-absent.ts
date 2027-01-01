/**
 * media-absent — the episodes a followed series has and the library holds no file for: read from the
 * hub's answer, and set among the ones it holds. Only an answer makes an episode absent; without one
 * (not followed, not known, failed, an older hub) the list is just what the library has.
 */
import type { MediaAbsentEpisode, MediaAbsentEpisodes, MediaAnnouncedSeason } from '@dominevo/types'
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

/** A day or a year; anything else is no date. */
const ANNOUNCED_DATE = /^\d{4}(-\d{2}-\d{2})?$/

function parseAnnounced(raw: unknown): MediaAnnouncedSeason | null {
  if (!isWire(raw)) return null
  const seasonNumber = whole(raw.seasonNumber)
  if (seasonNumber === null) return null
  const { date, overview, announcedAt } = raw
  return {
    seasonNumber,
    date: typeof date === 'string' && ANNOUNCED_DATE.test(date) ? date : null,
    overview: typeof overview === 'string' && overview.length > 0 ? overview : null,
    announcedAt: whole(announcedAt),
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
    // A hub that does not say has announced none.
    announced: Array.isArray(raw.announced)
      ? raw.announced.map(parseAnnounced).filter((s) => s !== null)
      : [],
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
  /** A season that is only announced: there is nothing of it to list. */
  readonly announced: MediaAnnouncedSeason | null
}

/**
 * The seasons to choose from: the library's and the ones it holds nothing of, by number, then the
 * announced ones.
 */
export function seasonChoices(
  seasons: readonly MediaSeason[],
  absent: MediaAbsentEpisodes | null,
): readonly SeasonChoice[] {
  const held = seasons.map((s) => ({
    seasonNumber: s.seasonNumber,
    posterUrl: s.posterUrl ?? null,
    count: { watched: s.watchedCount, total: s.episodeCount },
    announced: null,
  }))
  const numbers = new Set(held.map((s) => s.seasonNumber))
  const whollyAbsent = (absent?.seasons ?? [])
    .filter((s) => !numbers.has(s.seasonNumber) && s.missing + s.upcoming > 0)
    .map((s) => ({ seasonNumber: s.seasonNumber, posterUrl: null, count: null, announced: null }))
  const listed =
    whollyAbsent.length === 0
      ? held
      : [...held, ...whollyAbsent].sort((a, b) => a.seasonNumber - b.seasonNumber)
  const shown = new Set(listed.map((s) => s.seasonNumber))
  const announced = (absent?.announced ?? [])
    .filter((s) => !shown.has(s.seasonNumber))
    .map((s) => ({ seasonNumber: s.seasonNumber, posterUrl: null, count: null, announced: s }))
  return announced.length === 0 ? listed : [...listed, ...announced]
}

export type AirLabel = { readonly today: true } | { readonly today: false; readonly date: string }

/** Whether a `YYYY-MM-DD` day is before today, by the calendar of this device. */
export function isDayOver(date: string, now: number): boolean {
  const [, year, month, day] = (DATE.exec(date) ?? []).map(Number)
  if (year === undefined || month === undefined || day === undefined) return false
  const today = new Date(now)
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  return new Date(year, month - 1, day) < midnight
}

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

/** How the day or the year of an announced season is said on its entry; `null`: it has none. */
export function announcedShort(date: string | null, now: number, language: string): string | null {
  if (date === null || !DATE.test(date)) return date
  const label = airLabel(date, now, language)
  return label.today ? null : label.date
}

const [DAY_STYLE, MONTH_STYLE] = [
  { day: 'numeric', month: 'long', year: 'numeric' },
  { month: 'long', year: 'numeric' },
] as const

/** "March 14, 2027", or `null` when the date names no day. */
export function announcedDay(date: string | null, language: string): string | null {
  const [, year, month, day] = (date === null ? null : DATE.exec(date)) ?? []
  if (year === undefined) return null
  const at = new Date(Number(year), Number(month) - 1, Number(day))
  return at.toLocaleDateString(language, DAY_STYLE)
}

/** "December 2025". */
export function announcedMonth(at: number, language: string): string {
  return new Date(at).toLocaleDateString(language, MONTH_STYLE)
}
