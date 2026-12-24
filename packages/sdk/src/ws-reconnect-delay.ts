/** Reconnect attempts made at the quick pace before the backoff takes over. */
const QUICK_ATTEMPTS = 5
/** A quick wait, as a share of the initial delay: 0.9 s of the default 2 s. */
const QUICK_SHARE = 0.45
/** A socket that closed sooner than this says the hub is not really back. */
const SHORT_LIVED_MS = 10_000

/**
 * How long the socket client waits before reconnect attempt `attemptIndex`
 * (0-based). tRPC starts again from 0 after each socket that opened, however
 * briefly; `ReconnectPace` corrects that.
 *
 * The first attempts are close together because a command waits only 5 s for
 * the socket (D1248): with the default delay they fall at 0.9, 1.8, 2.7, 3.6
 * and 4.5 s, so a hub back within about 4 s still receives it. After them the
 * wait doubles from twice the initial delay up to the maximum (4, 8, 16, 30 s).
 */
export function wsReconnectDelayMs(
  attemptIndex: number,
  initialDelayMs: number,
  maxDelayMs: number,
): number {
  const planned =
    attemptIndex < QUICK_ATTEMPTS
      ? initialDelayMs * QUICK_SHARE
      : initialDelayMs * 2 ** (attemptIndex - QUICK_ATTEMPTS + 1)
  return Math.min(planned, maxDelayMs)
}

/**
 * The reconnect waits of ONE socket client. A hub that accepts a socket and then
 * closes it would be asked at the quick pace for ever, because each open starts
 * the count again. So each short-lived socket in a row counts as one more failed
 * attempt, until a socket lives.
 */
export class ReconnectPace {
  private openedAt: number | null = null
  private shortLived = 0

  constructor(
    private readonly initialDelayMs: number,
    private readonly maxDelayMs: number,
  ) {}

  opened(): void {
    this.openedAt = Date.now()
  }

  /** Also called for an attempt that never opened, which counts for nothing here. */
  closed(): void {
    if (this.openedAt === null) return
    const livedMs = Date.now() - this.openedAt
    this.openedAt = null
    this.shortLived = livedMs < SHORT_LIVED_MS ? this.shortLived + 1 : 0
  }

  delayMs(attemptIndex: number): number {
    return wsReconnectDelayMs(attemptIndex + this.shortLived, this.initialDelayMs, this.maxDelayMs)
  }
}
