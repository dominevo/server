/** Reconnect attempts made at the quick pace before the backoff takes over. */
const QUICK_ATTEMPTS = 5
/** A quick wait, as a share of the initial delay: 0.9 s of the default 2 s. */
const QUICK_SHARE = 0.45

/**
 * How long the socket client waits before reconnect attempt `attemptIndex`
 * (0-based, back to 0 after every close).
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
