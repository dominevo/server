/**
 * media-next-episode — when the player offers the next episode, how long the
 * countdown reads, and the "Still watching?" counter that stops a chain of
 * autoplayed episodes. The next episode itself is resolved by
 * `selectNextEpisode` (media-progress) behind `useNextEpisode`.
 */

/** Without a credits marker the next card appears this long before the end. */
export const NEXT_CARD_LEAD_MS = 30_000
/** The countdown reads from this many seconds before the end. */
export const NEXT_COUNTDOWN_SECONDS = 10

/** With a credits marker, the autoplay countdown starts this long after the card appeared. */
export const CREDITS_COUNTDOWN_DELAY_MS = 10_000

export interface CreditsMarker {
  readonly startSec: number
}

export interface IntroMarker {
  readonly startSec: number
  readonly endSec: number
}

/**
 * The single trigger of the next card: true from the credits marker when the
 * item has one, else from the fixed lead before the end.
 */
export function creditsStarted(
  positionMs: number,
  durationMs: number,
  credits: CreditsMarker | null = null,
): boolean {
  if (credits !== null) return positionMs >= credits.startSec * 1000
  return durationMs > NEXT_CARD_LEAD_MS && positionMs >= durationMs - NEXT_CARD_LEAD_MS
}

/** True while the position is inside [startSec, endSec) of the intro. */
export function introSkipVisible(positionMs: number, intro: IntroMarker | null): boolean {
  if (intro === null) return false
  return positionMs >= intro.startSec * 1000 && positionMs < intro.endSec * 1000
}

export type IntroSkipMode = 'off' | 'button' | 'auto'
export const INTRO_SKIP_MODES: readonly IntroSkipMode[] = ['off', 'button', 'auto']
export const DEFAULT_INTRO_SKIP: IntroSkipMode = 'button'

export interface IntroActionInput {
  readonly mode: IntroSkipMode
  readonly positionMs: number
  readonly intro: IntroMarker | null
  /** This playback already jumped over the intro by itself. */
  readonly autoSkipped: boolean
}

/**
 * What the player does inside the intro marker: nothing, the "Skip intro" button, or the jump.
 * Automatic jumps once: going back into the intro afterwards shows the button.
 */
export function introAction({
  mode,
  positionMs,
  intro,
  autoSkipped,
}: IntroActionInput): 'none' | 'button' | 'skip' {
  if (mode === 'off' || !introSkipVisible(positionMs, intro)) return 'none'
  return mode === 'auto' && !autoSkipped ? 'skip' : 'button'
}

export interface CreditsSkipInput {
  readonly positionMs: number
  readonly credits: CreditsMarker | null
  /** A next episode shows its own card in the credits. */
  readonly hasNext: boolean
  readonly ended: boolean
}

/** "Skip credits": from the credits marker of an item no next episode follows (a film). */
export function creditsSkipVisible({
  positionMs,
  credits,
  hasNext,
  ended,
}: CreditsSkipInput): boolean {
  if (credits === null || hasNext || ended) return false
  return positionMs >= credits.startSec * 1000
}

export interface NextCardInput {
  readonly positionMs: number
  readonly durationMs: number
  readonly ended: boolean
  readonly hasNext: boolean
  /** The person closed the card for this episode. */
  readonly dismissed: boolean
  readonly credits?: CreditsMarker | null
}

export function nextCardVisible({
  positionMs,
  durationMs,
  ended,
  hasNext,
  dismissed,
  credits = null,
}: NextCardInput): boolean {
  if (!hasNext || dismissed) return false
  return ended || creditsStarted(positionMs, durationMs, credits)
}

/**
 * Whole seconds to the automatic start, else `null`. Without a credits marker
 * it counts the last 10 s of the file; with one, 10 s starting
 * CREDITS_COUNTDOWN_DELAY_MS after the card appeared.
 */
export function countdownSeconds(
  positionMs: number,
  durationMs: number,
  credits: CreditsMarker | null = null,
): number | null {
  if (credits !== null) {
    const startsAt = credits.startSec * 1000 + CREDITS_COUNTDOWN_DELAY_MS
    if (positionMs < startsAt) return null
    const left = Math.max(0, startsAt + NEXT_COUNTDOWN_SECONDS * 1000 - positionMs)
    return Math.ceil(left / 1000)
  }
  if (durationMs <= 0) return null
  const left = Math.max(0, durationMs - positionMs)
  if (left > NEXT_COUNTDOWN_SECONDS * 1000) return null
  return Math.ceil(left / 1000)
}

/** With a credits marker the countdown, not the end of the file, starts the next episode. */
export function autoplayDue(
  positionMs: number,
  durationMs: number,
  credits: CreditsMarker | null,
): boolean {
  return credits !== null && countdownSeconds(positionMs, durationMs, credits) === 0
}

/** The choices of "ask after N autoplayed episodes". */
export const STILL_WATCHING_OPTIONS: readonly number[] = [2, 3, 4]
export const DEFAULT_STILL_WATCHING_AFTER = 3

export interface StillWatchingInput {
  readonly enabled: boolean
  readonly after: number
  /** Episodes that started by themselves since the last touch. */
  readonly autoplayed: number
}

export function shouldAskStillWatching({
  enabled,
  after,
  autoplayed,
}: StillWatchingInput): boolean {
  return enabled && autoplayed >= after
}

// The player is keyed by item, so a hand-off to the next episode is a new mount:
// the streak lives here, in memory, and dies with the app.
let streak = 0
let handoff = false

/** The player is about to replace itself with the next episode on its own. */
export function noteAutoplayHandoff(): void {
  handoff = true
}

/** A player mounted: returns how many episodes in a row started by themselves, this one included. */
export function enterPlayer(): number {
  streak = handoff ? streak + 1 : 0
  handoff = false
  return streak
}

/** The person touched the player or answered the prompt. */
export function resetStreak(): void {
  streak = 0
  handoff = false
}
