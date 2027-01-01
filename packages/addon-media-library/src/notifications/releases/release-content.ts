/** What each kind of release notification has to say to one person, read at the moment of the send. */
import type { IScopedLogger, Locale } from '@dominevo/types'
import { isDay } from '../../announced-seasons.js'
import { addDays, dayOf } from '../../calendar-day.js'
import type { CollectionService, JoinedMovies } from '../../collection-service.js'
import type { FollowedTitle, HeldCalendar, SeesTitle } from '../../follow-service.js'
import type { LibraryHealth } from '../../library-health.js'
import { titleKeyOf } from '../title-key.js'
import { missingContent } from './missing-content.js'
import { type CollectionNews, newsWords, type TitleNews, writableNews } from './news-text.js'
import { problemsContent } from './problems-content.js'
import type { ReleasePosterWish } from './release-posters.js'
import { type DateChange, idleDaysOf, type SeasonChange } from './record-kinds.js'
import { releaseSubjectId } from './release-audience.js'
import { seasonContent, toldBySeasonKinds } from './season-content.js'
import { CHANGES_KEPT_MS, type DateNews, newsBetween } from './release-dates.js'
import type { ReleaseWords } from './release-lines.js'
import type { ProblemsNote, ReleaseRule, ReleaseRuleStore } from './release-store.js'
import { groupReleases, releaseWords } from './release-text.js'
import type { ReleaseWatch } from './release-watch.js'
import type { RemindedTitles } from './reminded-titles.js'
import { waitingWords } from './waiting-text.js'
import { readWaitingTitles, type WaitingReads } from './waiting-titles.js'

const DAYS_OF_WEEK = 7
const DAY_MS = 86_400_000
/** The most titles one reminder names. */
export const REMINDER_TITLES_MAX = 5

/** The titles a person was reminded of, or what one phone knows from now on. */
export type ReleaseTold =
  | { readonly kind: 'titles'; readonly keys: readonly string[] }
  | { readonly kind: 'until'; readonly until: number }
  | { readonly kind: 'problems'; readonly note: ProblemsNote }

export interface ReleaseMessageContent {
  /** The phones it is for; `null`: all of the rule. */
  readonly targetIds: readonly string[] | null
  /** Since when it tells; two messages of one window differ in it. */
  readonly after: number | null
  readonly wordsIn: (locale: Locale) => ReleaseWords
  readonly subjectIds: readonly string[]
  /** What the poster is of: only a message about one title of the library has one. */
  readonly pictured: Pick<ReleasePosterWish, 'subjectId' | 'libraryItemId'> | null
  /** What is remembered once a phone took it; `null`: nothing. */
  readonly told: ReleaseTold | null
}

export type ReleaseContent =
  | {
      readonly kind: 'messages'
      readonly messages: readonly ReleaseMessageContent[]
      readonly facts: Readonly<Record<string, number>>
    }
  | { readonly kind: 'nothing'; readonly why: string }
  /** Asked again after `retryMs`. */
  | { readonly kind: 'unread'; readonly why: string; readonly retryMs: number }

export interface ReleaseContentDeps {
  /** What that person may be told of (`tellingRule`). A throw: could not be read. */
  readonly seesOf: (userId: string) => Promise<SeesTitle>
  /** The titles that person is never told about, by `titleKeyOf`. A throw: could not be read. */
  readonly stoppedBy: (userId: string) => Promise<readonly string[]>
  readonly store: Pick<ReleaseRuleStore, 'of' | 'moveOn' | 'noteLook' | 'noteMissingLook'>
  readonly watch: Pick<ReleaseWatch, 'changesOf' | 'seasonChangesOf'>
  /** The movies that joined the followed collections. A throw: could not be read. */
  readonly collections: Pick<CollectionService, 'joined'>
  readonly library: WaitingReads
  readonly reminded: Pick<RemindedTitles, 'before'>
  readonly language: () => Locale
  readonly logger: IScopedLogger
}

export interface ReleaseContentAsk {
  readonly rule: ReleaseRule
  readonly windowEndMs: number
  readonly nowMs: number
  /** When this window was first tried: every try of it tells the same. */
  readonly firstTriedMs: number
  /** One read for everybody who is due in the same pass. */
  readonly calendar: () => Promise<HeldCalendar>
  readonly health: () => Promise<LibraryHealth>
}

export const nothing = (why: string): ReleaseContent => ({ kind: 'nothing', why })

export function picturedOf(
  subjectId: string,
  libraryItemId: string | null,
): ReleaseMessageContent['pictured'] {
  return libraryItemId === null ? null : { subjectId, libraryItemId }
}

/** "Tomorrow" and the week: what comes out on the days after the window. */
async function comingContent(
  deps: ReleaseContentDeps,
  { rule, windowEndMs, nowMs, calendar }: ReleaseContentAsk,
  kind: 'tomorrow' | 'week',
): Promise<ReleaseContent> {
  const today = dayOf(nowMs)
  const from = addDays(dayOf(windowEndMs), 1)
  if (kind === 'tomorrow' && today >= from) {
    return nothing('the day it is about has already begun')
  }
  // A late week leaves out the days that are over.
  const range = {
    from: today > from ? today : from,
    to: kind === 'tomorrow' ? from : addDays(from, DAYS_OF_WEEK - 1),
  }
  const sees = await deps.seesOf(rule.ownerUserId)
  const stopped = new Set(await deps.stoppedBy(rule.ownerUserId))
  const releases = await (await calendar()).releases(range, sees)
  const wanted = releases.filter(({ title }) => !stopped.has(titleKeyOf(title.kind, title.tmdbId)))
  const left = releases.length - wanted.length
  if (wanted.length === 0) {
    return nothing(left === 0 ? 'nothing comes out' : 'only titles its owner stopped come out')
  }
  const groups = groupReleases(wanted)
  const [only, ...others] = groups
  const message: ReleaseMessageContent = {
    targetIds: null,
    after: null,
    wordsIn: (locale) => releaseWords(locale, kind, groups, today),
    subjectIds: groups.map(({ title }) => releaseSubjectId(title)),
    pictured:
      only === undefined || others.length > 0
        ? null
        : picturedOf(releaseSubjectId(only.title), only.libraryItemId),
    told: null,
  }
  return {
    kind: 'messages',
    messages: [message],
    facts: { releases: groups.length, stopped: left },
  }
}

/** The phones of a rule by up to when each was told. */
export function targetsByStart(rule: ReleaseRule): ReadonlyMap<number, readonly string[]> {
  const byStart = new Map<number, readonly string[]>()
  for (const id of rule.config.targetIds) {
    const after = rule.newsUntil?.[id] ?? rule.readySince
    byStart.set(after, [...(byStart.get(after) ?? []), id])
  }
  return byStart
}

interface NewsRange {
  readonly after: number
  readonly until: number
  readonly today: string
}

interface FollowedChanges {
  readonly followed: FollowedTitle
  readonly changes: readonly DateChange[]
  /** What the person's season notices tell of this title. */
  readonly told: readonly SeasonChange[]
}

/**
 * Whether a season notice says the same as a line of the news: that a season is announced or has its
 * date, with that date. A later move or loss of the date, or a date the notice did not have, is news.
 */
function isSaidByNotice(
  { what, opens, season, to }: DateNews,
  told: readonly SeasonChange[],
): boolean {
  if (!opens || (what !== 'announced' && what !== 'dated')) return false
  // A day the notice gave that the news no longer have is news; a year or nothing says as much.
  return told.some(
    (change) =>
      change.season === season && (change.date === to || (to === null && !isDay(change.date))),
  )
}

/** What a person may be told of: the dates of the titles, and the movies that joined a collection. */
interface NewsSources {
  readonly titles: readonly FollowedChanges[]
  readonly joined: readonly JoinedMovies[]
}

/** The collections a movie joined in that time, each once. */
function joinedBetween(
  joined: readonly JoinedMovies[],
  { after, until }: Pick<NewsRange, 'after' | 'until'>,
): readonly CollectionNews[] {
  return joined.flatMap(({ name, movies }) => {
    const fresh = movies.filter(
      ({ addedAt }) => addedAt > after && addedAt <= until && until - addedAt < CHANGES_KEPT_MS,
    )
    return fresh.length === 0 ? [] : [{ name, movies: fresh }]
  })
}

/** What phones that know the news up to `after` are told now; `null`: nothing. */
function newsMessage(
  logger: IScopedLogger,
  { titles, joined }: NewsSources,
  { after, until, today }: NewsRange,
  targetIds: readonly string[],
): ReleaseMessageContent | null {
  const told = titles.flatMap(({ followed, changes, told }): readonly TitleNews[] => {
    const wanted = newsBetween(changes, { after, until }, today).filter(
      (line) =>
        (line.season === null || line.season >= followed.fromSeason) && !isSaidByNotice(line, told),
    )
    const news = writableNews(wanted, today, (what, error) =>
      logger.warn('release news: a line cannot be written and is left out', {
        meta: { what, error: String(error) },
      }),
    )
    return news.length > 0 ? [{ followed, news }] : []
  })
  const collections = joinedBetween(joined, { after, until })
  const [only, ...others] = told
  if (only === undefined && collections.length === 0) return null
  const subjects = [
    ...told.map(({ followed }) => followed.title),
    ...collections.flatMap(({ movies }) => movies.map(({ title }) => title)),
  ]
  return {
    targetIds,
    after,
    wordsIn: (locale) => newsWords(locale, [...collections, ...told], today),
    subjectIds: [...new Set(subjects.map(releaseSubjectId))],
    // A movie that joined has no file, so it has no poster in the library.
    pictured:
      only === undefined || others.length > 0 || collections.length > 0
        ? null
        : picturedOf(releaseSubjectId(only.followed.title), only.followed.libraryItemId),
    told: { kind: 'until', until },
  }
}

/**
 * What changed since each phone was last TOLD, up to the first try of this window: a day nobody could be
 * told, or a phone that was away, is made up for as long as the changes are kept. A later try adds
 * nothing: the first one may have arrived without an answer, and then the centre drops the later one.
 */
async function newsContent(
  deps: ReleaseContentDeps,
  { rule, nowMs, firstTriedMs, calendar }: ReleaseContentAsk,
): Promise<ReleaseContent> {
  const sees = await deps.seesOf(rule.ownerUserId)
  const stopped = new Set(await deps.stoppedBy(rule.ownerUserId))
  const titles: FollowedChanges[] = []
  const shown = (await calendar()).titles(sees)
  for (const followed of shown.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const { title } = followed
    if (stopped.has(titleKeyOf(title.kind, title.tmdbId))) continue
    const changes = await deps.watch.changesOf(title)
    titles.push({
      followed,
      changes,
      told: await toldBySeasonKinds(deps, rule.ownerUserId, title),
    })
  }
  const joined = (await deps.collections.joined()).map((collection) => ({
    ...collection,
    movies: collection.movies.filter(
      ({ title, held }) => !stopped.has(titleKeyOf(title.kind, title.tmdbId)) && sees(...held),
    ),
  }))
  const byStart = targetsByStart(rule)
  const range = { until: firstTriedMs, today: dayOf(nowMs) }
  const messages = [...byStart].flatMap(
    ([after, ids]) => newsMessage(deps.logger, { titles, joined }, { after, ...range }, ids) ?? [],
  )
  return messages.length === 0
    ? nothing('no date changed and no movie joined a collection')
    : { kind: 'messages', messages, facts: { messages: messages.length } }
}

/** What waits since long enough, without the titles of the last month. */
async function reminderContent(
  deps: ReleaseContentDeps,
  { rule, windowEndMs, nowMs, calendar }: ReleaseContentAsk,
): Promise<ReleaseContent> {
  const userId = rule.ownerUserId
  const sees = await deps.seesOf(userId)
  const stopped = new Set(await deps.stoppedBy(userId))
  const followed = (await calendar())
    .titles(sees)
    .flatMap(({ libraryItemId, fromSeason }) =>
      libraryItemId === null ? [] : [{ libraryItemId, fromSeason }],
    )
  const waiting = await readWaitingTitles(deps.library, { userId, followed, stopped, nowMs })
  const longEnough = idleDaysOf(rule.config) * DAY_MS
  const from = rule.remindFrom ?? 0
  const idle = waiting.filter(
    ({ since }) => nowMs - since >= longEnough && since + longEnough > from,
  )
  if (idle.length === 0) return nothing('no title waits that long')
  const before = await deps.reminded.before(userId, windowEndMs)
  const titles = idle.filter(({ key }) => !before.has(key)).slice(0, REMINDER_TITLES_MAX)
  const [only, ...others] = titles
  if (only === undefined) return nothing('its owner was reminded of these titles this month')
  const message: ReleaseMessageContent = {
    targetIds: null,
    after: null,
    wordsIn: (locale) => waitingWords(locale, deps.language(), titles),
    subjectIds: titles.map(({ row }) => row.id),
    pictured: others.length > 0 ? null : picturedOf(only.row.id, only.row.id),
    told: { kind: 'titles', keys: titles.map(({ key }) => key) },
  }
  return {
    kind: 'messages',
    messages: [message],
    facts: { titles: titles.length, waiting: idle.length },
  }
}

export function releaseContent(
  deps: ReleaseContentDeps,
  ask: ReleaseContentAsk,
): Promise<ReleaseContent> {
  const { kind } = ask.rule
  if (kind === 'news') return newsContent(deps, ask)
  if (kind === 'announced' || kind === 'dated') return seasonContent(deps, ask, kind)
  if (kind === 'unwatched') return reminderContent(deps, ask)
  if (kind === 'missing') return missingContent(deps, ask)
  if (kind === 'problems') return problemsContent(deps, ask)
  return comingContent(deps, ask, kind)
}
