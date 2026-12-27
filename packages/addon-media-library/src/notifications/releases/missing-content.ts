/** What is out since some days and still has no file: each release once, when the days are over. */
import type { Locale } from '@dominevo/types'
import { addDays, dayOf, dayStartMs } from '../../calendar-day.js'
import type { FollowRelease } from '../../follow-service.js'
import { titleKeyOf } from '../title-key.js'
import { notifyText } from '../texts.js'
import { missingDaysOf } from './record-kinds.js'
import { releaseSubjectId } from './release-audience.js'
import {
  nothing,
  picturedOf,
  type ReleaseContent,
  type ReleaseContentAsk,
  type ReleaseContentDeps,
  type ReleaseMessageContent,
  targetsByStart,
} from './release-content.js'
import {
  moreLine,
  namesOrCount,
  RELEASE_LINES_MAX,
  type ReleaseWords,
  shortDay,
} from './release-lines.js'
import { groupReleases, type ReleaseGroup, releaseLine } from './release-text.js'

/** A phone that was away for longer is told only of the last ones. */
const MADE_UP_DAYS = 30

/** One group per title, dated by the first of its releases. */
function byTitle(releases: readonly FollowRelease[]): readonly ReleaseGroup[] {
  const titles = new Map<string, ReleaseGroup>()
  for (const group of groupReleases(releases)) {
    const held = titles.get(group.title.followId)
    titles.set(
      group.title.followId,
      held === undefined ? group : { ...held, episodes: [...held.episodes, ...group.episodes] },
    )
  }
  return [...titles.values()]
}

function missingWords(
  locale: Locale,
  groups: readonly ReleaseGroup[],
  today: string,
): ReleaseWords {
  const shown = groups.slice(0, RELEASE_LINES_MAX).map((group) => {
    const since = notifyText(locale, 'release.missing.since', {
      day: shortDay(locale, group.day, today),
    })
    return `${releaseLine(locale, group)} · ${since}`
  })
  const names = groups.map(({ name }) => name)
  const what = namesOrCount(locale, names, 'release.titles')
  return {
    title: notifyText(locale, 'release.missing.title', { what }),
    body: [...shown, ...moreLine(locale, groups.length - shown.length)].join('\n'),
  }
}

/**
 * The releases that reached the chosen number of days since each phone was last told. What was already
 * out for longer when the rule was switched on is not told.
 */
export async function missingContent(
  deps: Pick<ReleaseContentDeps, 'seesOf' | 'stoppedBy'>,
  { rule, nowMs, firstTriedMs, calendar }: ReleaseContentAsk,
): Promise<ReleaseContent> {
  const to = addDays(dayOf(firstTriedMs), -missingDaysOf(rule.config))
  const oldest = addDays(to, -MADE_UP_DAYS)
  const starts = [...targetsByStart(rule)].map(([after, targetIds]) => {
    const from = addDays(dayOf(after), 1)
    return { after, targetIds, from: from > oldest ? from : oldest }
  })
  const [from] = starts.map((start) => start.from).toSorted()
  if (from === undefined || from > to) return nothing('no release reached that many days')
  const sees = await deps.seesOf(rule.ownerUserId)
  const stopped = new Set(await deps.stoppedBy(rule.ownerUserId))
  const missing = (await (await calendar()).missing({ from, to }, sees)).filter(
    ({ title }) => !stopped.has(titleKeyOf(title.kind, title.tmdbId)),
  )
  const today = dayOf(nowMs)
  const messages = starts.flatMap((start): readonly ReleaseMessageContent[] => {
    const groups = byTitle(
      missing.filter(({ entry }) => {
        const day = entry.kind === 'movie' ? entry.releaseDate : entry.airDate
        return day >= start.from
      }),
    )
    const [only, ...others] = groups
    if (only === undefined) return []
    return [
      {
        targetIds: start.targetIds,
        after: start.after,
        wordsIn: (locale) => missingWords(locale, groups, today),
        subjectIds: groups.map(({ title }) => releaseSubjectId(title)),
        pictured:
          others.length > 0 ? null : picturedOf(releaseSubjectId(only.title), only.libraryItemId),
        told: { kind: 'until', until: dayStartMs(to) },
      },
    ]
  })
  return messages.length === 0
    ? nothing('nothing that came out is missing')
    : { kind: 'messages', messages, facts: { messages: messages.length } }
}
