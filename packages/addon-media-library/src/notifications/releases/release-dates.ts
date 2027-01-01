/**
 * What changed in the dates of one followed title between two reads of its catalogue, with no I/O.
 * Followed are the opening of every season (its first episode), a movie, and every episode with a date
 * to come. An episode that gets its first date inside a season that already opened is not news: every
 * running series does that weekly.
 */
import { addDays, dayOf } from '../../calendar-day.js'
import type { DatedFollow, DatedPart } from '../../follow-service.js'
import type { DateChange, ReleaseDatesBody, WatchedDate } from './record-kinds.js'
import { seasonsAfter } from './season-news.js'

/** An episode is still followed for this long after its day, so a late move is seen. */
const PAST_DAYS = 7
export const CHANGES_KEPT_MS: number = 14 * 86_400_000

export interface CatalogRead {
  /** When the title was followed: another moment is another follow, which starts anew. */
  readonly followedAt: number
  /** When the catalogue answered last. */
  readonly checkedAt: number
  readonly parts: readonly DatedPart[]
  /** Absent like `null`: the announced seasons were never read. */
  readonly announced?: DatedFollow['announced']
  readonly numberedElsewhere?: boolean
}

type PartRef = Pick<DatedPart, 'season' | 'episode' | 'isCinema'>

const refOf = ({ season, episode, isCinema }: PartRef): PartRef => ({
  season,
  episode,
  ...(isCinema === true ? { isCinema } : {}),
})

const keyOf = ({ season, episode, isCinema }: PartRef): string =>
  `${String(season)}x${String(episode)}${isCinema === true ? ':cinema' : ''}`

/** What was kept while a movie had one date, of either kind: nothing can be compared with it. */
function hasOneDate(before: ReleaseDatesBody, parts: readonly DatedPart[]): boolean {
  const isCinema = (part: PartRef): boolean => part.isCinema === true
  return parts.some(isCinema) && !before.parts.some(isCinema)
}

/** The first episode of each season; both dates of a movie open it. */
function openingsOf(parts: readonly DatedPart[]): ReadonlySet<string> {
  const first = new Map<number | null, DatedPart>()
  for (const part of parts) {
    const held = first.get(part.season)
    if (held === undefined || (part.episode ?? 0) < (held.episode ?? 0))
      first.set(part.season, part)
  }
  return new Set([...first.values(), ...parts.filter(({ season }) => season === null)].map(keyOf))
}

interface Judged {
  readonly keep: WatchedDate
  readonly change?: Pick<DateChange, 'announced' | 'from' | 'to'>
}

/**
 * A part that was followed already, against what the catalogue says of it now. `isGone`: the last change
 * written down is that its date disappeared, so its return is one too.
 */
function judgeKnown(
  before: WatchedDate,
  date: string | null,
  { today, isGone }: { readonly today: string; readonly isGone: boolean },
): Judged {
  const { missing, ...held } = before
  if (date === null) {
    // A movie that is out stays out: the same date, back after some answers without it, is no news.
    if (held.season === null && held.date !== null && held.date < today) return { keep: held }
    if (held.date === null || held.date < today) return { keep: { ...held, date: null } }
    // One answer without the date may be a slip of the catalogue; the next one confirms it.
    if (missing !== true) return { keep: { ...held, missing: true } }
    return {
      keep: { ...held, date: null },
      change: { announced: false, from: held.date, to: null },
    }
  }
  const keep = { ...held, date }
  const isNews = date !== held.date && (held.date !== null || held.opens || isGone)
  return isNews ? { keep, change: { announced: false, from: held.date, to: date } } : { keep }
}

/** A part that was not followed yet: news only when it opens a season nobody knew of. */
function judgeNew(
  part: DatedPart,
  opens: boolean,
  known: ReadonlySet<number | null>,
  today: string,
): Judged {
  const { season, date } = part
  const keep = { ...refOf(part), date, opens }
  const last = Math.max(0, ...[...known].map((number) => number ?? 0))
  const ahead = date === null ? (season ?? 0) > last : date >= today
  return opens && !known.has(season) && ahead
    ? { keep, change: { announced: true, from: null, to: date } }
    : { keep }
}

/** All the changes of a part go together: the last one alone would tell as new what is back as it was. */
function recentOf(changes: readonly DateChange[], at: number): DateChange[] {
  const newest = new Map(changes.map((c) => [keyOf(c), c.at]))
  return changes.filter((c) => at - (newest.get(keyOf(c)) ?? 0) < CHANGES_KEPT_MS)
}

/** The title as it is kept after `read`; `null`: it was not read again since. */
export function afterRead(
  before: ReleaseDatesBody | null,
  read: CatalogRead,
  at: number,
  today: string,
): ReleaseDatesBody | null {
  const { followedAt, checkedAt, parts } = read
  const isBaseline =
    before === null || before.followedAt !== followedAt || hasOneDate(before, parts)
  if (!isBaseline && before.checkedAt === checkedAt) return null
  const openings = openingsOf(parts)
  const now = new Map(parts.map((part) => [keyOf(part), part]))
  const held = new Map(isBaseline ? [] : before.parts.map((part) => [keyOf(part), part]))
  const known = new Set([...held.values()].map(({ season }) => season))
  const listed = new Set(parts.map(({ season }) => season))
  const oldest = addDays(today, -PAST_DAYS)
  const lastChange = new Map(isBaseline ? [] : before.changes.map((c) => [keyOf(c), c]))
  const kept: WatchedDate[] = []
  const changes: DateChange[] = []
  for (const key of new Set([...held.keys(), ...now.keys()])) {
    const part = now.get(key)
    const prior = held.get(key)
    const opens = openings.has(key)
    const isGone = lastChange.get(key)?.to === null
    let judged: Judged
    if (prior !== undefined) {
      // A season that is not listed any more keeps the opening it had.
      const stillOpens = opens || (prior.opens && !listed.has(prior.season))
      judged = judgeKnown({ ...prior, opens: stillOpens }, part?.date ?? null, {
        today,
        isGone,
      })
    } else if (part !== undefined) judged = judgeNew(part, opens, known, today)
    else continue
    const { keep, change } = judged
    const isRecent = keep.date !== null ? keep.date >= oldest : isGone || change?.to === null
    if (keep.opens || isRecent) kept.push(keep)
    if (change !== undefined && !isBaseline) {
      changes.push({ ...refOf(keep), opens: keep.opens || prior?.opens === true, at, ...change })
    }
  }
  const all = [...(isBaseline ? [] : before.changes), ...changes]
  const isSameFollow = before !== null && before.followedAt === followedAt
  const memory = seasonsAfter(
    isSameFollow ? before : null,
    {
      announced: read.announced ?? null,
      parts,
      numberedElsewhere: read.numberedElsewhere === true,
    },
    { at, today },
  )
  return {
    followedAt,
    checkedAt,
    parts: kept,
    changes: recentOf(all, at),
    ...memory,
    ...(memory.seasonChanges === undefined
      ? {}
      : {
          seasonChanges: memory.seasonChanges.filter((change) => at - change.at < CHANGES_KEPT_MS),
        }),
  }
}

/** `out`: a movie that is out already, by a date that was learned after its day. */
export type NewsKind = 'announced' | 'dated' | 'moved' | 'undated' | 'out'

/** What is new of one part over a time, however often it changed in it. */
export interface DateNews {
  readonly what: NewsKind
  readonly season: number | null
  readonly episode: number | null
  readonly isCinema?: boolean
  readonly opens: boolean
  readonly from: string | null
  readonly to: string | null
}

/** Whether the change says that a movie is out which nobody could know before its day. */
function isLearnedLate(first: DateChange, { season, isCinema, to, at }: DateChange): boolean {
  if (season !== null || isCinema === true || to === null || to >= dayOf(at)) return false
  return first.from === null || first.from >= dayOf(first.at)
}

function newsOfPart(changes: readonly DateChange[], today: string): DateNews | null {
  const [first] = changes
  const last = changes.at(-1)
  if (first === undefined || last === undefined) return null
  const { opens } = last
  const part = { ...refOf(last), opens, from: first.from, to: last.to }
  const { from, to } = part
  if (to !== null && to < today) {
    return isLearnedLate(first, last) ? { ...part, what: 'out' } : null
  }
  if (changes.some(({ announced }) => announced)) {
    // Announced and then left without a day: the day it had says that one was lost.
    const lost = to === null ? (changes.find((change) => change.to !== null)?.to ?? null) : null
    return { ...part, what: 'announced', from: lost }
  }
  if (from === to) return null
  if (to === null) return from === null || from < today ? null : { ...part, what: 'undated' }
  return { ...part, what: from === null ? 'dated' : 'moved' }
}

/** What to tell of the changes seen after `after` and until `until`, the seasons in order. */
export function newsBetween(
  changes: readonly DateChange[],
  { after, until }: { readonly after: number; readonly until: number },
  today: string,
): readonly DateNews[] {
  const byPart = new Map<string, readonly DateChange[]>()
  for (const change of changes) {
    if (change.at <= after || change.at > until) continue
    byPart.set(keyOf(change), [...(byPart.get(keyOf(change)) ?? []), change])
  }
  return [...byPart.values()]
    .flatMap((list) => newsOfPart(list, today) ?? [])
    .toSorted((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0))
}
