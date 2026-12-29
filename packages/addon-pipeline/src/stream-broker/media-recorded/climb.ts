import type { CamProfile } from '@dominevo/types'
import { CLIMB_AFTER_MS, CLIMB_AGAIN_AFTER_MS, CLIMB_READS_BEFORE_MS } from './limits.js'

/** `not-now`: it could not be read, and may be later. `unplayable`: only an answer of the device helps. */
export type Warmed = 'there' | 'not-now' | 'unplayable'

export interface ClimbSteps {
  /** Reads the better quality at the position. */
  warm(to: CamProfile): Promise<Warmed>
  go(to: CamProfile): void
  /** @param againInMs `null`: that was the last time. */
  missed(to: CamProfile, tries: number, againInMs: number | null): void
}

/**
 * A picture was there soonest on the smallest quality: a while later the one asked for follows. One
 * that cannot be read is tried again, later each time and only so often until the page does something.
 */
export class Climb {
  private timer: ReturnType<typeof setTimeout> | null = null
  private to: CamProfile | null = null
  /** The device cannot play it, and may once it answered about more codecs. */
  private unplayable: CamProfile | null = null
  /** Since the page did something. */
  private tries = 0

  constructor(private readonly steps: ClimbSteps) {}

  after(to: CamProfile): void {
    if (this.to === to) return
    this.stop()
    this.to = to
    const afterMs = this.tries === 0 ? CLIMB_AFTER_MS : this.againInMs
    if (afterMs !== null) this.readIn(to, afterMs)
  }

  /** The device answered about more codecs. */
  retry(): void {
    const { unplayable } = this
    if (unplayable === null) return
    this.unplayable = null
    this.to = unplayable
    void this.change(unplayable)
  }

  /** It was there and could not be shown after all. */
  failed(to: CamProfile): void {
    this.tries += 1
    this.steps.missed(to, this.tries, this.againInMs)
  }

  /** The page did something: what comes after it begins anew. */
  cancel(): void {
    this.stop()
    this.tries = 0
  }

  /** Another position or quality of the player itself: how often it was tried still counts. */
  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.to = null
    this.unplayable = null
  }

  private get againInMs(): number | null {
    return CLIMB_AGAIN_AFTER_MS[this.tries - 1] ?? null
  }

  private readIn(to: CamProfile, ms: number): void {
    this.timer = setTimeout(() => void this.read(to), ms - CLIMB_READS_BEFORE_MS)
  }

  private async read(to: CamProfile): Promise<void> {
    this.timer = null
    if (!(await this.isThere(to))) return
    this.timer = setTimeout(() => void this.change(to), CLIMB_READS_BEFORE_MS)
  }

  private async change(to: CamProfile): Promise<void> {
    this.timer = null
    // Played on since it was read: the pictures of now may be in the next group.
    if (await this.isThere(to)) this.steps.go(to)
  }

  /** `false` as well when the change was called off meanwhile. */
  private async isThere(to: CamProfile): Promise<boolean> {
    const warmed = await this.steps.warm(to).catch((): Warmed => 'not-now')
    if (this.to !== to) return false
    if (warmed === 'unplayable') this.unplayable = to
    if (warmed === 'not-now') {
      this.failed(to)
      const { againInMs } = this
      if (againInMs !== null) this.readIn(to, againInMs)
    }
    return warmed === 'there'
  }
}
