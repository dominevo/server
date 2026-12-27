/**
 * What a release notification says, with no I/O. Several episodes of one series on one day are one
 * release. Only a season and episode numbers are said of an episode: its own name may tell the plot.
 */
import type { Locale } from '@dominevo/types'
import type { FollowRelease, TitleRef } from '../../follow-service.js'
import { runsOf } from '../ready-message.js'
import { notifyCountText, notifyText } from '../texts.js'
import type { ReleaseKind } from './record-kinds.js'

/** The most releases the body lists; the others are a number. */
export const RELEASE_LINES_MAX = 10
/** Up to this many titles are named in the title of the message. */
const NAMED_TITLES_MAX = 2
const TITLE_MAX = 80

interface Episode {
  readonly season: number
  readonly episode: number
}

/** One title on one day. */
export interface ReleaseGroup {
  readonly day: string
  readonly name: string
  readonly title: TitleRef
  readonly libraryItemId: string | null
  /** None for a movie. */
  readonly episodes: readonly Episode[]
}

export interface ReleaseWords {
  readonly title: string
  readonly body: string
}

function groupOf({ entry, title, libraryItemId }: FollowRelease): ReleaseGroup {
  return entry.kind === 'movie'
    ? { day: entry.releaseDate, name: entry.title, title, libraryItemId, episodes: [] }
    : {
        day: entry.airDate,
        name: entry.seriesTitle,
        title,
        libraryItemId,
        episodes: [{ season: entry.season, episode: entry.episode }],
      }
}

/** The releases by day and title, in the order they come out. */
export function groupReleases(releases: readonly FollowRelease[]): readonly ReleaseGroup[] {
  const groups = new Map<string, ReleaseGroup>()
  for (const release of releases) {
    const group = groupOf(release)
    const key = JSON.stringify([group.day, group.title.kind, group.title.followId])
    const held = groups.get(key)
    groups.set(
      key,
      held === undefined ? group : { ...held, episodes: [...held.episodes, ...group.episodes] },
    )
  }
  return [...groups.values()]
}

function cut(text: string): string {
  return text.length <= TITLE_MAX ? text : `${text.slice(0, TITLE_MAX - 1).trimEnd()}…`
}

function episodesText(locale: Locale, episodes: readonly Episode[]): string {
  const seasons = [...new Set(episodes.map(({ season }) => season))]
  const [season] = seasons
  if (season === undefined) return notifyText(locale, 'release.movie')
  if (seasons.length > 1) return notifyText(locale, 'seasons', { seasons: runsOf(seasons) })
  const numbers = episodes.map(({ episode }) => episode)
  const named = notifyCountText(locale, 'episodes', numbers.length, { episodes: runsOf(numbers) })
  return `${notifyText(locale, 'season', { season })} · ${named}`
}

/** "Title · Season 2 · episode 4", "Title, 2 episodes · Season 2 · episodes 4–5", "Title · Movie". */
function lineOf(locale: Locale, { name, episodes }: ReleaseGroup): string {
  const count = episodes.length
  const what =
    count > 1
      ? notifyText(locale, 'release.severalEpisodes', { title: cut(name), count })
      : cut(name)
  return `${what} · ${episodesText(locale, episodes)}`
}

function dayHeading(locale: Locale, day: string): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number)
  const text = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(year, month - 1, date, 12))
  return `${text.slice(0, 1).toLocaleUpperCase(locale)}${text.slice(1)}`
}

function titleOf(locale: Locale, kind: ReleaseKind, groups: readonly ReleaseGroup[]): string {
  const names = new Map(groups.map(({ title, name }) => [title.followId, cut(name)]))
  const what =
    names.size <= NAMED_TITLES_MAX
      ? new Intl.ListFormat(locale).format(names.values())
      : notifyCountText(locale, 'release.count', groups.length)
  return notifyText(locale, `release.${kind}.title`, { what })
}

/** The message about `groups`, at least one of them; the week names the day over its releases. */
export function releaseWords(
  locale: Locale,
  kind: ReleaseKind,
  groups: readonly ReleaseGroup[],
): ReleaseWords {
  const shown = groups.slice(0, RELEASE_LINES_MAX)
  const lines = shown.flatMap((group, at) => {
    const newDay = kind === 'week' && group.day !== shown[at - 1]?.day
    return [...(newDay ? [dayHeading(locale, group.day)] : []), lineOf(locale, group)]
  })
  const left = groups.length - shown.length
  const more = left > 0 ? [notifyText(locale, 'release.more', { count: left })] : []
  return { title: titleOf(locale, kind, groups), body: [...lines, ...more].join('\n') }
}
