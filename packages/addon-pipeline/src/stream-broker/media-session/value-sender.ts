import { encodeMediaMessage, MEDIA_HEADER_BYTES, type StreamValues } from '@dominevo/types'
import { VALUES_SEND_EVERY_MS, VALUES_SEND_MAX_BYTES } from './limits.js'
import type { NextNumber, Outgoing } from './scheduler.js'
import type { SessionClock } from './session-clock.js'
import type { ServedValueKind } from './value-access.js'
import { packValues } from './value-shapes.js'

/** Where the values of a stream leave: behind its sound and its pictures. */
export interface ValueLane {
  value(item: Outgoing): void
}

export interface ValueSenderContext {
  readonly stream: number
  readonly clock: SessionClock
  readonly lane: ValueLane
}

/** The newest state of one kind that has not left yet. */
interface Waiting {
  readonly timeMs: number
  readonly values: StreamValues
  /** Counts up with every state: the kind that waits longest leaves first. */
  readonly order: number
}

/**
 * Sends the values of one stream (D1354). One message is in flight at a time, and the next one is
 * offered {@link VALUES_SEND_EVERY_MS} after the last one left at the earliest. Each kind has one
 * slot, in which the newest state replaces the one that waits.
 *
 * What a message says is decided when it is about to leave, not when it is offered: a value that
 * came while the pictures were leaving is the one that is sent. A message has one time, so kinds
 * share it only when they were placed at the same one; the others follow in turn.
 */
export class ValueSender {
  private readonly slots = new Map<ServedValueKind, Waiting>()
  private run = 0
  private order = 0
  private inFlight = false
  /** The message that just left said something. */
  private said = false
  private leftAt: number | null = null
  private cancelWait: (() => void) | null = null
  private closed = false

  constructor(private readonly context: ValueSenderContext) {}

  /** A run begins: what waits was placed on the one before. */
  begin(run: number): void {
    this.run = run
    this.slots.clear()
  }

  /** @param timeMs on the timeline of the stream, a whole number that is not negative. */
  put(kind: ServedValueKind, timeMs: number, values: StreamValues): void {
    if (this.closed) return
    this.order += 1
    this.slots.set(kind, { timeMs, values, order: this.order })
    this.offer()
  }

  /** What waits of any other kind will not leave. */
  keep(kinds: readonly ServedValueKind[]): void {
    for (const kind of [...this.slots.keys()]) {
      if (!kinds.includes(kind)) this.slots.delete(kind)
    }
  }

  close(): void {
    this.closed = true
    this.slots.clear()
    this.cancelWait?.()
    this.cancelWait = null
  }

  private offer(): void {
    if (this.closed || this.inFlight || this.slots.size === 0 || this.cancelWait !== null) return
    const { clock, lane } = this.context
    const waitMs = this.leftAt === null ? 0 : VALUES_SEND_EVERY_MS - (clock.now() - this.leftAt)
    if (waitMs > 0) {
      this.cancelWait = clock.after(waitMs, () => {
        this.cancelWait = null
        this.offer()
      })
      return
    }
    this.inFlight = true
    lane.value({
      bytes: MEDIA_HEADER_BYTES + VALUES_SEND_MAX_BYTES,
      encode: (next) => this.leave(next),
      sent: () => this.left(),
    })
  }

  /** The kind that waits longest, and every other one of its time. Empty: there is nothing to say. */
  private leave(next: NextNumber): readonly Uint8Array[] {
    this.said = false
    const [first] = [...this.slots.values()].sort((one, other) => one.order - other.order)
    if (this.closed || first === undefined) return []
    const { timeMs } = first
    let values: StreamValues = {}
    for (const [kind, waiting] of [...this.slots]) {
      if (waiting.timeMs !== timeMs) continue
      this.slots.delete(kind)
      values = { ...values, ...waiting.values }
    }
    const payload = packValues(values)
    if (payload === null) return []
    this.said = true
    const { stream } = this.context
    const header = { kind: 'values', stream, seq: next(), timeMs, epoch: 0, run: this.run } as const
    return [encodeMediaMessage(header, payload)]
  }

  private left(): void {
    this.inFlight = false
    if (this.said) this.leftAt = this.context.clock.now()
    this.offer()
  }
}
