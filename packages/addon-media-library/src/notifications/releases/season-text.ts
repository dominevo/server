/** The words of the two season notices, with no I/O. */
import type { Locale } from '@dominevo/types'
import { isDay } from '../../announced-seasons.js'
import { notifyCountText, notifyText, type TextVars } from '../texts.js'
import {
  cutTitle,
  moreLine,
  RELEASE_LINES_MAX,
  type ReleaseWords,
  shortDay,
} from './release-lines.js'
import type { SeasonItem, SeasonKind } from './season-content.js'

type Turn = 'moved' | 'withdrawn' | null

/** A change that names the day it had: moved to another day, or to none. */
const turnOf = ({ from, date }: SeasonItem['change']): Turn =>
  from === undefined ? null : isDay(date) ? 'moved' : 'withdrawn'

/** "date not known yet", "expected in 2027", "from March 14", "now from April 1". */
function whenOf(locale: Locale, change: SeasonItem['change'], today: string): string {
  const { date } = change
  const turn = turnOf(change)
  const key =
    turn === 'moved'
      ? 'moved'
      : date === null
        ? turn === 'withdrawn'
          ? 'withdrawn'
          : 'unknown'
        : isDay(date)
          ? 'from'
          : 'year'
  const vars: TextVars =
    date === null ? {} : { day: isDay(date) ? shortDay(locale, date, today) : date }
  return notifyText(locale, `release.season.when.${key}`, vars)
}

export function seasonWords(
  locale: Locale,
  kind: SeasonKind,
  items: readonly SeasonItem[],
  today: string,
): ReleaseWords {
  const [only, ...others] = items
  if (only !== undefined && others.length === 0) {
    const { followed, change } = only
    return {
      title: notifyText(locale, `release.${kind}.title.${turnOf(change) ?? 'one'}`, {
        season: change.season,
      }),
      body: `${cutTitle(followed.name)} · ${whenOf(locale, change, today)}`,
    }
  }
  const lines = items.map(({ followed, change }) =>
    notifyText(locale, 'release.season.line', {
      name: cutTitle(followed.name),
      season: change.season,
      when: whenOf(locale, change, today),
    }),
  )
  const many = items.some(({ change }) => turnOf(change) !== null) ? 'changed' : 'many'
  return {
    title: notifyCountText(locale, `release.${kind}.title.${many}`, items.length),
    body: [
      ...lines.slice(0, RELEASE_LINES_MAX),
      ...moreLine(locale, lines.length - RELEASE_LINES_MAX),
    ].join('\n'),
  }
}
