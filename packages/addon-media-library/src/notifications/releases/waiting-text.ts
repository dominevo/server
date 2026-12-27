/** What the reminder of the titles left waiting says, with no I/O. */
import type { Locale } from '@dominevo/types'
import { resolveItemText } from '../../item-text.js'
import { notifyCountText, notifyText } from '../texts.js'
import { cutTitle, namesOrCount, type ReleaseWords } from './release-lines.js'
import type { WaitingTitle } from './waiting-titles.js'

export function waitingWords(
  locale: Locale,
  language: Locale,
  titles: readonly WaitingTitle[],
): ReleaseWords {
  const nameOf = ({ row }: WaitingTitle): string => resolveItemText(row, locale, language).title
  const lines = titles.map((title) => {
    const { next, ready } = title
    if (next === null) {
      return `${cutTitle(nameOf(title))} · ${notifyText(locale, 'release.movie')}`
    }
    const { season, episode } = next
    const number = notifyCountText(locale, 'episodes', 1, { episodes: episode })
    const place = `${notifyText(locale, 'season', { season })} · ${number}`
    const count = notifyCountText(locale, 'release.unwatched.ready', ready)
    return `${cutTitle(nameOf(title))} · ${place} · ${count}`
  })
  const what = namesOrCount(locale, titles.map(nameOf), 'release.titles')
  return {
    title: notifyText(locale, 'release.unwatched.title', { what }),
    body: lines.join('\n'),
  }
}
