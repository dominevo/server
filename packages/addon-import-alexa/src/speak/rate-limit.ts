/**
 * Per-Echo admission. A burst is dropped here, not queued: a queue would be
 * minutes of speech long after the event.
 */
import { SPEAK_COLLAPSE_MS, SPEAK_MIN_GAP_MS, SPEAK_UNKNOWN_HOLD_MS } from './constants.js'

export type SpeechAdmission = 'admit' | 'collapsed' | 'held' | 'rate_limited'

export interface EchoSpeechMemory {
  readonly lastSpokenAt: number
  readonly lastText: string
}

/** Per Echo, per text: the instant until which that text is not said again. */
export type SpeechHolds = Readonly<Record<string, Readonly<Record<string, number>>>>

export interface SpeechLedger {
  readonly byEcho: Readonly<Record<string, EchoSpeechMemory>>
  /**
   * After an outcome-unknown call. Kept apart from `byEcho`: that slot holds ONE text and a
   * different admitted text replaces it, which must never lift a hold on another text.
   */
  readonly holds: SpeechHolds
}

export interface SpeechAdmitResult {
  readonly decision: SpeechAdmission
  readonly ledger: SpeechLedger
  /** For `held`: how long the hold still lasts. */
  readonly remainingMs?: number
}

export function emptySpeechLedger(): SpeechLedger {
  return { byEcho: {}, holds: {} }
}

/** The holds that have not expired at `now`; an Echo with none left is dropped. */
function liveHolds(holds: SpeechHolds, now: number): SpeechHolds {
  const kept: Record<string, Record<string, number>> = {}
  for (const [echoId, byText] of Object.entries(holds)) {
    const alive = Object.entries(byText).filter(([, until]) => until > now)
    if (alive.length > 0) kept[echoId] = Object.fromEntries(alive)
  }
  return kept
}

/**
 * Identical text inside the collapse window is one utterance.
 * A different text inside the gap is refused until the gap elapses.
 * Admitted calls replace that Echo's memory; refusals leave it as it was.
 */
export function admitSpeech(
  ledger: SpeechLedger,
  echoId: string,
  text: string,
  now: number,
): SpeechAdmitResult {
  const holdUntil = ledger.holds[echoId]?.[text]
  if (holdUntil !== undefined && now < holdUntil) {
    return { decision: 'held', ledger, remainingMs: holdUntil - now }
  }
  const previous = ledger.byEcho[echoId]
  if (
    previous !== undefined &&
    previous.lastText === text &&
    now - previous.lastSpokenAt < SPEAK_COLLAPSE_MS
  ) {
    return { decision: 'collapsed', ledger }
  }
  if (previous !== undefined && now - previous.lastSpokenAt < SPEAK_MIN_GAP_MS) {
    return { decision: 'rate_limited', ledger }
  }
  return {
    decision: 'admit',
    ledger: {
      byEcho: {
        ...ledger.byEcho,
        [echoId]: { lastSpokenAt: now, lastText: text },
      },
      holds: liveHolds(ledger.holds, now),
    },
  }
}

/**
 * The call for this text left and was cut without an answer: Amazon may have spoken it. The same
 * text to the same Echo is held for a long while, whatever else is admitted meanwhile.
 */
export function holdSpeech(
  ledger: SpeechLedger,
  echoId: string,
  text: string,
  now: number,
): SpeechLedger {
  const live = liveHolds(ledger.holds, now)
  return {
    ...ledger,
    holds: { ...live, [echoId]: { ...live[echoId], [text]: now + SPEAK_UNKNOWN_HOLD_MS } },
  }
}

/** The call for this text was never sent: forget the admission, so a retry may speak it. */
export function releaseSpeech(ledger: SpeechLedger, echoId: string, text: string): SpeechLedger {
  const previous = ledger.byEcho[echoId]
  if (previous === undefined || previous.lastText !== text) return ledger
  const { [echoId]: _released, ...rest } = ledger.byEcho
  return { ...ledger, byEcho: rest }
}
