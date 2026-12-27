/**
 * From which day a followed movie counts as out for who waits for it, with no I/O. That is its home
 * release, unless the date was learned after it had passed: then nobody could be told in time, and it
 * counts from the day it was learned. What was already known, or out, when it was asked for the first
 * time is no news, however long ago it came out.
 */
import { addDays, dayOf, dayStartMs } from './calendar-day.js'
import type { FollowedRow } from './rows.js'

type HomeRow = Pick<
  FollowedRow,
  'homeDate' | 'homeLearnedAt' | 'homeAskedAt' | 'homeGoneDate' | 'datesCheckedAt'
>
type HomeLearned = Pick<FollowedRow, 'homeLearnedAt' | 'homeAskedAt' | 'homeGoneDate'>

/** What is kept of a movie, next to its home release, when the provider answers `homeDate` at `at`. */
export function homeLearned(row: HomeRow, homeDate: string | null, at: number): HomeLearned {
  const held = row.homeDate ?? null
  const kept = { homeLearnedAt: row.homeLearnedAt ?? null, homeAskedAt: row.homeAskedAt ?? null }
  const gone = row.homeGoneDate ?? null
  const today = dayOf(at)
  if ((row.datesCheckedAt ?? null) === null) {
    return { homeLearnedAt: at, homeAskedAt: kept.homeAskedAt ?? at, homeGoneDate: null }
  }
  // An answer without the date of a movie that is out may be a slip: when the same one is back, nothing
  // was learned. One that goes while its day is ahead is withdrawn: nobody waits for that day any more.
  if (homeDate === null) {
    return { ...kept, homeGoneDate: held === null ? gone : held <= today ? held : null }
  }
  if (homeDate === held || homeDate === gone) return { ...kept, homeGoneDate: null }
  const none = { homeLearnedAt: null, homeAskedAt: null, homeGoneDate: null }
  if (homeDate > today) return none
  if (held === null || held > today) return { ...none, homeLearnedAt: at }
  // Out already, by a later day that some may still wait for.
  return homeDate < held ? { ...none, homeLearnedAt: dayStartMs(held) } : none
}

/** The day from which `afterDays` are counted for a movie that is out since `homeDate`. */
export function countsFrom(
  { homeLearnedAt, homeAskedAt }: HomeRow,
  homeDate: string,
  afterDays: number,
): string {
  if (homeLearnedAt === null || homeLearnedAt === undefined) return homeDate
  const learned = dayOf(homeLearnedAt)
  if (learned <= homeDate) return homeDate
  if (homeAskedAt === null || homeAskedAt === undefined) return learned
  // The first answer: late only for who was due between the first question and it.
  const asked = dayOf(homeAskedAt)
  const due = addDays(homeDate, afterDays)
  return asked < learned && due >= asked && due <= learned ? learned : homeDate
}
