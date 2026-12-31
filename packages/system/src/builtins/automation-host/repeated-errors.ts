/**
 * One block's errors, logged without flooding: the same error is written once per period, the next
 * time with how often it repeated in between.
 */

export const ERROR_LOG_PERIOD_MS: number = 5 * 60_000
/** Messages that differ every time must not grow without bound: the oldest is written out. */
const REMEMBERED = 20

interface Seen {
  readonly error: string
  readonly deviceId: number | undefined
  readonly loggedAt: number
  repeats: number
}

export type LogError = (error: string, deviceId: number | undefined, repeats: number) => void

export class RepeatedErrors {
  private readonly seen = new Map<string, Seen>()

  constructor(
    private readonly now: () => number,
    private readonly log: LogError,
  ) {}

  note(error: string, deviceId: number | undefined): void {
    const key = `${deviceId ?? ''} ${error}`
    const known = this.seen.get(key)
    const at = this.now()
    if (known !== undefined && at - known.loggedAt < ERROR_LOG_PERIOD_MS) {
      known.repeats += 1
      return
    }
    this.seen.delete(key)
    this.seen.set(key, { error, deviceId, loggedAt: at, repeats: 0 })
    this.log(error, deviceId, known?.repeats ?? 0)
    const oldest = this.seen.size > REMEMBERED ? this.seen.keys().next().value : undefined
    if (oldest !== undefined) this.drop(oldest)
  }

  /** What is still uncounted, when the automation stops. */
  flush(): void {
    for (const key of this.seen.keys()) this.drop(key)
  }

  private drop(key: string): void {
    const gone = this.seen.get(key)
    this.seen.delete(key)
    if (gone !== undefined && gone.repeats > 0) this.log(gone.error, gone.deviceId, gone.repeats)
  }
}
