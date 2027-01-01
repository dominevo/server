/**
 * The carrier of a test whose two ends are in this process (planning#1792): what the session hands
 * over is with the test's page a moment later, in order, and confirmed then. It stands where a
 * socket stands, so the session and the shaped line in front of it work as on one.
 */
import type { MediaCarrier } from '../media-session/index.js'
import type { SessionClock } from '../media-session/session-clock.js'

const sizeOf = (message: string | Uint8Array): number =>
  typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength

export class LoopCarrier implements MediaCarrier {
  readonly kind = 'web-socket'
  /** What the page of the test hears. */
  onArrived: (message: string | Uint8Array) => void = () => {}
  /** Bytes of everything that arrived, as a running total. */
  onConfirmed: (total: number) => void = () => {}
  /** The session closed it: nothing arrives any more. */
  onClosed: () => void = () => {}
  private waiting: readonly (string | Uint8Array)[] = []
  private cancel: (() => void) | null = null
  private total = 0
  private isClosed = false

  constructor(private readonly clock: Pick<SessionClock, 'after'>) {}

  get isOpen(): boolean {
    return !this.isClosed
  }

  send(message: string | Uint8Array): void {
    if (this.isClosed) return
    this.waiting = [...this.waiting, message]
    // One turn for all that is handed over in this one: the session is never called from inside itself.
    this.cancel ??= this.clock.after(0, () => this.delivers())
  }

  close(): void {
    if (this.isClosed) return
    this.isClosed = true
    this.cancel?.()
    this.cancel = null
    this.waiting = []
    this.onClosed()
  }

  private delivers(): void {
    this.cancel = null
    const arrived = this.waiting
    this.waiting = []
    for (const message of arrived) {
      if (this.isClosed) return
      this.total += sizeOf(message)
      this.onArrived(message)
    }
    if (!this.isClosed) this.onConfirmed(this.total)
  }
}
