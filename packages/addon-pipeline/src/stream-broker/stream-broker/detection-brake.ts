import type { IScopedLogger } from '@dominevo/types'
import {
  type CameraLoad,
  DETECTION_BLIND_MS,
  DETECTION_IN_A_ROW,
  DetectionLoadWatch,
  type LoadJudgement,
  type LoadReading,
} from '@dominevo/types/node'

/**
 * How often it looks. The slow stretches that were measured last half a minute, and three readings in a
 * row turn it on: six seconds when the cameras give enough frames.
 */
export const BRAKE_READ_EVERY_MS = 2_000
/** Nothing could be judged for so long: how detection does is not known, and that is no reason to brake. */
export const BRAKE_BLIND_MS = 30_000
/**
 * What turned it on did not come back for so long: it is over, though not back to normal. This is the
 * release while conversions run, when the normal is not learned.
 */
export const BRAKE_NOT_SLOW_MS = 120_000
/**
 * Never on for longer. With a conversion open nothing is learned, so a node that is slower for another
 * reason would be held as long as somebody watches. The measured stretches last half a minute: what lasts
 * ten times as long is more likely a normal that is wrong.
 */
export const BRAKE_LONGEST_MS = 5 * 60_000
/**
 * After that it stays off for so long, whatever is read, and what was normal is learned anew at the first
 * quiet minute. If none comes, detection that is slow without a break has its brake for a quarter of the time.
 */
export const BRAKE_REST_MS = 15 * 60_000

const isSlow = ({ verdict }: LoadJudgement): boolean =>
  verdict === 'slow' || verdict === 'strained' || verdict === 'silent'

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
  /** When there were last enough slow readings in a row to turn it on. */
  private lastSlowAt = 0
  private lastJudgedAt = 0
  private heldSince = 0
  private restsUntil = 0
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
    this.timer = setInterval(() => void this.look(), BRAKE_READ_EVERY_MS)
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
      const reading = await this.watch.look()
      if (this.stopped) return
      this.follow(reading)
      if (reading.noNormal) this.sayNoNormal(reading)
    } finally {
      this.reading = false
    }
  }

  /** On by short readings, off by long ones and by the clock: no single answer that is lost keeps it on. */
  private follow({ judgement, longer, row, running, at }: LoadReading): void {
    if (this.held && at - this.heldSince >= BRAKE_LONGEST_MS) {
      this.watch.suspectNormals()
      this.restsUntil = at + BRAKE_REST_MS
      this.release({ why: 'slow for so long that the normal is in doubt', running })
      return
    }
    if (at - this.lastJudgedAt >= BRAKE_BLIND_MS) {
      this.slow = 0
      this.calm = 0
      if (this.held && judgement === null && longer === null) {
        this.release({ why: 'nothing about the detection can be judged', running })
        return
      }
    }
    if (judgement !== null || longer !== null) {
      this.lastJudgedAt = at
      this.noNormalSince = null
      this.saidNoNormal = false
    }
    if (judgement !== null) this.slow = isSlow(judgement) ? this.slow + 1 : 0
    if (row !== null && isSlow(row) && this.slow >= DETECTION_IN_A_ROW && at >= this.restsUntil) {
      this.lastSlowAt = at
      this.calm = 0
      if (!this.held) {
        this.held = true
        this.heldSince = at
        this.deps.logger.warn('live conversions start reduced: detection is slower than normal', {
          meta: { ...row.detail, running },
        })
      }
    }
    if (longer !== null) this.calm = longer.verdict === 'calm' ? this.calm + 1 : 0
    if (!this.held) return
    if (this.calm >= DETECTION_IN_A_ROW) this.release({ ...longer?.detail, running })
    else if (at - this.lastSlowAt >= BRAKE_NOT_SLOW_MS)
      this.release({ why: 'not slow any more, though not back to normal', running })
  }

  /** A brake that cannot work must not look like one that has nothing to do. */
  private sayNoNormal({ running, at }: LoadReading): void {
    if (running === 0) {
      // It is being learned.
      this.noNormalSince = null
      return
    }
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
    this.slow = 0
    this.calm = 0
    this.deps.logger.info('live conversions start in full again', { meta: detail })
    this.tell(true)
  }

  private tell(off: boolean): void {
    for (const told of [...this.waiting]) told(off)
  }
}
