/**
 * Per-Echo admission. A burst is dropped here, not queued: a queue would be
 * minutes of speech long after the event.
 */
import { SPEAK_COLLAPSE_MS, SPEAK_MIN_GAP_MS, SPEAK_UNKNOWN_HOLD_MS } from './constants.js'

export type SpeechAdmission = 'admit' | 'collapsed' | 'rate_limited'

export interface EchoSpeechMemory {
  readonly lastSpokenAt: number
  readonly lastText: string
  /** After an outcome-unknown call: the same text stays collapsed until then. */
  readonly holdUntil?: number
}

export interface SpeechLedger {
  readonly byEcho: Readonly<Record<string, EchoSpeechMemory>>
}

export interface SpeechAdmitResult {
  readonly decision: SpeechAdmission
  readonly ledger: SpeechLedger
}

export function emptySpeechLedger(): SpeechLedger {
  return { byEcho: {} }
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
  const previous = ledger.byEcho[echoId]
  if (
    previous !== undefined &&
    previous.lastText === text &&
    (now - previous.lastSpokenAt < SPEAK_COLLAPSE_MS || now < (previous.holdUntil ?? 0))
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
    },
  }
}

/**
 * The call for this text left and was cut without an answer: Amazon may have spoken it. The same
 * text to the same Echo stays collapsed for a long while, so a later retry never says it twice.
 */
export function holdSpeech(
  ledger: SpeechLedger,
  echoId: string,
  text: string,
  now: number,
): SpeechLedger {
  const previous = ledger.byEcho[echoId]
  if (previous === undefined || previous.lastText !== text) return ledger
  return {
    byEcho: { ...ledger.byEcho, [echoId]: { ...previous, holdUntil: now + SPEAK_UNKNOWN_HOLD_MS } },
  }
}

/** The call for this text was never sent: forget the admission, so a retry may speak it. */
export function releaseSpeech(ledger: SpeechLedger, echoId: string, text: string): SpeechLedger {
  const previous = ledger.byEcho[echoId]
  if (previous === undefined || previous.lastText !== text) return ledger
  const { [echoId]: _released, ...rest } = ledger.byEcho
  return { byEcho: rest }
}
