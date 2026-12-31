/**
 * What a view says while it has no picture: nothing of one failure that the next attempt mends, then
 * why, and after a while that this has been going on for long.
 */
import { RetryPace, STEADY_MS } from '../connection'
import type { Failure, FailureReason } from './reasons'

/** One failure, for the log. */
export interface Trouble {
  readonly reason: FailureReason
  readonly detail: string | null
  /** Since the last picture, with this one. */
  readonly failures: number
  readonly againInMs: number
}

export interface TryingAgain {
  readonly state: 'trying-again'
  readonly reason: FailureReason
  /** No picture for so long that the person may want to choose another way. */
  readonly isLong: boolean
}

/** Without a picture for so long, whatever the reason. */
export const LONG_MS = 30_000

/** The next attempt does not mend these. */
const SAID_AT_ONCE: ReadonlySet<FailureReason> = new Set(['busy', 'switched-off'])

export class TroubleLog {
  private readonly pace: RetryPace
  private failures = 0
  /** Without a steady stretch of picture between them: one picture does not mend anything. */
  private inARow = 0
  private last: FailureReason | null = null
  private withoutSince: number | null = null
  private shownSince: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly now: () => number,
    /** Told again when it has been long, without another failure. */
    private readonly say: (state: TryingAgain) => void,
    random?: () => number,
  ) {
    this.pace = new RetryPace(random)
  }

  /** A person waits for a picture from now on. */
  begins(): void {
    this.failures = 0
    this.inARow = 0
    this.last = null
    this.countFrom(this.now())
  }

  shown(): void {
    this.failures = 0
    this.last = null
    this.shownSince ??= this.now()
    this.countFrom(null)
  }

  /** The camera sleeps, or the page is away: nobody has waited for a picture in vain. */
  excused(): void {
    this.last = null
    this.countFrom(null)
  }

  /** The next attempt starts from the shortest pause. */
  startOver(): void {
    this.pace.reset()
  }

  /** @returns the pause before the view tries again by itself. */
  pauseAfter({ leastMs }: Failure): number {
    if (this.shownSince !== null && this.now() - this.shownSince >= STEADY_MS) this.pace.reset()
    return this.pace.next(leastMs)
  }

  failed({ reason, detail }: Failure, againInMs: number): Trouble {
    if (this.shownSince !== null && this.now() - this.shownSince >= STEADY_MS) this.inARow = 0
    this.shownSince = null
    this.failures += 1
    this.inARow += 1
    this.last = reason
    if (this.withoutSince === null) this.countFrom(this.now())
    return { reason, detail, failures: this.failures, againInMs }
  }

  /** `null`: not worth a word yet. */
  get message(): TryingAgain | null {
    const { last: reason, withoutSince } = this
    if (reason === null) return null
    const isLong = withoutSince !== null && this.now() - withoutSince >= LONG_MS
    if (this.inARow < 2 && !SAID_AT_ONCE.has(reason) && !isLong) return null
    return { state: 'trying-again', reason, isLong }
  }

  close(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private countFrom(at: number | null): void {
    this.close()
    this.withoutSince = at
    if (at === null) return
    this.timer = setTimeout(() => {
      const { message } = this
      if (message !== null) this.say(message)
    }, LONG_MS)
  }
}
