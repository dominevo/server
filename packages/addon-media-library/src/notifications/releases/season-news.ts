/**
 * What is new of the announced seasons of one followed series between two reads (planning#1784), with
 * no I/O. A season is announced once and gets a date once: every one seen is remembered, also when the
 * source stops listing it. The first read of the seasons only writes them down.
 */
import { isDay } from '../../announced-seasons.js'
import type { DatedFollow, DatedPart } from '../../follow-service.js'
import type { ReleaseDatesBody, SeasonChange, WatchedSeason } from './record-kinds.js'

export interface SeasonRead {
  readonly announced: DatedFollow['announced']
  readonly parts: readonly DatedPart[]
  /** The announced seasons are numbered another way than the parts: the parts say nothing of them. */
  readonly numberedElsewhere?: boolean
}

type SeasonMemory = Pick<ReleaseDatesBody, 'seasons' | 'seasonChanges'>

/** The day each numbered season opens, `null` while it has none. */
function openingsOf(parts: readonly DatedPart[]): ReadonlyMap<number, string | null> {
  const first = new Map<number, DatedPart>()
  for (const part of parts) {
    if (part.season === null) continue
    const held = first.get(part.season)
    if (held === undefined || (part.episode ?? 0) < (held.episode ?? 0))
      first.set(part.season, part)
  }
  return new Map([...first].map(([season, { date }]) => [season, date]))
}

/** `before`: `null` for a title seen for the first time, or followed again. */
export function seasonsAfter(
  before: SeasonMemory | null,
  { announced, parts, numberedElsewhere = false }: SeasonRead,
  { at, today }: { readonly at: number; readonly today: string },
): SeasonMemory {
  // Never read: what was remembered stays, and nothing is a baseline yet.
  if (announced === null) {
    return {
      ...(before?.seasons === undefined ? {} : { seasons: before.seasons }),
      ...(before?.seasonChanges === undefined ? {} : { seasonChanges: before.seasonChanges }),
    }
  }
  const openings = openingsOf(numberedElsewhere ? [] : parts)
  const numbering = numberedElsewhere ? { elsewhere: true } : {}
  const listed = new Map(announced.map((entry) => [entry.season, entry.date]))
  const memory = new Map(before?.seasons?.map((entry) => [entry.season, entry]) ?? [])
  const isBaseline = before?.seasons === undefined
  const changes: SeasonChange[] = []
  for (const season of new Set([...listed.keys(), ...openings.keys()])) {
    const said = listed.get(season) ?? null
    const opening = openings.get(season) ?? null
    const day = isDay(said) ? said : opening
    const held = memory.get(season)
    const isAhead = day === null || day >= today
    memory.set(season, { season, date: day ?? held?.date ?? null })
    if (isBaseline) continue
    if (held === undefined) {
      const isNew = listed.has(season) || (day !== null && isAhead)
      if (isNew) changes.push({ season, what: 'announced', date: day ?? said, at, ...numbering })
    } else if (held.date === null && day !== null && isAhead) {
      changes.push({ season, what: 'dated', date: day, at, ...numbering })
    }
  }
  const seasons: WatchedSeason[] = [...memory.values()].toSorted((a, b) => a.season - b.season)
  return { seasons, seasonChanges: [...(before?.seasonChanges ?? []), ...changes] }
}
