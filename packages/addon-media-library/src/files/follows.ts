/** What following a title means for its files: whether removed ones would be fetched again. */
import { dayOf } from '../calendar-day.js'
import type { FollowService } from '../follow-service.js'
import type { Selection } from './move.js'
import { episodeKeysOf, type Title } from './title.js'

export type TitleFollows = Pick<FollowService, 'listFollowed' | 'followEpisodes' | 'unfollow'>

export type FollowsOfTitle = { readonly id: string; readonly fromSeason: number } | null

/** The follow of this title, as the follow list has it. */
export async function followOf(follows: TitleFollows, title: Title): Promise<FollowsOfTitle> {
  const listed = await follows.listFollowed()
  const found = listed.find(
    (entry) =>
      (title.kind === 'movie') === (entry.kind === 'movie') &&
      (entry.libraryItemId === title.item.id ||
        (title.item.tmdbId !== null && entry.tmdbId === title.item.tmdbId)),
  )
  if (found === undefined) return null
  return { id: found.id, fromSeason: found.kind === 'series' ? found.fromSeason : 1 }
}

export interface Refetched {
  readonly episodes: readonly { readonly seasonNumber: number; readonly episodeNumber: number }[]
  readonly movie: boolean
}

/** What would be wanted again once the chosen files are gone and nothing else is done. */
export async function refetchedOf(
  follows: TitleFollows,
  follow: FollowsOfTitle,
  title: Title,
  selection: Selection,
  now: number,
): Promise<Refetched> {
  if (follow === null) return { episodes: [], movie: false }
  if (title.kind === 'movie') return { episodes: [], movie: selection.whole }
  const chosen = new Set(selection.videos.map((video) => video.path))
  const kept = new Set(
    title.videos.filter((v) => !chosen.has(v.path)).flatMap((v) => episodeKeysOf(v.file)),
  )
  const leaving = new Set(
    selection.videos.flatMap((v) => episodeKeysOf(v.file)).filter((key) => !kept.has(key)),
  )
  const today = dayOf(now)
  const catalog = await follows.followEpisodes(follow.id)
  return {
    movie: false,
    episodes: catalog
      .filter(
        (row) =>
          row.season >= follow.fromSeason &&
          row.airDate !== null &&
          row.airDate <= today &&
          leaving.has(`${row.season}:${row.episode}`),
      )
      .map((row) => ({ seasonNumber: row.season, episodeNumber: row.episode })),
  }
}
