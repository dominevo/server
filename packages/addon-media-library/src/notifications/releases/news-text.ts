/** What the "release news" message says, with no I/O. */
import { type Locale, SUPPORTED_LOCALES } from '@dominevo/types'
import type { JoinedMovie } from '../../collection-service.js'
import type { FollowedTitle } from '../../follow-service.js'
import { notifyCountText, notifyText, type TextVars } from '../texts.js'
import type { DateNews } from './release-dates.js'
import {
  cutTitle,
  longDay,
  moreLine,
  namesOrCount,
  RELEASE_LINES_MAX,
  type ReleaseWords,
  shortDay,
} from './release-lines.js'

/** One followed title and what is new of it, at least one thing. */
export interface TitleNews {
  readonly followed: FollowedTitle
  readonly news: readonly DateNews[]
}

/** One followed collection and the movies that joined it, at least one: a single line, however many. */
export interface CollectionNews {
  readonly name: string
  readonly movies: readonly JoinedMovie[]
}

export type News = TitleNews | CollectionNews

/** A season that moved says it for its episodes; episodes that moved on their own are one line. */
function saidOf(news: readonly DateNews[]): readonly (readonly DateNews[])[] {
  const opened = new Set(news.filter(({ opens }) => opens).map(({ season }) => season))
  const groups = new Map<string, readonly DateNews[]>()
  for (const entry of news) {
    if (!entry.opens && opened.has(entry.season)) continue
    const opening = entry.isCinema === true ? 'cinema' : String(entry.season)
    const key = entry.opens ? opening : `${String(entry.season)}:${entry.what}`
    groups.set(key, [...(groups.get(key) ?? []), entry])
  }
  return [...groups.values()]
}

function lineOf(locale: Locale, group: readonly DateNews[], today: string): string {
  const [first] = group
  if (first === undefined) return ''
  const { what, season, episode, opens, from, to } = first
  const vars: TextVars = {
    season: season ?? '',
    episode: episode ?? '',
    count: group.length,
    from: from === null ? '' : shortDay(locale, from, today),
    to: to === null ? '' : shortDay(locale, to, today),
    day: to === null ? '' : longDay(locale, to, today),
  }
  if (season === null) {
    const where = first.isCinema === true ? 'cinema' : 'movie'
    return notifyText(locale, `release.news.${where}.${what}`, vars)
  }
  // An episode that opened its season when it was listed, and does not any more: the season is new, and
  // the day of this episode is not when it starts.
  if (what === 'announced' && !opens) {
    return notifyText(locale, 'release.news.season.announced', vars)
  }
  if (opens) {
    const said = what === 'announced' && to !== null ? 'dated' : what
    return notifyText(locale, `release.news.season.${said}`, vars)
  }
  const many = group.length > 1 ? 'episodes' : 'episode'
  return notifyText(locale, `release.news.${many}.${what}`, vars)
}

/** `news` without what has no line in some language; `leftOut` is told why. */
export function writableNews(
  news: readonly DateNews[],
  today: string,
  leftOut: (what: DateNews['what'], error: unknown) => void,
): readonly DateNews[] {
  return saidOf(news).flatMap((group) => {
    try {
      for (const locale of SUPPORTED_LOCALES) lineOf(locale, group, today)
      return group
    } catch (error: unknown) {
      if (group[0] !== undefined) leftOut(group[0].what, error)
      return []
    }
  })
}

/** What the one movie that joined says of its date; nothing when TMDB was not read for it yet. */
function joinedLine(
  locale: Locale,
  { name, isRead, homeDate, cinemaDate }: JoinedMovie,
  today: string,
): string {
  const line = (what: string, day?: string): string =>
    notifyText(locale, `release.news.collection.${what}`, {
      name: cutTitle(name),
      day: day === undefined ? '' : longDay(locale, day, today),
    })
  if (homeDate !== null) return homeDate > today ? line('home', homeDate) : line('out')
  if (cinemaDate !== null) return line('cinema', cinemaDate)
  return line(isRead ? 'undated' : 'one')
}

function collectionLine(locale: Locale, { movies }: CollectionNews, today: string): string {
  const [only, ...others] = movies
  return only === undefined || others.length > 0
    ? notifyCountText(locale, 'release.news.collection.many', movies.length)
    : joinedLine(locale, only, today)
}

/** The name a line begins with, and what it says. */
function linesOf(locale: Locale, news: News, today: string): readonly string[] {
  const said =
    'movies' in news
      ? [collectionLine(locale, news, today)]
      : saidOf(news.news).map((group) => lineOf(locale, group, today))
  return said.map((line) => `${cutTitle(nameOf(news))} · ${line}`)
}

const nameOf = (news: News): string => ('movies' in news ? news.name : news.followed.name)

export function newsWords(locale: Locale, told: readonly News[], today: string): ReleaseWords {
  const lines = told.flatMap((news) => linesOf(locale, news, today))
  const what = namesOrCount(locale, told.map(nameOf), 'release.titles')
  const shown = lines.slice(0, RELEASE_LINES_MAX)
  return {
    title: notifyText(locale, 'release.news.title', { what }),
    body: [...shown, ...moreLine(locale, lines.length - shown.length)].join('\n'),
  }
}
