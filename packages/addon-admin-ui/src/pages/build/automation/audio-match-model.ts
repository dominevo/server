/**
 * What an audio source matches, as its editor holds it: the labels a camera may
 * hear, the score a heard label must reach, and the level that counts as loud.
 * The rule is "labels OR loud" (`audio-trigger.ts`), so one of the two is needed.
 *
 * The stored shape takes a key's ABSENCE as "not asked": no `labels` key rather
 * than an empty list, no `minScore` without labels, no `loudDbfs` when loud is off.
 */
import {
  AUDIO_TRIGGER_LABELS,
  AUDIO_TRIGGER_LOUD_DBFS_MAX,
  AUDIO_TRIGGER_LOUD_DBFS_MIN,
} from '@dominevo/types'

/** Audio analysis bound and active on a camera: without it nothing is ever heard. */
export const AUDIO_ANALYSIS_CAP = 'audio-analysis'

/** What a new audio source asks for until the operator says otherwise. */
export const DEFAULT_AUDIO_MATCH: AudioMatch = { labels: ['alarm'], minScore: null, loudDbfs: null }

/** The level a freshly switched-on "loud noise" starts at. */
export const DEFAULT_LOUD_DBFS = -20

/** The fields an audio source stores, as the leaf and the linked source both carry them. */
export interface AudioMatchStored {
  readonly labels?: readonly string[] | undefined
  readonly minScore?: number | undefined
  readonly loudDbfs?: number | undefined
}

export interface AudioMatch {
  /** Empty: no label is asked. */
  readonly labels: readonly string[]
  /** Null: any score. Only read while a label is asked. */
  readonly minScore: number | null
  /** Null: loud noise is off. */
  readonly loudDbfs: number | null
}

/** Why a match cannot be saved: it asks for neither a label nor a loud noise. */
export type AudioMatchProblem = 'empty'

export const AUDIO_LABEL_IDS: readonly string[] = AUDIO_TRIGGER_LABELS.map((label) => label.id)

export function audioMatchOf(stored: AudioMatchStored): AudioMatch {
  return {
    labels: stored.labels ?? [],
    minScore: stored.minScore ?? null,
    loudDbfs: stored.loudDbfs ?? null,
  }
}

/** The keys to store: only what is asked. */
export function audioMatchStored(match: AudioMatch): AudioMatchStored {
  const asked = match.labels.length > 0
  return {
    ...(asked ? { labels: [...match.labels] } : {}),
    ...(asked && match.minScore !== null && match.minScore > 0 ? { minScore: match.minScore } : {}),
    ...(match.loudDbfs === null ? {} : { loudDbfs: match.loudDbfs }),
  }
}

export function audioMatchProblem(match: AudioMatch): AudioMatchProblem | null {
  return match.labels.length === 0 && match.loudDbfs === null ? 'empty' : null
}

/** The labels in the order they are offered; a score has no meaning once none is left. */
export function withAudioLabels(match: AudioMatch, labels: readonly string[]): AudioMatch {
  const ordered = [
    ...AUDIO_LABEL_IDS.filter((id) => labels.includes(id)),
    ...labels.filter((id) => !AUDIO_LABEL_IDS.includes(id)),
  ]
  return { ...match, labels: ordered, minScore: ordered.length === 0 ? null : match.minScore }
}

export function withAudioMinScore(match: AudioMatch, minScore: number): AudioMatch {
  return { ...match, minScore: minScore <= 0 ? null : Math.min(1, minScore) }
}

export function withAudioLoud(match: AudioMatch, on: boolean): AudioMatch {
  if (!on) return { ...match, loudDbfs: null }
  return match.loudDbfs === null ? { ...match, loudDbfs: DEFAULT_LOUD_DBFS } : match
}

export function withAudioLoudDbfs(match: AudioMatch, dbfs: number): AudioMatch {
  const clamped = Math.min(AUDIO_TRIGGER_LOUD_DBFS_MAX, Math.max(AUDIO_TRIGGER_LOUD_DBFS_MIN, dbfs))
  return { ...match, loudDbfs: Math.round(clamped) }
}
