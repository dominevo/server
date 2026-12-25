/**
 * media-followed — the page of a followed title, pure: its episodes gathered in seasons, each episode
 * in the library, missing or still to come, and what is said of the title above them.
 *
 * "Missing" is counted as the hub counts it: out today or before, and not in the library. An episode
 * without a date and without a file is left out, as the hub leaves it out: it may never come.
 */
import type { FollowCalendarItem, Followed, FollowEpisode } from '@dominevo/types'
import {
  dated,
  dayKey,
  followedNews,
  isWire,
  text,
  weekdayDate,
  whole,
  type Clock,
  type FollowPill,
  type Phrase,
} from './media-catalogue.js'

export function parseFollowEpisode(raw: unknown): FollowEpisode | null {
  if (!isWire(raw)) return null
  const season = whole(raw.season)
  const episode = whole(raw.episode)
  if (season === null || season < 1 || episode === null) return null
  // without a word on the file it is not known whether it is missing
  if (typeof raw.hasFile !== 'boolean') return null
  return {
    season,
    episode,
    absolute: whole(raw.absolute),
    title: text(raw.title),
    airDate: text(raw.airDate),
    hasFile: raw.hasFile,
  }
}

export type EpisodeState = 'held' | 'missing' | 'coming'

/** Of an episode that is listed: one without a file has a date. */
export function episodeState(episode: FollowEpisode, now: number): EpisodeState {
  if (episode.hasFile) return 'held'
  return episode.airDate !== null && episode.airDate <= dayKey(now) ? 'missing' : 'coming'
}

export interface EpisodeCounts {
  readonly held: number
  readonly missing: number
  readonly coming: number
}

export interface FollowedSeason extends EpisodeCounts {
  readonly season: number
  readonly episodes: readonly FollowEpisode[]
}

export interface FollowedEpisodes extends EpisodeCounts {
  /** The followed seasons, the newest first. */
  readonly seasons: readonly FollowedSeason[]
  /** The first and last of the seasons before the one it is followed from; `null` when there are none. */
  readonly before: { readonly from: number; readonly to: number } | null
}

const isListed = (episode: FollowEpisode): boolean => episode.hasFile || episode.airDate !== null

const byNumber = (a: FollowEpisode, b: FollowEpisode): number => a.episode - b.episode

export function followedEpisodes(
  all: readonly FollowEpisode[],
  fromSeason: number,
  now: number,
): FollowedEpisodes {
  const episodes = all.filter(isListed)
  const numbers = [...new Set(episodes.map((episode) => episode.season))].sort((a, b) => b - a)
  const seasons = numbers
    .filter((season) => season >= fromSeason)
    .map((season): FollowedSeason => {
      const own = episodes.filter((episode) => episode.season === season).sort(byNumber)
      const count = (state: EpisodeState): number =>
        own.filter((episode) => episodeState(episode, now) === state).length
      return {
        season,
        episodes: own,
        held: count('held'),
        missing: count('missing'),
        coming: count('coming'),
      }
    })
  const earlier = numbers.filter((season) => season < fromSeason)
  const [last] = earlier
  const first = earlier.at(-1)
  const total = (key: keyof EpisodeCounts): number =>
    seasons.reduce((sum, season) => sum + season[key], 0)
  return {
    seasons,
    before: first === undefined || last === undefined ? null : { from: first, to: last },
    held: total('held'),
    missing: total('missing'),
    coming: total('coming'),
  }
}

/** With the room for it, this many seasons open by themselves: a series just followed may lack them all. */
export const ROOMY_OPEN_SEASONS = 3

/** The seasons that open by themselves: the newest that lacks something, or with the room for it the newest few. */
export function openSeasons(seasons: readonly FollowedSeason[], roomy: boolean): readonly number[] {
  const lacking = seasons.filter((season) => season.missing > 0).map((season) => season.season)
  return lacking.slice(0, roomy ? ROOMY_OPEN_SEASONS : 1)
}

export function seasonPill({ held, missing, coming }: EpisodeCounts): FollowPill {
  if (missing > 0)
    return { tone: 'degraded', key: 'media.catalogue.missingCount', values: { count: missing } }
  if (coming === 0) return { tone: 'online', key: 'media.catalogue.complete' }
  return held === 0
    ? { tone: 'unknown', key: 'media.catalogue.notOut' }
    : { tone: 'online', key: 'media.catalogue.upToDate' }
}

const EPISODE_PILL: Readonly<Record<EpisodeState, FollowPill>> = {
  held: { tone: 'online', key: 'media.catalogue.inLibrary' },
  missing: { tone: 'degraded', key: 'media.catalogue.missing' },
  coming: { tone: 'unknown', key: 'media.catalogue.upcoming' },
}

export function episodePill(episode: FollowEpisode, now: number): FollowPill {
  return EPISODE_PILL[episodeState(episode, now)]
}

/** When an episode came out, or comes out. */
export function episodeLine(episode: FollowEpisode, clock: Clock): Phrase {
  const { airDate } = episode
  if (airDate === null) return { key: 'media.catalogue.noDate' }
  return airDate > dayKey(clock.now)
    ? { key: 'media.catalogue.outOnDay', values: { date: weekdayDate(airDate, clock) } }
    : dated(airDate, clock, 'media.catalogue.outToday', 'media.catalogue.outSince')
}

/** What it is: its kind, its year, how many seasons it has. */
export function followedFacts(entry: Followed): readonly Phrase[] {
  const seasons = entry.kind === 'series' ? (entry.seasonCount ?? 0) : 0
  return [
    { key: entry.kind === 'series' ? 'media.catalogue.kindSeries' : 'media.catalogue.kindMovie' },
    ...(entry.year === null ? [] : [{ key: 'media.catalogue.year', values: { year: entry.year } }]),
    ...(seasons === 0 ? [] : [{ key: 'media.catalogue.seasons', values: { count: seasons } }]),
  ]
}

/** What there is to know of it now. `calendar` is `null` while it is not known. */
export function followedStatus(
  entry: Followed,
  calendar: readonly FollowCalendarItem[] | null,
  clock: Clock,
): readonly Phrase[] {
  if (entry.kind === 'movie') {
    if (entry.hasFile) return []
    if (entry.catalogRefreshedAt === null) return [{ key: 'media.catalogue.justFollowedMovie' }]
    return entry.releaseDate !== null && entry.releaseDate < dayKey(clock.now)
      ? [dated(entry.releaseDate, clock, 'media.catalogue.outToday', 'media.catalogue.outNotHere')]
      : followedNews(entry, calendar, clock)
  }
  if (entry.catalogRefreshedAt === null) return [{ key: 'media.catalogue.justFollowed' }]
  return [
    entry.fromSeason > 1
      ? { key: 'media.catalogue.followsFrom', values: { season: entry.fromSeason } }
      : { key: 'media.catalogue.followsAll' },
    ...followedNews(entry, calendar, clock),
  ]
}

/** The seasons a series can be followed from: the ones known, and always the one it is followed from. */
export function seasonChoices(entry: Followed): readonly number[] {
  if (entry.kind === 'movie') return []
  const last = Math.max(entry.seasonCount ?? 0, entry.fromSeason)
  return last < 2 ? [] : Array.from({ length: last }, (_, index) => index + 1)
}
