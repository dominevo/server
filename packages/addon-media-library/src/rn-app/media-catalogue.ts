/**
 * media-catalogue — the Catalogue section, pure: what the household follows, how much of it is out and
 * not in the library, and what comes out next, read from the hub's answers and put in the words of a row.
 *
 * Following is knowing, never downloading: no word here says a file is on its way.
 */
import type {
  Followed,
  FollowedMovie,
  FollowedSeries,
  FollowCalendarItem,
  MovieLookupHit,
} from '@dominevo/types'
import type { TranslateVars } from './i18n/translate.js'
import { airLabel } from './media-absent.js'
import { episodeCode } from './media-progress.js'

type Wire = Readonly<Record<string, unknown>>

export const isWire = (v: unknown): v is Wire =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
export const text = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 ? v : null
export const whole = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null

/** How far ahead the calendar looks. */
export const CALENDAR_DAYS = 60

export type TitleKind = 'series' | 'movie'

/** One title of the online search, series and movies alike. */
export interface CatalogueHit extends MovieLookupHit {
  readonly kind: TitleKind
}

/** The same title, whichever list names it: TMDB numbers series and movies apart. */
export function titleKey(kind: TitleKind, tmdbId: number): string {
  return `${kind}:${tmdbId}`
}

export function parseFollowed(raw: unknown): Followed | null {
  if (!isWire(raw)) return null
  const id = text(raw.id)
  const title = text(raw.title)
  const tmdbId = whole(raw.tmdbId)
  if (id === null || title === null || tmdbId === null) return null
  const shared = {
    id,
    title,
    tmdbId,
    year: whole(raw.year),
    createdAt: whole(raw.createdAt) ?? 0,
    libraryItemId: text(raw.libraryItemId),
    posterPath: text(raw.posterPath),
    onlinePosterUrl: text(raw.onlinePosterUrl),
    catalogRefreshedAt: whole(raw.catalogRefreshedAt),
  }
  if (raw.kind === 'movie') {
    return {
      ...shared,
      kind: 'movie',
      releaseDate: text(raw.releaseDate),
      cinemaDate: text(raw.cinemaDate),
      hasFile: raw.hasFile === true,
    }
  }
  const missingCount = whole(raw.missingCount)
  if (raw.kind !== 'series' || missingCount === null) return null
  return {
    ...shared,
    kind: 'series',
    fromSeason: whole(raw.fromSeason) ?? 1,
    missingCount,
    seasonCount: whole(raw.seasonCount) ?? 0,
    airedCount: whole(raw.airedCount) ?? 0,
    ended: typeof raw.ended === 'boolean' ? raw.ended : null,
    nextAirDate: text(raw.nextAirDate),
  }
}

export function parseCalendarItem(raw: unknown): FollowCalendarItem | null {
  if (!isWire(raw)) return null
  const followId = text(raw.followId)
  if (followId === null) return null
  const hasFile = raw.hasFile === true
  if (raw.kind === 'movie') {
    const title = text(raw.title)
    const releaseDate = text(raw.releaseDate)
    if (title === null || releaseDate === null) return null
    const release = raw.release === 'cinema' ? 'cinema' : 'home'
    return { kind: 'movie', followId, title, year: whole(raw.year), releaseDate, release, hasFile }
  }
  const seriesTitle = text(raw.seriesTitle)
  const season = whole(raw.season)
  const episode = whole(raw.episode)
  const airDate = text(raw.airDate)
  if (raw.kind !== 'series' || seriesTitle === null || airDate === null) return null
  if (season === null || episode === null) return null
  return {
    kind: 'series',
    followId,
    seriesTitle,
    season,
    episode,
    title: text(raw.title),
    airDate,
    hasFile,
  }
}

export function parseHit(kind: TitleKind): (raw: unknown) => CatalogueHit | null {
  return (raw) => {
    if (!isWire(raw)) return null
    const tmdbId = whole(raw.tmdbId)
    const title = text(raw.title)
    if (tmdbId === null || title === null) return null
    return {
      kind,
      tmdbId,
      title,
      year: whole(raw.year),
      overview: text(raw.overview),
      posterPath: text(raw.posterPath),
      followed: raw.followed === true,
    }
  }
}

/** A list the hub answered. One that is not a list, or of which nothing could be read, is a failure. */
export function parseList<T>(raw: unknown, one: (entry: unknown) => T | null): readonly T[] {
  if (!Array.isArray(raw)) throw new Error('unreadable list')
  const kept = raw.map(one).filter((entry) => entry !== null)
  if (raw.length > 0 && kept.length === 0) throw new Error('unreadable list')
  return kept
}

// ── words ──────────────────────────────────────────────────────────────

/** A piece of a line, still to be said in the person's language. */
export interface Phrase {
  readonly key: string
  readonly values?: TranslateVars
}

export type Tone = 'online' | 'degraded' | 'unknown'
export interface FollowPill extends Phrase {
  readonly tone: Tone
  /** The glyph of an `unknown` one: a calendar unless said, `null` for the kit's own question mark. */
  readonly icon?: string | null
}

export interface Clock {
  readonly now: number
  readonly language: string
}

/** A day in words: "today", or the date. */
export function dated(date: string, clock: Clock, todayKey: string, onKey: string): Phrase {
  const label = airLabel(date, clock.now, clock.language)
  return label.today ? { key: todayKey } : { key: onKey, values: { date: label.date } }
}

const DAY_MS = 86_400_000

/** A calendar date as a local day at noon, so no change of the clocks moves it. */
function noonOf(date: string): Date {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  return new Date(year, month - 1, day, 12)
}

/**
 * The date whose weekday a series comes out on, when its next episodes are a week apart each; `null`
 * for any other rhythm and for a single announced episode, which says nothing of the ones after it.
 */
export function weeklyFrom(
  followId: string,
  calendar: readonly FollowCalendarItem[],
): string | null {
  const days = [
    ...new Set(
      calendar.flatMap((e) =>
        e.kind === 'series' && e.followId === followId && !e.hasFile ? [e.airDate] : [],
      ),
    ),
  ].sort()
  const [first, ...rest] = days
  if (first === undefined || rest.length === 0) return null
  let before = first
  for (const day of rest) {
    if (Math.round((noonOf(day).getTime() - noonOf(before).getTime()) / DAY_MS) !== 7) return null
    before = day
  }
  return first
}

type NextEpisode = Extract<FollowCalendarItem, { readonly kind: 'series' }>

/** The next episode of a followed series that the library does not hold, when the calendar has one. */
export function nextEpisodeOf(
  followId: string,
  calendar: readonly FollowCalendarItem[],
): NextEpisode | null {
  return calendar.reduce<NextEpisode | null>((first, item) => {
    if (item.kind !== 'series' || item.followId !== followId || item.hasFile) return first
    if (first === null) return item
    const sooner =
      item.airDate.localeCompare(first.airDate) ||
      item.season - first.season ||
      item.episode - first.episode
    return sooner < 0 ? item : first
  }, null)
}

/** "next: S03E06 Thursday 31 Dec"; today is said so. */
function nextPhrase(item: NextEpisode, clock: Clock): Phrase {
  const code = episodeCode({ seasonNumber: item.season, episodeNumber: item.episode })
  if (item.airDate === dayKey(clock.now))
    return { key: 'media.catalogue.nextEpisodeCodeToday', values: { code } }
  return {
    key: 'media.catalogue.nextEpisode',
    values: { code, date: weekdayDate(item.airDate, clock) },
  }
}

/** "Thursday 31 Dec", the year only when it is not this one. */
export function weekdayDate(date: string, clock: Clock): string {
  const at = noonOf(date)
  return at.toLocaleDateString(clock.language, {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    ...(farAhead(at, clock) ? { year: 'numeric' } : {}),
  })
}

/** Another year, and not just the next weeks of it: "2 Jan" said in December needs none. */
function farAhead(at: Date, { now }: Clock): boolean {
  return (
    at.getFullYear() !== new Date(now).getFullYear() && Math.abs(at.getTime() - now) > 180 * DAY_MS
  )
}

function weekday(date: string, language: string): string {
  return noonOf(date).toLocaleDateString(language, { weekday: 'long' })
}

function seriesLine(
  entry: FollowedSeries,
  calendar: readonly FollowCalendarItem[] | null,
  clock: Clock,
): readonly Phrase[] {
  const seasons = entry.seasonCount ?? 0
  const line: Phrase[] = [{ key: 'media.catalogue.kindSeries' }]
  if (seasons > 0) line.push({ key: 'media.catalogue.seasons', values: { count: seasons } })
  if (entry.fromSeason > 1)
    line.push({ key: 'media.catalogue.fromSeason', values: { season: entry.fromSeason } })
  return [...line, ...seriesNews(entry, calendar, clock)]
}

/** What comes next of a series, as far as it is known. */
function seriesNews(
  entry: FollowedSeries,
  calendar: readonly FollowCalendarItem[] | null,
  clock: Clock,
): readonly Phrase[] {
  const line: Phrase[] = []
  if (entry.catalogRefreshedAt === null) return line
  if (entry.nextAirDate !== null) {
    const weekly = weeklyFrom(entry.id, calendar ?? [])
    const next = nextEpisodeOf(entry.id, calendar ?? [])
    if ((entry.airedCount ?? 0) === 0)
      line.push(
        dated(
          entry.nextAirDate,
          clock,
          'media.catalogue.firstEpisodeToday',
          'media.catalogue.firstEpisodeOn',
        ),
      )
    else if (next !== null) {
      if (weekly !== null)
        line.push({
          key: 'media.catalogue.everyWeekday',
          values: { weekday: weekday(weekly, clock.language) },
        })
      line.push(nextPhrase(next, clock))
    } else if (calendar !== null)
      // further ahead than the calendar looks: only its date is known
      line.push(
        dated(
          entry.nextAirDate,
          clock,
          'media.catalogue.nextEpisodeToday',
          'media.catalogue.nextEpisodeOn',
        ),
      )
  } else if ((entry.airedCount ?? 0) === 0) {
    line.push({
      key: entry.fromSeason > 1 ? 'media.catalogue.waitsSeason' : 'media.catalogue.waitsFirst',
      values: { season: entry.fromSeason },
    })
  } else if (entry.ended === true) line.push({ key: 'media.catalogue.ended' })
  return line
}

function movieLine(entry: FollowedMovie, clock: Clock): readonly Phrase[] {
  const line: Phrase[] = [{ key: 'media.catalogue.kindMovie' }]
  if (entry.year !== null) line.push({ key: 'media.catalogue.year', values: { year: entry.year } })
  return [...line, ...movieNews(entry, clock)]
}

function movieNews(entry: FollowedMovie, clock: Clock): readonly Phrase[] {
  if (entry.hasFile || entry.catalogRefreshedAt === null) return []
  const { cinemaDate = null } = entry
  if (entry.releaseDate === null && cinemaDate !== null)
    return [
      dated(
        cinemaDate,
        clock,
        'media.catalogue.cinemaToday',
        isPast(cinemaDate, clock.now) ? 'media.catalogue.cinemaSince' : 'media.catalogue.cinemaOn',
      ),
    ]
  if (entry.releaseDate === null) return [{ key: 'media.catalogue.noDate' }]
  return [
    dated(
      entry.releaseDate,
      clock,
      'media.catalogue.outToday',
      isPast(entry.releaseDate, clock.now) ? 'media.catalogue.outSince' : 'media.catalogue.outOn',
    ),
  ]
}

/** Whether what comes next of it is said from the calendar: without the calendar the line leaves it out. */
export function nextIsInCalendar(entry: Followed): boolean {
  return (
    entry.kind === 'series' &&
    entry.catalogRefreshedAt !== null &&
    entry.nextAirDate !== null &&
    (entry.airedCount ?? 0) > 0
  )
}

/** The calendar by the title it is of (`followId`), each title's releases in their order. */
export function calendarByTitle(
  calendar: readonly FollowCalendarItem[],
): ReadonlyMap<string, readonly FollowCalendarItem[]> {
  const titles = new Map<string, FollowCalendarItem[]>()
  for (const item of calendar) {
    const own = titles.get(item.followId)
    if (own === undefined) titles.set(item.followId, [item])
    else own.push(item)
  }
  return titles
}

/** The part of the line of a title that changes with time: what is out, what comes next. */
export function followedNews(
  entry: Followed,
  calendar: readonly FollowCalendarItem[] | null,
  clock: Clock,
): readonly Phrase[] {
  return entry.kind === 'series' ? seriesNews(entry, calendar, clock) : movieNews(entry, clock)
}

/** The line under a followed title. `calendar` is `null` while it is not known: no next episode is said. */
export function followedLine(
  entry: Followed,
  calendar: readonly FollowCalendarItem[] | null,
  clock: Clock,
): readonly Phrase[] {
  return entry.kind === 'series' ? seriesLine(entry, calendar, clock) : movieLine(entry, clock)
}

/** What a followed title lacks, in a word. What was never read says so: it is not "complete". */
export function followedPill(entry: Followed, now: number): FollowPill {
  if (entry.kind === 'movie') {
    if (entry.hasFile) return { tone: 'online', key: 'media.catalogue.inLibrary' }
    if (entry.catalogRefreshedAt === null)
      return { tone: 'unknown', key: 'media.catalogue.notRead' }
    return entry.releaseDate !== null && entry.releaseDate <= dayKey(now)
      ? { tone: 'degraded', key: 'media.catalogue.missing' }
      : { tone: 'unknown', key: 'media.catalogue.notOut' }
  }
  if (entry.missingCount > 0)
    return {
      tone: 'degraded',
      key: 'media.catalogue.missingCount',
      values: { count: entry.missingCount },
    }
  if (entry.catalogRefreshedAt === null) return { tone: 'unknown', key: 'media.catalogue.notRead' }
  if ((entry.airedCount ?? 0) === 0) return { tone: 'unknown', key: 'media.catalogue.waiting' }
  return entry.ended === true && entry.nextAirDate === null
    ? { tone: 'online', key: 'media.catalogue.complete' }
    : { tone: 'online', key: 'media.catalogue.upToDate' }
}

/** Whether something of it is out and not in the library: what its pill counts. */
export function lacksSomething(entry: Followed, now: number): boolean {
  return followedPill(entry, now).tone === 'degraded'
}

/** The same moment for the whole of a day: what is said of a title changes only from a day to the next. */
export function noonToday(now: number): number {
  return new Date(now).setHours(12, 0, 0, 0)
}

/** `YYYY-MM-DD` of a moment, here. */
export function dayKey(ms: number): string {
  const at = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

const isPast = (date: string, now: number): boolean => date < dayKey(now)

export interface CalendarDay {
  readonly date: string
  readonly today: boolean
  readonly items: readonly FollowCalendarItem[]
}

const dateOf = (item: FollowCalendarItem): string =>
  item.kind === 'movie' ? item.releaseDate : item.airDate

/** What a day of the calendar says of a movie: in cinemas it is not out. */
export function movieLineKey(
  item: Extract<FollowCalendarItem, { readonly kind: 'movie' }>,
): string {
  return item.release === 'cinema'
    ? 'media.catalogue.movieInCinemas'
    : 'media.catalogue.movieComesOut'
}

/** The calendar a day at a time, soonest first; days with nothing are not in it. */
export function calendarDays(
  items: readonly FollowCalendarItem[],
  now: number,
): readonly CalendarDay[] {
  const today = dayKey(now)
  const dates = [...new Set(items.map(dateOf))].filter((date) => date >= today).sort()
  return dates.map((date) => ({
    date,
    today: date === today,
    items: items.filter((item) => dateOf(item) === date),
  }))
}

/** "Wednesday 23 December", the year only when it is not this one. */
export function dayHeading(date: string, clock: Clock): string {
  const at = noonOf(date)
  return at.toLocaleDateString(clock.language, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(at.getFullYear() === new Date(clock.now).getFullYear() ? {} : { year: 'numeric' }),
  })
}

/** Why the hub refused a call, when it said so with a code of its own. */
export type CatalogueRefusal = 'not-configured' | 'not-found' | 'other'

function codeOf(value: unknown): unknown {
  return typeof value === 'object' && value !== null && 'code' in value ? value.code : undefined
}

/** Whether the hub refused the call because the person may not make it: its own word on who is an administrator. */
export function isForbidden(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'data' in error
    ? codeOf(error.data) === 'FORBIDDEN'
    : false
}

export function refusalOf(error: unknown): CatalogueRefusal {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('tmdb-not-configured')) return 'not-configured'
  if (message.includes('tmdb-not-found')) return 'not-found'
  return 'other'
}
