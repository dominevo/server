/**
 * How a rule and an occurrence name a followed title: by the TMDB id of the follow, so the choice
 * survives an unfollow and a new follow, and a library id that changed.
 */
export type TitleKind = 'series' | 'movie'

const TITLE_KEY = /^(series|movie):\d+$/
const OCCURRENCE_KEY = /^ready:v1:([0-9a-f-]{36})$/

export function titleKeyOf(kind: TitleKind, tmdbId: number): string {
  return `${kind}:${String(tmdbId)}`
}

export function isTitleKey(value: string): boolean {
  return TITLE_KEY.test(value)
}

/**
 * The key the notification centre knows an occurrence by: its random row id, given when its first
 * file is written down. The centre logs keys, and a TMDB id, or any hash of one, names the title.
 */
export function occurrenceKeyOf(occurrenceId: string): string {
  return `ready:v1:${occurrenceId}`
}

/**
 * What of a title a file is, whichever file or source holds it: a better file of the same episode is
 * the same part.
 */
export const MOVIE_PART = 'movie'
export function episodePart(season: number, episode: number): string {
  return `${String(season)}x${String(episode)}`
}

/** The occurrence a key names, or `null` when it is not one of ours. */
export function occurrenceOfKey(occurrenceKey: string): string | null {
  return OCCURRENCE_KEY.exec(occurrenceKey)?.[1] ?? null
}
