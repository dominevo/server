/**
 * What is new of the announced seasons of one followed series between two reads (planning#1784), with
 * no I/O. A season is announced once: every one seen is remembered, also when the source stops listing
 * it. It is then told that it got a date, and, while the day is the season's own (no episode has one,
 * so the news of the releases cannot know it), that the day moved or was withdrawn. The first read of
 * the seasons only writes them down.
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
  // One memory for each numbering: a series read the other way for a while tells nothing again.
  const keyOf = (season: number, elsewhere: boolean): string => `${String(elsewhere)}:${season}`
  const memory = new Map(
    before?.seasons?.map((entry) => [keyOf(entry.season, entry.elsewhere === true), entry]) ?? [],
  )
  const isBaseline = before?.seasons === undefined
  const changes: SeasonChange[] = []
  for (const season of new Set([...listed.keys(), ...openings.keys()])) {
    const said = listed.get(season) ?? null
    const opening = openings.get(season) ?? null
    const key = keyOf(season, numberedElsewhere)
    const held = memory.get(key) ?? memory.get(keyOf(season, !numberedElsewhere))
    // A day of the other numbering is not compared, nor taken over.
    const isSame = held !== undefined && (held.elsewhere === true) === numberedElsewhere
    const heldDate = isSame ? held.date : null
    const day = isDay(said) ? said : opening
    const isAhead = day === null || day >= today
    const isWithdrawn =
      day === null &&
      heldDate !== null &&
      heldDate >= today &&
      held?.seasonLevel === true &&
      listed.has(season)
    if (isWithdrawn && held.missing !== true) {
      memory.set(key, { ...held, missing: true })
      continue
    }
    const date = day ?? (isWithdrawn ? null : heldDate)
    const seasonLevel =
      day === null ? date !== null && held?.seasonLevel === true : opening === null
    memory.set(key, {
      season,
      date,
      seasonLevel,
      ...(numberedElsewhere ? { elsewhere: true } : {}),
    })
    if (isBaseline) continue
    const tell = (what: SeasonChange['what'], to: string | null, from?: string): void => {
      changes.push({
        season,
        what,
        date: to,
        at,
        ...(from === undefined ? {} : { from }),
        ...numbering,
      })
    }
    if (held === undefined) {
      if (listed.has(season) || (day !== null && isAhead)) tell('announced', day ?? said)
    } else if (isWithdrawn) {
      tell('dated', said, heldDate)
    } else if (day !== null && isAhead) {
      if (held.date === null) tell('dated', day)
      else if (held.seasonLevel === true && heldDate !== null && heldDate !== day)
        tell('dated', day, heldDate)
    }
  }
  const seasons: WatchedSeason[] = [...memory.values()].toSorted((a, b) => a.season - b.season)
  return { seasons, seasonChanges: [...(before?.seasonChanges ?? []), ...changes] }
}
