/**
 * The runner's journal of how each session's cold start ended (planning#1424).
 *
 * The orchestrator judges a node's video decode from it, so it travels on the
 * `getLocalLoad` census the orchestrator already polls instead of a bus event:
 * an event may be dropped (D8/D11) and a node would then stay in or out of
 * placement wrongly. A poll that is missed loses nothing — entries carry a
 * monotonic `seq` and stay until {@link DECODE_JOURNAL_CAPACITY} newer ones
 * push them out. The runner judges nothing.
 */
import type { DecodeOutcome } from './decode-outcome.js'

/** Entries kept. Sessions end seconds apart at most, and the census polls every few seconds. */
export const DECODE_JOURNAL_CAPACITY = 64

export interface DecodeJournalEntry {
  readonly seq: number
  readonly deviceId: number
  readonly outcome: DecodeOutcome
  readonly backend: string | null
}

export interface DecodeJournalSnapshot {
  readonly headSeq: number
  readonly recent: readonly DecodeJournalEntry[]
}

export class DecodeOutcomeJournal {
  private seq = 0
  private entries: readonly DecodeJournalEntry[] = []

  record(deviceId: number, outcome: DecodeOutcome, backend: string | null): void {
    this.seq += 1
    this.entries = [...this.entries, { seq: this.seq, deviceId, outcome, backend }].slice(
      -DECODE_JOURNAL_CAPACITY,
    )
  }

  snapshot(): DecodeJournalSnapshot {
    return { headSeq: this.seq, recent: this.entries }
  }
}
