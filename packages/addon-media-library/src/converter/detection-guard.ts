/**
 * Conversions of films give way to the cameras. While films are converted, the detection of this node is
 * compared with what it was without them ({@link DetectionLoadWatch}); when it stays slow, no new
 * conversion starts, and when that is not enough the newest one is stopped (D1282).
 */
import type { IScopedLogger } from '@dominevo/types'
import {
  type CameraLoad,
  DETECTION_BLIND_MS,
  DETECTION_IN_A_ROW,
  DETECTION_READ_EVERY_MS,
  DETECTION_ROW_GAP_MS,
  DetectionLoadWatch,
  type LoadJudgement,
  type LoadReading,
} from '@dominevo/types/node'

export interface DetectionGuardDeps {
  /** The cameras whose detection runs on this node; it throws when that cannot be read. */
  readonly read: () => Promise<readonly CameraLoad[]>
  /** How many conversions run now. */
  readonly running: () => number
  /** Whether work that nobody waits for is what loads the node now. */
  readonly backgroundWorking?: () => boolean
  /** Whether a conversion may start at all. */
  readonly enabled: () => boolean
  /** End the newest conversion, with the numbers that ask for it. */
  readonly stopNewest: (detail: Readonly<Record<string, unknown>>) => void
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly timeoutMs?: number
}

export class DetectionGuard {
  private readonly watch: DetectionLoadWatch
  private timer: NodeJS.Timeout | null = null
  private reading = false
  private held = false
  private backgroundHeld = false
  private streakIsBackground = false
  private slow = 0
  private calm = 0
  private lastJudgedAt: number | null = null

  constructor(private readonly deps: DetectionGuardDeps) {
    this.watch = new DetectionLoadWatch({
      ...deps,
      unreadable: 'the load of the detection cannot be read: conversions go unguarded',
    })
  }

  /** Whether new conversions must wait. */
  get holding(): boolean {
    return this.held
  }

  /** Whether the work nobody waits for must stop. */
  get holdingBackground(): boolean {
    return this.held || this.backgroundHeld
  }

  start(): void {
    this.timer = setInterval(() => void this.look(), DETECTION_READ_EVERY_MS)
    this.timer.unref()
    void this.look()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** One reading, and what follows from it. */
  async look(): Promise<void> {
    if (this.reading) return
    if (!this.deps.enabled() && this.deps.running() === 0 && !this.backgroundHeld) {
      // Nothing can start: nothing to protect from, and nothing to learn for.
      this.watch.forget()
      if (this.held) this.release({ why: 'conversion is switched off' })
      return
    }
    this.reading = true
    try {
      const reading = await this.watch.look()
      const { judgement, at } = reading
      // What is slow with no conversion running is not slow because of one.
      if (reading.running === 0) this.slow = 0
      if (judgement !== null) this.follow(judgement, reading)
      else if (this.holdingBackground && at - (this.lastJudgedAt ?? at) >= DETECTION_BLIND_MS)
        this.release({ why: 'nothing about the detection could be judged for minutes' })
    } finally {
      this.reading = false
    }
  }

  private follow(
    { verdict, detail }: LoadJudgement,
    { running, ranThroughout, at }: LoadReading,
  ): void {
    if (this.lastJudgedAt !== null && at - this.lastJudgedAt > DETECTION_ROW_GAP_MS) {
      this.slow = 0
      this.calm = 0
    }
    this.lastJudgedAt = at
    this.calm = verdict === 'calm' ? this.calm + 1 : 0
    // New films wait already, and it is no reason to end one.
    if (this.held && verdict === 'silent') return
    const slow = verdict === 'slow' || verdict === 'silent'
    // A streak belongs to what caused it: the films never answer for the background.
    const background = this.deps.backgroundWorking?.() === true
    if (background !== this.streakIsBackground) this.slow = 0
    this.streakIsBackground = background
    this.slow = slow && ranThroughout ? this.slow + 1 : 0
    if (this.slow >= DETECTION_IN_A_ROW) {
      this.slow = 0
      if (this.held) this.deps.stopNewest(detail)
      else if (background) {
        this.backgroundHeld = true
        this.deps.logger.warn('offline copies wait: detection is slower than normal', {
          meta: { ...detail },
        })
      } else {
        this.held = true
        this.deps.logger.warn('new conversions wait: detection is slower than normal', {
          meta: { ...detail, running },
        })
      }
    } else if (this.holdingBackground && this.calm >= DETECTION_IN_A_ROW) this.release(detail)
  }

  private release(detail: Readonly<Record<string, unknown>>): void {
    this.held = false
    this.backgroundHeld = false
    this.slow = 0
    this.calm = 0
    this.deps.logger.info('conversions may start again', { meta: detail })
  }
}
