/**
 * The seasons of a followed series that its source lists with no dated episode (planning#1784), with
 * no I/O: which they are, and how they are kept on the follow.
 */
import { z } from 'zod'
import type { SeasonListing } from './metadata.js'

export const AnnouncedSeasonSchema = z.object({
  season: z.number().int(),
  /** `YYYY-MM-DD` or `YYYY`; `null`: neither is known. */
  date: z.string().nullable(),
  overview: z.string().nullable(),
  /** When it appeared, ms since epoch; `null`: it was there at the first read. */
  seenAt: z.number().int().nullable(),
})
export type AnnouncedSeason = z.infer<typeof AnnouncedSeasonSchema>

const FULL_DAY = 'YYYY-MM-DD'.length

/** Whether a date names a day and not only a year. */
export const isDay = (date: string | null): date is string => date?.length === FULL_DAY

/** The listed seasons that come after every dated one and have no dated episode. */
export function announcedOf(
  { seasons, episodes }: SeasonListing,
  today: string,
): readonly Omit<AnnouncedSeason, 'seenAt'>[] {
  const lastDated = Math.max(
    0,
    ...episodes.flatMap(({ season, airDate }) => (airDate === null ? [] : [season])),
  )
  const listed = new Map(seasons.map((entry) => [entry.season, entry]))
  const numbers = new Set([...listed.keys(), ...episodes.map(({ season }) => season)])
  return [...numbers]
    .filter((season) => season >= 1 && season > lastDated)
    .toSorted((a, b) => a - b)
    .flatMap((season) => {
      const date = listed.get(season)?.date ?? null
      // A day that is over announces nothing: the source only lacks its episodes.
      if (isDay(date) && date < today) return []
      return [{ season, date, overview: listed.get(season)?.overview ?? null }]
    })
}

/** What is kept, each season with when it appeared. `held`: `null` while they were never read. */
export function keptAnnounced(
  read: readonly Omit<AnnouncedSeason, 'seenAt'>[],
  held: readonly AnnouncedSeason[] | null,
  at: number,
): AnnouncedSeason[] {
  const seen = new Map(held?.map((entry) => [entry.season, entry.seenAt]) ?? [])
  return read.map((entry) => {
    const before = seen.get(entry.season)
    return { ...entry, seenAt: before === undefined ? (held === null ? null : at) : before }
  })
}
