import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'

/** Playback activity (a progress write, a file stream open) keeps the backlog parked this long. */
export const PLAYBACK_IDLE_MS = 2 * 60_000
export const DEFAULT_WINDOW_START = '01:00'
export const DEFAULT_WINDOW_END = '07:00'

const ClockTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

/** The four analysis settings, as the cluster settings store them (strings; empty = unset). */
export interface AnalysisSettings {
  readonly analysisWindowStart: string
  readonly analysisWindowEnd: string
  readonly analysisPauseStart: string
  readonly analysisPauseEnd: string
}

export type BacklogClosedReason = 'outside-window' | 'pause-window' | 'playing'
export type BacklogVerdict =
  | { readonly open: true }
  | { readonly open: false; readonly reason: BacklogClosedReason }

export interface AnalysisGateDeps {
  readonly now: () => number
  readonly settings: () => AnalysisSettings
  readonly logger: IScopedLogger
}

interface MinuteRange {
  readonly from: number
  readonly to: number
}

function minutesOf(value: string): number {
  const [hours = '0', minutes = '0'] = value.split(':')
  return Number(hours) * 60 + Number(minutes)
}

/** `from == to` covers the whole day; `from > to` wraps midnight. */
function within(range: MinuteRange, minute: number): boolean {
  if (range.from === range.to) return true
  return range.from < range.to
    ? minute >= range.from && minute < range.to
    : minute >= range.from || minute < range.to
}

/**
 * Decides whether BACKLOG analysis may start now: inside the night window, outside the pause window, and
 * nobody playing. Urgent work never asks. Checked between jobs, never aborts one.
 */
export class AnalysisGate {
  private lastPlaybackAt: number | null = null
  private readonly warned = new Set<string>()

  constructor(private readonly deps: AnalysisGateDeps) {}

  /** A client is playing (a progress write, a stream open). */
  notePlayback(): void {
    this.lastPlaybackAt = this.deps.now()
  }

  backlogVerdict(): BacklogVerdict {
    const now = this.deps.now()
    if (this.lastPlaybackAt !== null && now - this.lastPlaybackAt < PLAYBACK_IDLE_MS)
      return { open: false, reason: 'playing' }
    const date = new Date(now)
    const minute = date.getHours() * 60 + date.getMinutes()
    const settings = this.deps.settings()
    const pause = this.pauseRange(settings)
    if (pause !== null && within(pause, minute)) return { open: false, reason: 'pause-window' }
    if (!within(this.windowRange(settings), minute))
      return { open: false, reason: 'outside-window' }
    return { open: true }
  }

  private windowRange(settings: AnalysisSettings): MinuteRange {
    const start = ClockTimeSchema.safeParse(settings.analysisWindowStart)
    const end = ClockTimeSchema.safeParse(settings.analysisWindowEnd)
    if (start.success && end.success)
      return { from: minutesOf(start.data), to: minutesOf(end.data) }
    this.warnOnce(
      `window:${settings.analysisWindowStart}-${settings.analysisWindowEnd}`,
      'analysis window is not HH:MM, the default is used',
      settings.analysisWindowStart,
      settings.analysisWindowEnd,
    )
    return {
      from: minutesOf(DEFAULT_WINDOW_START),
      to: minutesOf(DEFAULT_WINDOW_END),
    }
  }

  /** `null` when unset, partial or invalid: no pause window. */
  private pauseRange(settings: AnalysisSettings): MinuteRange | null {
    const rawStart = settings.analysisPauseStart
    const rawEnd = settings.analysisPauseEnd
    if (rawStart === '' && rawEnd === '') return null
    const start = ClockTimeSchema.safeParse(rawStart)
    const end = ClockTimeSchema.safeParse(rawEnd)
    if (start.success && end.success)
      return { from: minutesOf(start.data), to: minutesOf(end.data) }
    this.warnOnce(
      `pause:${rawStart}-${rawEnd}`,
      'analysis pause window is partial or not HH:MM, no pause window',
      rawStart,
      rawEnd,
    )
    return null
  }

  private warnOnce(key: string, message: string, start: string, end: string): void {
    if (this.warned.has(key)) return
    this.warned.add(key)
    this.deps.logger.warn(message, { meta: { start, end } })
  }
}
