/**
 * What a release notification says, with no I/O. Several episodes of one series on one day are one
 * release. Only a season and episode numbers are said of an episode: its own name may tell the plot.
 */
import type { Locale } from '@dominevo/types'
import type { FollowRelease, TitleRef } from '../../follow-service.js'
import { runsOf } from '../ready-message.js'
import { notifyCountText, notifyText } from '../texts.js'
import {
  cutTitle,
  dayHeading,
  moreLine,
  namesOrCount,
  RELEASE_LINES_MAX,
  type ReleaseWords,
} from './release-lines.js'

/** The kinds that tell what comes out on the days ahead. */
export type ComingKind = 'tomorrow' | 'week'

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
  /** A movie that day is in cinemas, and not out. */
  readonly isCinema?: boolean
}

function groupOf({ entry, title, libraryItemId }: FollowRelease): ReleaseGroup {
  return entry.kind === 'movie'
    ? {
        day: entry.releaseDate,
        name: entry.title,
        title,
        libraryItemId,
        episodes: [],
        isCinema: entry.release === 'cinema',
      }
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

function episodesText(locale: Locale, episodes: readonly Episode[]): string {
  const seasons = [...new Set(episodes.map(({ season }) => season))]
  const [season] = seasons
  if (season === undefined) return notifyText(locale, 'release.movie')
  if (seasons.length > 1) return notifyText(locale, 'seasons', { seasons: runsOf(seasons) })
  const numbers = episodes.map(({ episode }) => episode)
  const named = notifyCountText(locale, 'episodes', numbers.length, { episodes: runsOf(numbers) })
  return `${notifyText(locale, 'season', { season })} · ${named}`
}

/**
 * "Title · Season 2 · episode 4", "Title, 2 episodes · Season 2 · episodes 4–5", "Title · Movie",
 * "Title · Movie, in cinemas".
 */
export function releaseLine(locale: Locale, { name, episodes, isCinema }: ReleaseGroup): string {
  if (isCinema === true) return `${cutTitle(name)} · ${notifyText(locale, 'release.cinema')}`
  const count = episodes.length
  const what =
    count > 1
      ? notifyText(locale, 'release.severalEpisodes', { title: cutTitle(name), count })
      : cutTitle(name)
  return `${what} · ${episodesText(locale, episodes)}`
}

function titleOf(
  locale: Locale,
  kind: ComingKind,
  groups: readonly ReleaseGroup[],
  today: string,
): string {
  const names = new Map(groups.map(({ title, name }) => [title.followId, name]))
  const what = namesOrCount(locale, names.values(), 'release.count', groups.length)
  const day = groups[0]?.day ?? today
  return notifyText(locale, `release.${kind}.title`, {
    what,
    day: dayHeading(locale, day, today),
  })
}

/**
 * The message about `groups`, at least one of them, read on `today`; the week names the day over its
 * releases, the day before says it in its title.
 */
export function releaseWords(
  locale: Locale,
  kind: ComingKind,
  groups: readonly ReleaseGroup[],
  today: string,
): ReleaseWords {
  const shown = groups.slice(0, RELEASE_LINES_MAX)
  const lines = shown.flatMap((group, at) => {
    const newDay = kind === 'week' && group.day !== shown[at - 1]?.day
    return [...(newDay ? [dayHeading(locale, group.day, today)] : []), releaseLine(locale, group)]
  })
  const more = moreLine(locale, groups.length - shown.length)
  return { title: titleOf(locale, kind, groups, today), body: [...lines, ...more].join('\n') }
}
