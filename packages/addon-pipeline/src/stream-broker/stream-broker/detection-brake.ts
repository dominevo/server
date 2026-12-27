import type { IScopedLogger } from '@dominevo/types'
import {
  type CameraLoad,
  DETECTION_BLIND_MS,
  DETECTION_IN_A_ROW,
  DETECTION_READ_EVERY_MS,
  DETECTION_ROW_GAP_MS,
  DetectionLoadWatch,
  type LoadJudgement,
} from '@dominevo/types/node'

/**
 * Not slow for this many readings in a row, two minutes: it is over, though not back to normal. This is
 * the release while conversions run, when the normal is not learned, and it needs readings under 1.5
 * times the normal. Detection that stays slower than that ends the brake only once no conversion has
 * run for a minute: what it does then is learned as its normal.
 */
export const NOT_SLOW_IN_A_ROW = 12

export interface DetectionBrakeDeps {
  /** The cameras whose detection runs on this node; it throws when that cannot be read. */
  readonly read: () => Promise<readonly CameraLoad[]>
  /** How many live conversions run: with none for a while, what the cameras report is their normal. */
  readonly running: () => number
  readonly logger: IScopedLogger
  readonly now: () => number
}

/**
 * While the detection of this node is slower than normal, a conversion for a person who watches starts
 * reduced (D1293). It counts neither viewers nor conversions and stops none: what makes the detection
 * slow does not matter, only that a new full conversion would add to it.
 */
export class DetectionBrake {
  private readonly watch: DetectionLoadWatch
  private readonly waiting = new Set<(off: boolean) => void>()
  private timer: NodeJS.Timeout | null = null
  private reading = false
  private held = false
  private slow = 0
  private calm = 0
  private notSlow = 0
  private lastJudgedAt: number | null = null
  /** Since when there is nothing to compare with, and whether that was said. */
  private noNormalSince: number | null = null
  private saidNoNormal = false
  private stopped = false

  constructor(private readonly deps: DetectionBrakeDeps) {
    this.watch = new DetectionLoadWatch({
      ...deps,
      unreadable: 'the load of the detection cannot be read: live conversions have no brake',
    })
  }

  get on(): boolean {
    return this.held
  }

  start(): void {
    if (this.stopped || this.timer !== null) return
    this.timer = setInterval(() => void this.look(), DETECTION_READ_EVERY_MS)
    this.timer.unref()
    void this.look()
  }

  /** For good. */
  stop(): void {
    this.stopped = true
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    this.tell(false)
  }

  /** `true` once a full conversion may start, `false` when the wait was given up. */
  untilOff(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    if (!this.held) return Promise.resolve(true)
    return new Promise((resolve) => {
      const givenUp = (): void => told(false)
      const told = (off: boolean): void => {
        this.waiting.delete(told)
        signal.removeEventListener('abort', givenUp)
        resolve(off)
      }
      this.waiting.add(told)
      signal.addEventListener('abort', givenUp)
    })
  }

  /** One reading, and what follows from it. */
  async look(): Promise<void> {
    if (this.reading) return
    this.reading = true
    try {
      const { judgement, noNormal, running, at } = await this.watch.look()
      if (judgement !== null) this.follow(judgement, running, at)
      else if (this.held && at - (this.lastJudgedAt ?? at) >= DETECTION_BLIND_MS)
        this.release({ why: 'nothing about the detection could be judged for minutes' })
      if (noNormal) this.sayNoNormal(running, at)
    } finally {
      this.reading = false
    }
  }

  private follow({ verdict, detail }: LoadJudgement, running: number, at: number): void {
    if (this.lastJudgedAt !== null && at - this.lastJudgedAt > DETECTION_ROW_GAP_MS) {
      this.slow = 0
      this.calm = 0
      this.notSlow = 0
    }
    this.lastJudgedAt = at
    this.noNormalSince = null
    this.saidNoNormal = false
    this.calm = verdict === 'calm' ? this.calm + 1 : 0
    const slow = verdict === 'slow' || verdict === 'silent'
    this.slow = slow ? this.slow + 1 : 0
    this.notSlow = slow ? 0 : this.notSlow + 1
    if (!this.held && this.slow >= DETECTION_IN_A_ROW) {
      this.held = true
      this.deps.logger.warn('live conversions start reduced: detection is slower than normal', {
        meta: { ...detail, running },
      })
    } else if (
      this.held &&
      (this.calm >= DETECTION_IN_A_ROW || this.notSlow >= NOT_SLOW_IN_A_ROW)
    ) {
      this.release({ ...detail, running })
    }
  }

  /** A brake that cannot work must not look like one that has nothing to do. */
  private sayNoNormal(running: number, at: number): void {
    this.noNormalSince ??= at
    if (this.saidNoNormal || at - this.noNormalSince < DETECTION_BLIND_MS) return
    this.saidNoNormal = true
    this.deps.logger.warn(
      'live conversions have no brake yet: one has run since before the normal was known',
      { meta: { running } },
    )
  }

  private release(detail: Readonly<Record<string, unknown>>): void {
    this.held = false
    this.deps.logger.info('live conversions start in full again', { meta: detail })
    this.tell(true)
  }

  private tell(off: boolean): void {
    for (const told of [...this.waiting]) told(off)
  }
}
