/**
 * What the two notices of the followed series say to one person (planning#1784): a season was
 * announced, or an announced one got its date.
 */
import type { Locale } from '@dominevo/types'
import { isDay } from '../../announced-seasons.js'
import { dayOf } from '../../calendar-day.js'
import type { FollowedTitle, TitleRef } from '../../follow-service.js'
import { titleKeyOf } from '../title-key.js'
import type { SeasonChange } from './record-kinds.js'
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
import { seasonWords } from './season-text.js'

export type SeasonKind = SeasonChange['what']

export interface SeasonItem {
  readonly followed: FollowedTitle
  readonly change: SeasonChange
}

/**
 * What the owner's own season notices tell of a title, in the numbering of its dates: the news need
 * not say the same again.
 */
export async function toldBySeasonKinds(
  { store, watch }: Pick<ReleaseContentDeps, 'store' | 'watch'>,
  ownerUserId: string,
  title: TitleRef,
): Promise<readonly SeasonChange[]> {
  const told: SeasonChange[] = []
  for (const change of await watch.seasonChangesOf(title)) {
    if (change.elsewhere === true) continue
    const rule = await store.of({ kind: change.what, ownerUserId })
    if (rule.enabled && rule.config.targetIds.length > 0) told.push(change)
  }
  return told
}

/**
 * One line a season: what a person who was not told in between needs to know of all its changes. A day
 * that came and went, or moved and came back, is no news to them.
 */
function latestOf(items: readonly SeasonItem[]): readonly SeasonItem[] {
  const bySeason = new Map<string, readonly SeasonItem[]>()
  for (const item of items) {
    const { kind, tmdbId } = item.followed.title
    const key = `${titleKeyOf(kind, tmdbId)}:${String(item.change.season)}`
    bySeason.set(key, [...(bySeason.get(key) ?? []), item])
  }
  return [...bySeason.values()].flatMap((list) => {
    const first = list[0]
    const last = list.at(-1)
    if (first === undefined || last === undefined) return []
    const { from: _, ...change } = last.change
    const { what, from } = first.change
    if (from !== undefined) {
      return from === change.date ? [] : [{ ...last, change: { ...change, from } }]
    }
    return what === 'dated' && !isDay(change.date) ? [] : [{ ...last, change }]
  })
}

function messageOf(
  items: readonly SeasonItem[],
  kind: SeasonKind,
  { after, until, today }: { after: number; until: number; today: string },
  targetIds: readonly string[],
): ReleaseMessageContent | null {
  const told = latestOf(items.filter(({ change }) => change.at > after && change.at <= until))
  const [only, ...others] = told
  if (only === undefined) return null
  return {
    targetIds,
    after,
    wordsIn: (locale: Locale) => seasonWords(locale, kind, told, today),
    subjectIds: [...new Set(told.map(({ followed }) => releaseSubjectId(followed.title)))],
    pictured:
      others.length > 0
        ? null
        : picturedOf(releaseSubjectId(only.followed.title), only.followed.libraryItemId),
    told: { kind: 'until', until },
  }
}

export async function seasonContent(
  deps: ReleaseContentDeps,
  { rule, nowMs, firstTriedMs, calendar }: ReleaseContentAsk,
  kind: SeasonKind,
): Promise<ReleaseContent> {
  const sees = await deps.seesOf(rule.ownerUserId)
  const stopped = new Set(await deps.stoppedBy(rule.ownerUserId))
  const items: SeasonItem[] = []
  const shown = (await calendar()).titles(sees)
  for (const followed of shown.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const { title } = followed
    if (stopped.has(titleKeyOf(title.kind, title.tmdbId))) continue
    for (const change of await deps.watch.seasonChangesOf(title)) {
      if (change.what === kind && change.season >= followed.fromSeason) {
        items.push({ followed, change })
      }
    }
  }
  const range = { until: firstTriedMs, today: dayOf(nowMs) }
  const messages = [...targetsByStart(rule)].flatMap(
    ([after, ids]) => messageOf(items, kind, { after, ...range }, ids) ?? [],
  )
  return messages.length === 0
    ? nothing('no season of a followed series is new')
    : { kind: 'messages', messages, facts: { messages: messages.length } }
}
