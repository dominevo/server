/**
 * Reads a Hikvision camera's streaming-channel list WITHOUT letting a failed
 * read masquerade as an answer (D49, D393).
 *
 * `/ISAPI/Streaming/channels` is polled by the broker every ~30 s, and a camera
 * on a degraded network fails it with `fetch failed` or a 10 s timeout. The
 * provider used to answer a failed read with a synthetic main+sub pair that had
 * no codec and no resolution. The broker ranks streams by pixels, so the pair
 * demoted the main stream below a third one that kept its old facts, moved
 * detection onto it, and moved it back on the next good read: two detection
 * restarts per blip, 1 947 in a day.
 *
 * Rules:
 *  - a read that FAILED returns the last channels the camera itself reported;
 *  - with nothing known yet it throws {@link ChannelReadUnavailableError} (an
 *    unknown, not an empty list) and the broker omits the device from that
 *    reconcile;
 *  - after a failure the camera is not asked again until a ladder delay has
 *    passed, so a camera that is down is not hit on every poll;
 *  - HTTP 404 / 405 / 501 and an empty list are the camera ANSWERING that it has
 *    no such list (NVRs, old firmware): the synthetic pair stays for those.
 */
import { BOOT_RECOVERY_BACKOFF_MS } from '@dominevo/types'
import type { HikvisionStreamingChannel } from './hikvision-isapi-client.js'

/** The reader never waits longer than this before asking a camera again. */
const MAX_READ_RETRY_MS = 5 * 60_000
/** "Served from memory" lines are reported at most this often. */
const SERVED_LOG_INTERVAL_MS = 60_000

const UNSUPPORTED_STATUS = /→ HTTP (404|405|501)\b/

/** The channel list could not be read and no earlier read is known. */
export class ChannelReadUnavailableError extends Error {
  constructor(reason: string, options?: { cause?: unknown }) {
    super(`hikvision channel list unavailable: ${reason}`, options)
    this.name = 'ChannelReadUnavailableError'
  }
}

export interface ChannelReadFailure {
  readonly error: string
  readonly consecutiveFailures: number
  readonly retryInMs: number
  readonly servingLastKnown: boolean
}

export interface ChannelReadSkip {
  readonly retryInMs: number
  readonly servingLastKnown: boolean
}

export interface ChannelListReaderDeps {
  /** One ISAPI read of the channel list. */
  readonly read: () => Promise<readonly HikvisionStreamingChannel[]>
  /** The pair served for a camera that answered it has no channel list. */
  readonly unsupportedFallback: () => readonly HikvisionStreamingChannel[]
  readonly now: () => number
  /** A real read failed. Bounded by the ladder, so it is not rate limited again. */
  readonly onReadFailed: (info: ChannelReadFailure) => void
  /** A read was skipped inside the backoff window. Called at most once a minute. */
  readonly onServedWithoutReading: (info: ChannelReadSkip) => void
}

function retryDelayMs(consecutiveFailures: number): number {
  const rung = BOOT_RECOVERY_BACKOFF_MS[Math.max(consecutiveFailures, 1) - 1]
  return Math.min(rung ?? MAX_READ_RETRY_MS, MAX_READ_RETRY_MS)
}

export class ChannelListReader {
  private lastKnown: readonly HikvisionStreamingChannel[] | null = null
  private consecutiveFailures = 0
  private nextAttemptAtMs = 0
  private lastSkipLogAtMs = Number.NEGATIVE_INFINITY

  constructor(private readonly deps: ChannelListReaderDeps) {}

  async read(): Promise<readonly HikvisionStreamingChannel[]> {
    const now = this.deps.now()
    if (this.consecutiveFailures > 0 && now < this.nextAttemptAtMs) {
      this.reportSkip(now)
      return this.lastKnownOrThrow('read failed recently — not asked again yet')
    }
    try {
      const channels = await this.deps.read()
      this.consecutiveFailures = 0
      const answer = channels.length === 0 ? this.deps.unsupportedFallback() : channels
      this.lastKnown = answer
      return answer
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (UNSUPPORTED_STATUS.test(message)) {
        this.consecutiveFailures = 0
        const answer = this.deps.unsupportedFallback()
        this.lastKnown = answer
        return answer
      }
      this.consecutiveFailures += 1
      const retryInMs = retryDelayMs(this.consecutiveFailures)
      this.nextAttemptAtMs = now + retryInMs
      this.deps.onReadFailed({
        error: message,
        consecutiveFailures: this.consecutiveFailures,
        retryInMs,
        servingLastKnown: this.lastKnown !== null,
      })
      return this.lastKnownOrThrow(message, err)
    }
  }

  private lastKnownOrThrow(reason: string, cause?: unknown): readonly HikvisionStreamingChannel[] {
    if (this.lastKnown !== null) return this.lastKnown
    throw new ChannelReadUnavailableError(reason, cause === undefined ? undefined : { cause })
  }

  private reportSkip(now: number): void {
    if (now - this.lastSkipLogAtMs < SERVED_LOG_INTERVAL_MS) return
    this.lastSkipLogAtMs = now
    this.deps.onServedWithoutReading({
      retryInMs: Math.max(0, this.nextAttemptAtMs - now),
      servingLastKnown: this.lastKnown !== null,
    })
  }
}
