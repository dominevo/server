/**
 * The announced seasons of a followed series (planning#1784), with no I/O: which they are, and how
 * they are kept on the follow. One that was known leaves when it becomes real (a file in the library,
 * or episodes the page lists), when a later season has aired or has dated episodes, when the
 * numbering of the series flips, in another numbering {@link STALE_DAYS} days after its own day, or
 * when the source that listed it has answered without it on two different days: one thin answer takes
 * nothing away.
 */
import { z } from 'zod'
import { addDays } from './calendar-day.js'
import type { SeasonListing } from './metadata.js'

export const AnnouncedSeasonSchema = z.object({
  season: z.number().int(),
  /** `YYYY-MM-DD` or `YYYY`; `null`: neither is known. */
  date: z.string().nullable(),
  overview: z.string().nullable(),
  /** When it appeared, ms since epoch; `null`: it was there at the first read. */
  seenAt: z.number().int().nullable(),
  /** The source that listed it last. */
  source: z.string().optional(),
  /** The day its source first answered without it, until it is listed again. */
  missedOn: z.string().nullish(),
  /** It is numbered another way than the catalogue does. */
  elsewhere: z.boolean().optional(),
  /** It left: kept so that one that returns keeps when it was first seen. */
  gone: z.boolean().optional(),
})
export type AnnouncedSeason = z.infer<typeof AnnouncedSeasonSchema>

const FULL_DAY = 'YYYY-MM-DD'.length

/** Whether a date names a day and not only a year. */
export const isDay = (date: string | null): date is string => date?.length === FULL_DAY

/** The seasons that are still announced. */
export const standing = (seasons: readonly AnnouncedSeason[]): readonly AnnouncedSeason[] =>
  seasons.filter(({ gone }) => gone !== true)

/** How long after its day a season of another numbering, which no page lists, is still announced. */
const STALE_DAYS = 60

const isStale = (date: string | null, elsewhere: boolean, today: string): boolean =>
  elsewhere && isDay(date) && addDays(date, STALE_DAYS) < today

/**
 * What still holds before anything is read: entries of the other numbering leave at once, with no date
 * to carry over, and so does one whose day is long over.
 */
export function stillHeld(
  held: readonly AnnouncedSeason[] | null,
  numberedElsewhere: boolean,
  today: string,
): AnnouncedSeason[] | null {
  if (held === null) return null
  return held.map((entry) => {
    if ((entry.elsewhere === true) !== numberedElsewhere)
      return { ...entry, elsewhere: numberedElsewhere, date: null, missedOn: null, gone: true }
    return isStale(entry.date, numberedElsewhere, today) ? { ...entry, gone: true } : entry
  })
}

/** What one source answered of the seasons of a series. */
export interface SeasonsRead {
  readonly listing: SeasonListing
  readonly source: string
  /**
   * The catalogue numbers the series another way than the library: the page lists none of these
   * episodes, and their dates are the only ones of this numbering.
   */
  readonly numberedElsewhere: boolean
}

interface Listed {
  readonly date: string | null
  readonly overview: string | null
  readonly hasDatedEpisode: boolean
}

/**
 * Every season the answer names. In another numbering the day of a season is the day of its first
 * episode, when the source gives one.
 */
function listedOf({ listing, numberedElsewhere }: SeasonsRead): ReadonlyMap<number, Listed> {
  const seasons = new Map(listing.seasons.map((entry) => [entry.season, entry]))
  const numbers = [...seasons.keys(), ...listing.episodes.map(({ season }) => season)]
  return new Map(
    [...new Set(numbers)].map((season) => {
      const days = listing.episodes.flatMap((entry) =>
        entry.season === season && entry.airDate !== null ? [entry.airDate] : [],
      )
      const first = numberedElsewhere ? days.toSorted()[0] : undefined
      return [
        season,
        {
          date: first ?? seasons.get(season)?.date ?? null,
          overview: seasons.get(season)?.overview ?? null,
          hasDatedEpisode: days.length > 0,
        },
      ]
    }),
  )
}

/**
 * The seasons an answer announces: those after every one that has episodes on the page (a dated one),
 * or, in another numbering, after every one that has aired.
 */
function announcedIn(
  read: SeasonsRead,
  listed: ReadonlyMap<number, Listed>,
  today: string,
): ReadonlySet<number> {
  const { listing, numberedElsewhere } = read
  const last = Math.max(
    0,
    ...listing.episodes.flatMap(({ season, airDate }) =>
      airDate === null || (numberedElsewhere && airDate >= today) ? [] : [season],
    ),
  )
  return new Set(
    [...listed].flatMap(([season, { date }]) =>
      // A day that is over announces nothing: the source only lacks its episodes.
      season >= 1 && season > last && !(isDay(date) && date < today) ? [season] : [],
    ),
  )
}

export interface KeptAsk {
  readonly today: string
  readonly at: number
  /** The last season the library holds a file of; 0: none. */
  readonly lastHeld: number
}

/** What is kept after one answer. `held`: `null` while they were never read. */
export function keptAnnounced(
  read: SeasonsRead,
  stored: readonly AnnouncedSeason[] | null,
  { today, at, lastHeld }: KeptAsk,
): AnnouncedSeason[] {
  const { source, numberedElsewhere } = read
  const held = stillHeld(stored, numberedElsewhere, today)
  const listed = listedOf(read)
  const announced = announcedIn(read, listed, today)
  const before = new Map(held?.map((entry) => [entry.season, entry]) ?? [])
  const numbers = [...new Set([...before.keys(), ...announced])].toSorted((a, b) => a - b)
  // The last season that has aired or has dated episodes: none before it is still to come.
  const reached = Math.max(
    0,
    ...read.listing.episodes.flatMap(({ season, airDate }) => (airDate === null ? [] : [season])),
    ...[...listed].flatMap(([season, { date }]) => (isDay(date) && date < today ? [season] : [])),
  )
  return numbers.flatMap((season): AnnouncedSeason[] => {
    const prior = before.get(season)
    const here = listed.get(season)
    const isOver =
      season <= lastHeld ||
      (!numberedElsewhere && here?.hasDatedEpisode === true) ||
      season < reached ||
      isStale(here?.date ?? prior?.date ?? null, numberedElsewhere, today)
    if (isOver) return prior === undefined ? [] : [{ ...prior, missedOn: null, gone: true }]
    const isAnnounced = announced.has(season)
    if (here !== undefined && (isAnnounced || (prior !== undefined && prior.gone !== true))) {
      // Another source that gives no date does not take a known one away.
      const known = prior === undefined || prior.source === source ? null : prior.date
      return [
        {
          season,
          date: here.date ?? (isAnnounced ? known : (prior?.date ?? null)),
          overview: here.overview ?? prior?.overview ?? null,
          seenAt: prior === undefined ? (held === null ? null : at) : prior.seenAt,
          source,
          elsewhere: numberedElsewhere,
          missedOn: null,
          gone: false,
        },
      ]
    }
    if (prior === undefined) return []
    if (here !== undefined || prior.gone === true || prior.source !== source) return [prior]
    const missedOn = prior.missedOn ?? today
    return [{ ...prior, missedOn, gone: missedOn < today }]
  })
}
