/**
 * media-progress — the pure rules of playback state: when a position is worth
 * writing, where a resume starts, when an item counts as finished and which
 * episode comes after another.
 *
 * Progress is written by RPC (`setProgress`, last writer wins on the CLIENT
 * clock), never by an event: a lost write would rewind a person's episode.
 * The player calls {@link shouldWriteProgress} on every tick and writes only
 * when it says so; pause, exit and end always write.
 *
 * Pure — no React, no I/O.
 */
import { PROGRESS_WRITE_INTERVAL_MS } from '../progress-cadence.js'
import type { MediaContinueEntry, MediaItemSummary, MediaProgress } from './media-model.js'

/** At most one progress write per this long while playing; the hub reads the same number. */
export { PROGRESS_WRITE_INTERVAL_MS } from '../progress-cadence.js'
/** A position that moved less than this since the last write is not worth one. */
export const PROGRESS_MIN_MOVE_MS = 1_000
/** From this fraction of the duration an item is watched (the hub applies the same 90 %). */
export const WATCHED_FRACTION = 0.9
/** A position before this is "not started": a resume starts from the top. */
export const RESUME_MIN_MS = 5_000
/** A resume starts this much before the saved position, so the scene is not cut mid-sentence. */
export const RESUME_REWIND_MS = 3_000
/** The step of the skip buttons. */
export const SEEK_STEP_MS = 10_000

export interface ProgressWriteInput {
  /** Wall clock of the last write; `null` when nothing was written yet. */
  readonly lastWriteAt: number | null
  /** Position of the last write. */
  readonly lastPositionMs: number
  readonly now: number
  readonly positionMs: number
  /** Pause, exit or end: write regardless of the interval. */
  readonly force: boolean
}

export function shouldWriteProgress(input: ProgressWriteInput): boolean {
  if (input.positionMs < 0) return false
  const moved = Math.abs(input.positionMs - input.lastPositionMs)
  if (input.force)
    return input.lastWriteAt === null || moved >= PROGRESS_MIN_MOVE_MS || input.positionMs === 0
  if (input.lastWriteAt === null) return input.positionMs >= RESUME_MIN_MS
  return (
    input.now - input.lastWriteAt >= PROGRESS_WRITE_INTERVAL_MS && moved >= PROGRESS_MIN_MOVE_MS
  )
}

/** True from 90 % of a known duration. */
export function isFinished(positionMs: number, durationMs: number): boolean {
  return durationMs > 0 && positionMs / durationMs >= WATCHED_FRACTION
}

/**
 * Where playback starts: the saved position less a short rewind, or the top
 * when there is no progress, it is finished/watched, or it never got going.
 */
export function resumePositionMs(
  progress: MediaProgress | null,
  durationMs: number | null,
): number {
  if (progress === null || progress.watched) return 0
  const duration = durationMs ?? progress.durationMs
  if (progress.positionMs < RESUME_MIN_MS) return 0
  if (isFinished(progress.positionMs, duration)) return 0
  return Math.max(0, progress.positionMs - RESUME_REWIND_MS)
}

/**
 * Where the player starts: the asked position when there is one (`0` = the person chose to start
 * over), else the saved one. `null` while the hub has not said where the title was left
 * (`saved === undefined`): that is not the start, and nothing may be played or written from it.
 */
export function startPositionMs(
  askedMs: number | null,
  saved: MediaProgress | null | undefined,
  durationMs: number | null,
): number | null {
  if (askedMs !== null) return askedMs
  return saved === undefined ? null : resumePositionMs(saved, durationMs)
}

/** Watched fraction in 0..1 for a progress bar; 0 with no progress, 1 when watched. */
export function progressFraction(
  progress: MediaProgress | null,
  durationMs: number | null,
): number {
  if (progress === null) return 0
  if (progress.watched) return 1
  const duration = durationMs ?? progress.durationMs
  if (duration <= 0) return 0
  return Math.min(1, Math.max(0, progress.positionMs / duration))
}

/** Time left, never negative. */
export function remainingMs(progress: MediaProgress, durationMs: number | null): number {
  const duration = durationMs ?? progress.durationMs
  return Math.max(0, duration - progress.positionMs)
}

/** Clamp a seek target into the file. */
export function seekTarget(positionMs: number, deltaMs: number, durationMs: number): number {
  const next = positionMs + deltaMs
  if (durationMs > 0) return Math.min(Math.max(0, next), durationMs)
  return Math.max(0, next)
}

const byEpisode = (a: MediaItemSummary, b: MediaItemSummary): number =>
  (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0)

/**
 * The episode after `current`: the first playable one with a higher number in
 * its own season, else the first playable one of the following season. `null`
 * at the end of the series. Lists need not be sorted.
 */
export function selectNextEpisode(
  current: Pick<MediaItemSummary, 'id' | 'episodeNumber'>,
  sameSeason: readonly MediaItemSummary[],
  nextSeason: readonly MediaItemSummary[],
): MediaItemSummary | null {
  const here = current.episodeNumber ?? 0
  const later = [...sameSeason]
    .filter((e) => e.id !== current.id && e.playable && (e.episodeNumber ?? 0) > here)
    .sort(byEpisode)
  if (later[0] !== undefined) return later[0]
  const first = [...nextSeason].filter((e) => e.playable).sort(byEpisode)
  return first[0] ?? null
}

/**
 * The episode to open from a series page: the one in progress, else the first
 * not watched after the last watched one, else the first. Returns the episode
 * and whether it resumes.
 */
export function selectPlayEntry(
  episodes: readonly MediaItemSummary[],
): { readonly item: MediaItemSummary; readonly resume: boolean } | null {
  const playable = [...episodes].filter((e) => e.playable).sort(byEpisode)
  if (playable.length === 0) return null
  const started = playable.find(
    (e) => e.progress !== null && !e.progress.watched && e.progress.positionMs >= RESUME_MIN_MS,
  )
  if (started !== undefined) return { item: started, resume: true }
  const firstUnwatched = playable.find((e) => e.progress === null || !e.progress.watched)
  return { item: firstUnwatched ?? playable[0]!, resume: false }
}

/** `1h 28m`, `16m`, `45s` — a compact length, the same in every language. */
export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m`
  return `${totalSec}s`
}

/** `26:05` or `1:02:05` — the player's clock. */
export function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  const ss = String(s).padStart(2, '0')
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`
  return `${m}:${ss}`
}

/**
 * The main button of a movie page: resume at the saved position (the one the
 * player starts from), else play from the top.
 */
export function movieEntry(
  progress: MediaProgress | null,
  durationMs: number | null,
): { readonly resume: boolean; readonly positionMs: number } {
  const positionMs = resumePositionMs(progress, durationMs)
  return { resume: positionMs > 0, positionMs }
}

/** `S05E21`. */
export function episodeCode(
  item: Pick<MediaItemSummary, 'seasonNumber' | 'episodeNumber'>,
): string {
  const s = String(item.seasonNumber ?? 0).padStart(2, '0')
  const e = String(item.episodeNumber ?? 0).padStart(2, '0')
  return `S${s}E${e}`
}

/** What a Continue card shows: the next episode of a finished one, or the bar of one in progress. */
export type ContinueCard =
  | { readonly kind: 'upNext' }
  | {
      readonly kind: 'resume'
      readonly fraction: number
      readonly remainingMs: number
    }

export function continueCard(entry: MediaContinueEntry): ContinueCard {
  if (entry.upNext) return { kind: 'upNext' }
  return {
    kind: 'resume',
    fraction: progressFraction(entry.progress, entry.item.durationMs),
    remainingMs: remainingMs(entry.progress, entry.item.durationMs),
  }
}

/** A write as the hub wants it: the caller's clock decides which writer wins. */
export function stampedWrite<T extends object>(
  input: T,
  now: number,
): T & { readonly updatedAt: number } {
  return { ...input, updatedAt: now }
}

export interface PlayerTitles {
  readonly title: string
  readonly subtitle: string
}

/** The two lines over the picture: the series and its episode, or the title and its year. */
export function playerTitles(
  detail: Pick<
    MediaItemSummary,
    'kind' | 'title' | 'year' | 'seasonNumber' | 'episodeNumber'
  > | null,
  seriesTitle: string | null,
): PlayerTitles {
  if (detail === null) return { title: '', subtitle: '' }
  if (detail.kind !== 'episode')
    return { title: detail.title, subtitle: detail.year?.toString() ?? '' }
  return {
    title: seriesTitle ?? detail.title,
    subtitle: `${episodeCode(detail)} · ${detail.title}`,
  }
}
