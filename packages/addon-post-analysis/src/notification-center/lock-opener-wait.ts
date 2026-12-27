/**
 * THE TEXT WAITS FOR A NAME, NOTHING ELSE DOES (planning#1683).
 *
 * A lock's opening may be explained by a command sent through the hub, and finding out by whom
 * takes up to two seconds. The edge itself reaches the alarm and the rules at once; what waits is
 * the notification a rule already queued, and only its text: the row is in the outbox, held back
 * from the drain until the answer is here, the lookup failed, or {@link LOCK_OPENER_HOLD_MS} went
 * by. A later row of the same lock stays behind it, so "opened" is never told after "locked". The
 * push of a match that reached the armed panel never waits, whatever the alarm did with it.
 *
 * In memory only: after a restart a queued row goes out saying that it is not known by whom.
 */
import type { SensorEvent } from '@dominevo/types'
import type { NcLockCommandBy } from './lock-opener.js'
import type { NcOutboxEntry } from './outbox.js'

/** The longest a row is held, whatever the lookup does (it has its own, shorter, bounds). */
export const LOCK_OPENER_HOLD_MS = 3_000
/** The lock events remembered, over every lock: far more than one hold can span. */
const MAX_EDGES = 256

interface LockEdge {
  readonly lockId: number
  readonly waiting: boolean
  readonly by: NcLockCommandBy | null
}

export class NcLockOpenerWait {
  /** By the record id of the event, oldest first. */
  private readonly edges = new Map<string, LockEdge>()

  /** `onAnswer`: a hold ended; the rows it held can be worded and sent. */
  constructor(private readonly onAnswer: () => void) {}

  /** A lock event on its way to the rules, with the lookup of who opened it when there is one. */
  note(event: SensorEvent, lookup: Promise<NcLockCommandBy | null> | undefined): void {
    if (event.kind !== 'lock') return
    const recordId = String(event.id)
    const lockId = event.sourceDeviceId
    this.edges.set(recordId, { lockId, waiting: lookup !== undefined, by: null })
    for (const oldest of this.edges.keys()) {
      if (this.edges.size <= MAX_EDGES) break
      this.edges.delete(oldest)
    }
    if (lookup === undefined) return
    const settle = (by: NcLockCommandBy | null): void => {
      clearTimeout(bound)
      if (this.edges.get(recordId)?.waiting !== true) return
      this.edges.set(recordId, { lockId, waiting: false, by })
      this.onAnswer()
    }
    const bound = setTimeout(() => settle(null), LOCK_OPENER_HOLD_MS)
    lookup.then(settle, () => settle(null))
  }

  /** The row must not go out yet: its own opening, or an earlier one of that lock, has no answer. */
  holds(entry: NcOutboxEntry): boolean {
    if (entry.recordKind !== 'device-event' || entry.payload.alarmMatch === true) return false
    const own = this.edges.get(entry.recordId)
    if (own === undefined) return false
    for (const [recordId, edge] of this.edges) {
      if (edge.lockId === own.lockId && edge.waiting) return true
      if (recordId === entry.recordId) return false
    }
    return false
  }

  /** The row with who opened the lock, once that is known; the same row otherwise. */
  worded(entry: NcOutboxEntry): NcOutboxEntry {
    const { subject } = entry.payload
    const opener = subject.lockOpener
    if (entry.recordKind !== 'device-event') return entry
    if (opener === undefined || opener.kind === 'slot' || opener.kind === 'named') return entry
    const by = this.edges.get(entry.recordId)?.by ?? null
    if (by === null) return entry
    return { ...entry, payload: { ...entry.payload, subject: { ...subject, lockOpener: by } } }
  }
}
