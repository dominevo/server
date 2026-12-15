/**
 * The newest JPEG of one live picture, and the way to wait for the next.
 *
 * A plane keeps ONE frame — the latest — and a sequence number. There is no
 * queue on purpose: a poller that is slow is served the newest picture, never
 * a backlog, which is what makes this safe to run for a watch on a bad link.
 *
 * `seq` starts at the creation time in milliseconds. A child that is respawned
 * gets a new plane whose sequence is therefore larger than any the old one
 * reached (at most a handful of frames per second against 1000 ticks per
 * second), so a poller holding `after=<old seq>` is served the new picture
 * instead of waiting for a counter that restarted below it.
 */

export interface JpegFrame {
  readonly seq: number
  readonly data: Buffer
  /** Epoch ms the frame was cut from the child's output. */
  readonly capturedAt: number
}

export type JpegWaitResult =
  | { readonly kind: 'frame'; readonly frame: JpegFrame }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'ended'; readonly reason: string }
  /** The caller gave up (its connection closed): its waiter is gone. */
  | { readonly kind: 'aborted' }

interface Waiter {
  readonly after: number
  readonly resolve: (result: JpegWaitResult) => void
  readonly timer: NodeJS.Timeout
}

export class JpegFramePlane {
  private latestFrame: JpegFrame | null = null
  private nextSeq: number
  private readonly waiters = new Set<Waiter>()
  private endedReason: string | null = null

  constructor(private readonly now: () => number = Date.now) {
    this.nextSeq = now()
  }

  latest(): JpegFrame | null {
    return this.latestFrame
  }

  /** Pollers parked on the next frame. */
  get waiterCount(): number {
    return this.waiters.size
  }

  get ended(): string | null {
    return this.endedReason
  }

  publish(data: Buffer): JpegFrame {
    const frame: JpegFrame = { seq: this.nextSeq, data, capturedAt: this.now() }
    this.nextSeq += 1
    this.latestFrame = frame
    for (const waiter of [...this.waiters]) {
      if (frame.seq > waiter.after) {
        clearTimeout(waiter.timer)
        this.waiters.delete(waiter)
        waiter.resolve({ kind: 'frame', frame })
      }
    }
    return frame
  }

  /**
   * The newest frame with `seq > after`: at once when there is one, otherwise
   * as soon as one is published, `timeout` after `timeoutMs`, or `ended` when
   * the producer is gone.
   */
  waitForNext(after: number, timeoutMs: number, signal?: AbortSignal): Promise<JpegWaitResult> {
    const latest = this.latestFrame
    if (latest !== null && latest.seq > after) {
      return Promise.resolve({ kind: 'frame', frame: latest })
    }
    if (this.endedReason !== null) {
      return Promise.resolve({ kind: 'ended', reason: this.endedReason })
    }
    if (signal?.aborted === true) return Promise.resolve({ kind: 'aborted' })
    return new Promise<JpegWaitResult>((resolve) => {
      const onAbort = (): void => {
        clearTimeout(waiter.timer)
        this.waiters.delete(waiter)
        resolve({ kind: 'aborted' })
      }
      const waiter: Waiter = {
        after,
        resolve: (result) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(result)
        },
        timer: setTimeout(() => {
          this.waiters.delete(waiter)
          signal?.removeEventListener('abort', onAbort)
          resolve({ kind: 'timeout' })
        }, timeoutMs),
      }
      waiter.timer.unref?.()
      this.waiters.add(waiter)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  /** The producer is gone. Every parked poller is told, none is left hanging. */
  end(reason: string): void {
    if (this.endedReason !== null) return
    this.endedReason = reason
    for (const waiter of [...this.waiters]) {
      clearTimeout(waiter.timer)
      this.waiters.delete(waiter)
      waiter.resolve({ kind: 'ended', reason })
    }
  }
}
