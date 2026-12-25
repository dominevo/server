/**
 * How a rule and an occurrence name a followed title: by the TMDB id of the follow, so the choice
 * survives an unfollow and a new follow, and a library id that changed.
 */
import { hashKey } from '../naming.js'

export type TitleKind = 'series' | 'movie'

const TITLE_KEY = /^(series|movie):\d+$/
const OCCURRENCE_KEY = /^ready:v1:((?:series|movie):\d+):[0-9a-f]{16}$/

export function titleKeyOf(kind: TitleKind, tmdbId: number): string {
  return `${kind}:${String(tmdbId)}`
}

export function isTitleKey(value: string): boolean {
  return TITLE_KEY.test(value)
}

/** Names the title and exactly what arrived, never the rule: two rules on one target send once. */
export function occurrenceKeyOf(titleKey: string, parts: readonly string[]): string {
  return `ready:v1:${titleKey}:${hashKey([...new Set(parts)].toSorted().join('\n'))}`
}

/**
 * What of a title a file is, whichever file or source holds it: a better file of the same episode is
 * the same part.
 */
export const MOVIE_PART = 'movie'
export function episodePart(season: number, episode: number): string {
  return `${String(season)}x${String(episode)}`
}

/** The title an occurrence key names, or `null` when it is not one of ours. */
export function titleOfOccurrence(occurrenceKey: string): string | null {
  return OCCURRENCE_KEY.exec(occurrenceKey)?.[1] ?? null
}
