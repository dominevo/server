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
 *  - with nothing known yet it returns the synthetic pair (so a first boot with
 *    the camera offline is not slower) but does NOT remember it as a camera
 *    statement, and while nothing is known it asks again within
 *    {@link UNKNOWN_RETRY_CAP_MS}, so the real channels replace the pair soon
 *    after the camera appears. It never throws into the broker's 90-minute
 *    failed-pull ladder;
 *  - after a failure the camera is not asked again until a ladder delay has
 *    passed, so a camera that is down is not hit on every poll;
 *  - HTTP 404 / 405 / 501 and an empty list are the camera ANSWERING that it has
 *    no such list (NVRs, old firmware): the synthetic pair stays for those;
 *  - {@link ChannelListReader.reset} forgets everything (another camera, other
 *    credentials), and a read that was in flight across a reset is discarded.
 */
import { BOOT_RECOVERY_BACKOFF_MS } from '@dominevo/types'
import type { HikvisionStreamingChannel } from './hikvision-isapi-client.js'

/** The reader never waits longer than this before asking a camera again. */
const MAX_READ_RETRY_MS = 5 * 60_000
/** While no read has ever succeeded the wait never grows past this. */
const UNKNOWN_RETRY_CAP_MS = 60_000
/** "Served from memory" lines are reported at most this often. */
const SERVED_LOG_INTERVAL_MS = 60_000

const UNSUPPORTED_STATUS = /→ HTTP (404|405|501)\b/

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

function retryDelayMs(consecutiveFailures: number, anythingKnown: boolean): number {
  const rung = BOOT_RECOVERY_BACKOFF_MS[Math.max(consecutiveFailures, 1) - 1]
  const cap = anythingKnown ? MAX_READ_RETRY_MS : UNKNOWN_RETRY_CAP_MS
  return Math.min(rung ?? cap, cap)
}

export class ChannelListReader {
  private lastKnown: readonly HikvisionStreamingChannel[] | null = null
  private consecutiveFailures = 0
  private nextAttemptAtMs = 0
  private lastSkipLogAtMs = Number.NEGATIVE_INFINITY

  private generation = 0

  constructor(private readonly deps: ChannelListReaderDeps) {}

  /** Forget the cache and the back-off: the next read asks the camera at once. */
  reset(): void {
    this.generation += 1
    this.lastKnown = null
    this.consecutiveFailures = 0
    this.nextAttemptAtMs = 0
  }

  async read(): Promise<readonly HikvisionStreamingChannel[]> {
    const now = this.deps.now()
    if (this.consecutiveFailures > 0 && now < this.nextAttemptAtMs) {
      this.reportSkip(now)
      return this.lastKnown ?? this.deps.unsupportedFallback()
    }
    const generation = this.generation
    try {
      const channels = await this.deps.read()
      const answer = channels.length === 0 ? this.deps.unsupportedFallback() : channels
      if (generation === this.generation) {
        this.consecutiveFailures = 0
        this.lastKnown = answer
      }
      return answer
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (UNSUPPORTED_STATUS.test(message)) {
        const answer = this.deps.unsupportedFallback()
        if (generation === this.generation) {
          this.consecutiveFailures = 0
          this.lastKnown = answer
        }
        return answer
      }
      if (generation !== this.generation) return this.deps.unsupportedFallback()
      this.consecutiveFailures += 1
      const retryInMs = retryDelayMs(this.consecutiveFailures, this.lastKnown !== null)
      this.nextAttemptAtMs = now + retryInMs
      this.deps.onReadFailed({
        error: message,
        consecutiveFailures: this.consecutiveFailures,
        retryInMs,
        servingLastKnown: this.lastKnown !== null,
      })
      return this.lastKnown ?? this.deps.unsupportedFallback()
    }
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
